package com.boblost.studio

import android.app.Application
import android.content.Intent
import androidx.compose.foundation.horizontalScroll
import androidx.media3.transformer.EditedMediaItemSequence
import org.json.JSONArray
import org.json.JSONObject
import android.media.MediaMetadataRetriever
import android.net.Uri
import androidx.core.net.toUri
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.*
import androidx.activity.result.contract.ActivityResultContracts.*
import androidx.activity.viewModels
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.Alignment
import androidx.compose.foundation.background
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.*
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.media3.common.*
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.transformer.Transformer
import androidx.media3.transformer.EditedMediaItem
import androidx.media3.transformer.ExportResult
import androidx.media3.transformer.ExportException
import androidx.media3.transformer.Composition
import androidx.media3.ui.PlayerView
import java.io.File
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.MutableStateFlow

data class Cut(val uri: Uri, val duration: Long, val start: Long = 0, val end: Long = duration,
               val srt: String = "", val origin: Long = 0, val showText: Boolean = true) {
    init { require(start >= 0 && start < end && end <= duration) }
    val captions by lazy { SubtitleTrack.read(srt, origin) }
    fun media() = MediaItem.Builder().setUri(uri).setClippingConfiguration(
        MediaItem.ClippingConfiguration.Builder().setStartPositionMs(start).setEndPositionMs(end).build()
    ).build()
}

data class EditState(
    val clips: List<Cut> = emptyList(), val index: Int = 0,
    val busy: Boolean = false, val note: String = "", val canUndo: Boolean = false, val canRedo: Boolean = false,
    val suggestions: List<Highlight> = emptyList()
) {
    val cut get() = clips.getOrNull(index)
    val total get() = clips.sumOf { it.end - it.start }
}

@UnstableApi
class CutModel(private val app: Application) : AndroidViewModel(app) {
    private val prefs = app.getSharedPreferences("video_draft", 0)
    var output by mutableStateOf(OutputOptions(
        shape = prefs.getString("shape", null) ?: "Original",
        size = prefs.getInt("size", 1080), crop = prefs.getBoolean("crop", false),
        fps = prefs.getInt("fps", 0), mbps = prefs.getInt("mbps", 0),
        silent = prefs.getBoolean("silent", false), brightness = prefs.getInt("brightness", 0),
        contrast = prefs.getInt("contrast", 0), saturation = prefs.getInt("saturation", 0)
    ))
        private set
    fun configure(options: OutputOptions) {
        if (mutable.value.busy) return
        output = options
        prefs.edit().putString("shape", options.shape).putInt("size", options.size)
            .putBoolean("crop", options.crop).putInt("fps", options.fps).putInt("mbps", options.mbps)
            .putBoolean("silent", options.silent).putInt("brightness", options.brightness)
            .putInt("contrast", options.contrast).putInt("saturation", options.saturation).apply()
    }

    private val future = ArrayDeque<EditState>()
    private val history = ArrayDeque<EditState>()
    private val mutable = MutableStateFlow(restore())
    val state: kotlinx.coroutines.flow.StateFlow<EditState> = mutable

    private fun restore(): EditState = runCatching {
        val list = JSONArray(prefs.getString("clips", "[]") ?: "[]")
        val clips = List(list.length()) { i ->
            val row = list.getJSONObject(i)
            Cut(row.getString("uri").toUri(), row.getLong("duration"),
                row.getLong("start"), row.getLong("end"), row.optString("srt"), row.optLong("origin"), row.optBoolean("showText", true))
        }
        EditState(clips, prefs.getInt("index", 0).coerceIn(0, clips.lastIndex.coerceAtLeast(0)))
    }.getOrElse { EditState(note = "Não foi possível recuperar o rascunho.") }

    private fun change(clips: List<Cut>, index: Int, rememberEdit: Boolean = true) {
        val old = mutable.value
        if (old.busy) return
        if (rememberEdit && clips != old.clips) {
            future.clear()
            if (history.size >= 30) history.removeFirst()
            history.addLast(old.copy(suggestions = emptyList(), note = ""))
        }
        val next = EditState(clips, index.coerceIn(0, clips.lastIndex.coerceAtLeast(0)),
            canUndo = history.isNotEmpty(), canRedo = future.isNotEmpty())
        mutable.value = next
        val list = JSONArray()
        clips.forEach {
            list.put(JSONObject().put("uri", it.uri.toString()).put("duration", it.duration)
                .put("start", it.start).put("end", it.end).put("srt", it.srt).put("origin", it.origin).put("showText", it.showText))
        }
        prefs.edit().putString("clips", list.toString()).putInt("index", next.index).apply()
    }

    fun undo() {
        if (mutable.value.busy || history.isEmpty()) return
        future.addLast(mutable.value.copy(suggestions = emptyList(), note = ""))
        val old = history.removeLast()
        change(old.clips, old.index, false)
    }

    fun redo() {
        if (mutable.value.busy || future.isEmpty()) return
        history.addLast(mutable.value.copy(suggestions = emptyList(), note = ""))
        val next = future.removeLast()
        change(next.clips, next.index, false)
    }

    fun select(index: Int) = change(mutable.value.clips, index, false)

    fun edit(action: String, position: Long = 0, end: Long = 0) {
        val current = mutable.value
        val cut = current.cut ?: return
        val i = current.index
        val clips = current.clips.toMutableList()
        var target = i
        when (action) {
            "trim" -> {
                if (position < 0 || position >= end || end > cut.duration) return
                clips[i] = cut.copy(start = position, end = end)
            }
            "split" -> {
                val at = cut.start + position
                if (at <= cut.start || at >= cut.end) return
                clips[i] = cut.copy(end = at)
                clips.add(i + 1, cut.copy(start = at))
                target++
            }
            "captions" -> clips[i] = cut.copy(showText = !cut.showText)
            "duplicate" -> { clips.add(i + 1, cut); target++ }
            "remove" -> clips.removeAt(i)
            "left", "right" -> {
                target += if (action == "left") -1 else 1
                if (target !in clips.indices) return
                clips.add(target, clips.removeAt(i))
            }
            else -> return
        }
        change(clips, target)
    }
    private var transformer: Transformer? = null
    private var temp: File? = null


    fun analyze(vertical: Boolean, local: Boolean = false) {
        val old = mutable.value
        val cut = old.cut ?: return
        if (old.busy) return
        mutable.value = old.copy(busy = true, note = if (local) "Analisando legendas…" else "Analisando áudio…", suggestions = emptyList())
        viewModelScope.launch {
            try {
                val suggestions = if (local) withContext(Dispatchers.Default) {
                    LocalCuts.find(cut.captions, cut.start, cut.end, vertical).map { pick ->
                        val cues = SubtitleTrack.window(cut.captions, pick.start, pick.end, 0)
                        Highlight(cut.copy(start = pick.start, end = pick.end), cues.first().text.take(100),
                            "Seleção local por pausas, variedade de palavras e tempo de fala.",
                            pick.score, SubtitleTrack.write(cues))
                    }
                } else withContext(Dispatchers.IO) {
                    HighlightClient.request(app, cut, vertical)
                }
                mutable.value = old.copy(suggestions = suggestions,
                    note = if (suggestions.isEmpty()) "Nenhum destaque encontrado." else "Escolha um corte para substituir o clipe selecionado.")
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                mutable.value = old.copy(note = (e as? EditorNotice)?.notice ?: "Falha ao analisar o áudio.")
            }
        }
    }

    fun applyHighlight(item: Highlight) {
        val current = mutable.value
        if (item !in current.suggestions || current.busy) return
        val clips = current.clips.toMutableList()
        clips[current.index] = item.cut.copy(srt = item.srt, origin = item.cut.start, showText = true)
        change(clips, current.index)
    }

    fun importSubtitles(uri: Uri) {
        val old = mutable.value
        val cut = old.cut ?: return
        if (old.busy) return
        mutable.value = old.copy(busy = true, note = "Lendo legendas…")
        viewModelScope.launch {
            try {
                val content = withContext(Dispatchers.IO) {
                    requireNotNull(app.contentResolver.openInputStream(uri)).bufferedReader().use {
                        val chars = CharArray(256001)
                        var used = 0
                        while (used < chars.size) {
                            val read = it.read(chars, used, chars.size - used)
                            if (read < 0) break
                            used += read
                        }
                        require(used < chars.size)
                        val cues = SubtitleTrack.read(String(chars, 0, used), 0)
                        val visible = SubtitleTrack.window(cues, 0, cut.end - cut.start, 0)
                        require(visible.isNotEmpty())
                        SubtitleTrack.write(visible)
                    }
                }
                mutable.value = old
                val clips = old.clips.toMutableList()
                clips[old.index] = cut.copy(srt = content, origin = cut.start, showText = true)
                change(clips, old.index)
            } catch (e: Exception) {
                if (e is CancellationException) throw e
                mutable.value = old.copy(note = "Confira o formato SRT, o tempo das legendas e o limite de 256 mil caracteres.")
            }
        }
    }

    fun saveSrt(destination: Uri, text: String) {
        if (mutable.value.busy || mutable.value.clips.any { it.uri == destination }) return
        mutable.value = mutable.value.copy(busy = true)
        viewModelScope.launch {
            val message = try {
                withContext(Dispatchers.IO) {
                    requireNotNull(app.contentResolver.openOutputStream(destination, "wt"))
                        .bufferedWriter(Charsets.UTF_8).use { it.write(text) }
                }
                "Legendas salvas."
            } catch (e: Exception) {
                if (e is CancellationException) throw e
                "Não foi possível salvar as legendas."
            }
            mutable.value = mutable.value.copy(busy = false, note = message)
        }
    }

    fun load(uri: Uri) {
        if (mutable.value.busy) return
        mutable.value = mutable.value.copy(busy = true, note = "Lendo vídeo…")
        viewModelScope.launch {
            try {
                val duration = withContext(Dispatchers.IO) {
                    val reader = MediaMetadataRetriever()
                    try {
                        if (uri.scheme == "file") reader.setDataSource(requireNotNull(uri.path))
                        else reader.setDataSource(app, uri)
                        require(reader.extractMetadata(MediaMetadataRetriever.METADATA_KEY_HAS_VIDEO) == "yes")
                        requireNotNull(reader.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)).toLong()
                    } finally { reader.release() }
                }
                require(duration > 0)
                val persistent = uri.scheme == "file" || runCatching {
                    app.contentResolver.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION)
                }.isSuccess
                val previous = mutable.value.clips
                mutable.value = mutable.value.copy(busy = false)
                change(previous + Cut(uri, duration), previous.size)
                if (!persistent) mutable.value = mutable.value.copy(note = "Este arquivo pode exigir nova autorização ao reabrir.")
            } catch (e: Exception) {
                if (e is CancellationException) throw e
                android.util.Log.w("StudioEditor", "Falha ao importar vídeo: ${e.javaClass.simpleName}")
                mutable.value = mutable.value.copy(busy = false, note = "Não foi possível ler este vídeo.")
            }
        }
    }

    var exporting by mutableStateOf(false)
        private set

    fun cancelExport() {
        val active = transformer ?: return
        active.cancel()
        finishExport(false)
        mutable.value = mutable.value.copy(note = "Exportação cancelada.")
    }

    private fun finishExport(ok: Boolean) {
        exporting = false
        temp?.delete()
        temp = null
        transformer = null
        mutable.value = mutable.value.copy(busy = false, note =
            if (ok) "Vídeo salvo." else "Falha na exportação. Confira o espaço e o formato do vídeo.")
    }

    fun export(destination: Uri) {
        val clips = mutable.value.clips
        if (mutable.value.busy || clips.isEmpty() || clips.any { it.uri == destination }) return
        mutable.value = mutable.value.copy(busy = true, note = "Exportando… Mantenha o editor aberto.")
        try {
            val file = File.createTempFile("bls-", ".mp4", app.cacheDir)
            temp = file
            val options = output
            val engine = options.transformer(app).addListener(object : Transformer.Listener {
                override fun onError(composition: Composition, result: ExportResult, exception: ExportException) {
                    finishExport(false)
                }
                override fun onCompleted(composition: Composition, result: ExportResult) {
                    transformer = null
                    exporting = false
                    viewModelScope.launch {
                        try {
                            withContext(Dispatchers.IO) {
                                requireNotNull(app.contentResolver.openOutputStream(destination, "wt")).use { out ->
                                    file.inputStream().use { it.copyTo(out) }
                                }
                            }
                            finishExport(true)
                        } catch (e: Exception) {
                            if (e is CancellationException) throw e
                            finishExport(false)
                        }
                    }
                }
            }).build()
            transformer = engine
            exporting = true
            val items = clips.map {
                EditedMediaItem.Builder(it.media())
                    .setRemoveAudio(options.silent)
                    .setEffects(androidx.media3.transformer.Effects(emptyList(), options.effects()))
                    .build()
            }
            val tracks = if (options.silent) setOf(C.TRACK_TYPE_VIDEO)
                else setOf(C.TRACK_TYPE_VIDEO, C.TRACK_TYPE_AUDIO)
            val sequence = EditedMediaItemSequence.Builder(tracks).addItems(items).build()
            val composition = Composition.Builder(sequence)
            var offset = 0L
            val captions = clips.flatMap { clip ->
                val lines = if (clip.showText) SubtitleTrack.window(clip.captions, clip.start, clip.end, offset) else emptyList()
                offset += clip.end - clip.start
                lines
            }
            if (captions.isNotEmpty()) {
                val overlay = androidx.media3.effect.OverlayEffect(listOf(SubtitleOverlay(captions)))
                composition.setEffects(androidx.media3.transformer.Effects(emptyList(), listOf(overlay)))
            }
            engine.start(composition.build(), file.absolutePath)
        } catch (_: Exception) { finishExport(false) }
    }

    override fun onCleared() {
        transformer?.cancel()
        temp?.delete()
    }
}

@UnstableApi
class VideoEditorActivity : ComponentActivity() {
    private val model by viewModels<CutModel>()
    private var player: ExoPlayer? = null

    override fun onStop() {
        player?.pause()
        super.onStop()
    }

    @OptIn(ExperimentalMaterial3Api::class)
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent {
            val state by model.state.collectAsStateWithLifecycle()
            val picker = rememberLauncherForActivityResult(OpenDocument()) { it?.let(model::load) }
            val save = rememberLauncherForActivityResult(CreateDocument("video/mp4")) { it?.let(model::export) }
            val loadSrt = rememberLauncherForActivityResult(OpenDocument()) { it?.let(model::importSubtitles) }
            var pendingSrt by androidx.compose.runtime.saveable.rememberSaveable { mutableIntStateOf(-1) }
            val subtitles = rememberLauncherForActivityResult(CreateDocument("application/x-subrip")) { uri ->
                val selected = model.state.value.suggestions.getOrNull(pendingSrt)
                val text = if (pendingSrt == -2) model.state.value.cut?.let { clip ->
                    SubtitleTrack.write(SubtitleTrack.window(clip.captions, clip.start, clip.end, 0))
                } else selected?.srt
                if (uri != null && !text.isNullOrBlank()) model.saveSrt(uri, text)
                pendingSrt = -1
            }
            var consent by remember { mutableStateOf<Boolean?>(null) }
            BackHandler(enabled = state.busy) {}
            MaterialTheme(colorScheme = darkColorScheme(primary = Color(0xFF75E4CE), background = Color(0xFF0C1019))) {
                consent?.let { vertical ->
                    AlertDialog(onDismissRequest = { consent = null },
                        title = { Text("Analisar com IA?") },
                        text = { Text("O Studio enviará o áudio AAC do trecho selecionado ao servidor e à OpenAI para transcrição e seleção de destaques. O vídeo fica no celular. Limites de 30 minutos e 48 MB. Confirme apenas se tiver autorização para compartilhar esse áudio.") },
                        confirmButton = { TextButton(onClick = { consent = null; model.analyze(vertical) }) { Text("Enviar áudio") } },
                        dismissButton = { TextButton(onClick = { consent = null }) { Text("Cancelar") } })
                }
                Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
                    Column(Modifier.safeDrawingPadding().verticalScroll(rememberScrollState()).padding(20.dp),
                        verticalArrangement = Arrangement.spacedBy(12.dp)) {
                        Text("BOB LOST STUDIO", color = MaterialTheme.colorScheme.primary)
                        Text("Editor de vídeo", style = MaterialTheme.typography.headlineMedium)
                        if (state.note.isNotEmpty()) Text(state.note)
                        if (state.busy) LinearProgressIndicator(Modifier.fillMaxWidth())
                        if (model.exporting) TextButton(onClick = model::cancelExport) { Text("Cancelar exportação") }
                        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            OutlinedButton(enabled = !state.busy, onClick = { finish() }) { Text("Voltar") }
                            Button(enabled = !state.busy, onClick = { picker.launch(arrayOf("video/*")) }) {
                                Text(if (state.cut == null) "Importar vídeo" else "Adicionar vídeo")
                            }
                        }
                        if (state.canUndo || state.canRedo) {
                            Row {
                                TextButton(enabled = state.canUndo && !state.busy, onClick = model::undo) { Text("Desfazer") }
                                TextButton(enabled = state.canRedo && !state.busy, onClick = model::redo) { Text("Refazer") }
                            }
                        }
                        state.cut?.let { cut ->
                            key("timeline") {
                                var range by remember(cut, state.index) { mutableStateOf(cut.start.toFloat()..cut.end.toFloat()) }
                                val preview = remember { ExoPlayer.Builder(applicationContext).build() }
                                DisposableEffect(preview) {
                                    player = preview
                                    onDispose { player = null; preview.release() }
                                }
                                LaunchedEffect(model.output) {
                                    preview.volume = if (model.output.silent) 0f else 1f
                                    preview.setVideoEffects(model.output.effects())
                                }
                                LaunchedEffect(state.clips, state.index) {
                                    preview.pause()
                                    preview.setMediaItems(state.clips.map { it.media() }, state.index, 0L)
                                    preview.prepare()
                                }
                                Box(Modifier.fillMaxWidth().height(240.dp)) {
                                    AndroidView(factory = { ctx -> PlayerView(ctx).apply { this.player = preview } },
                                        modifier = Modifier.fillMaxSize())
                                    var line by remember { mutableStateOf("") }
                                    LaunchedEffect(preview, state.clips) {
                                        lifecycle.repeatOnLifecycle(Lifecycle.State.STARTED) {
                                            while (isActive) {
                                                val playing = state.clips.getOrNull(preview.currentMediaItemIndex)
                                                line = if (playing != null && playing.showText && playing.srt.isNotBlank()) {
                                                    SubtitleTrack.at(playing.captions, playing.start + preview.currentPosition)?.text.orEmpty()
                                                } else ""
                                                delay(if (preview.isPlaying) 60L else 250L)
                                            }
                                        }
                                    }
                                    if (line.isNotEmpty()) {
                                        Text(line, color = Color.White, textAlign = TextAlign.Center,
                                            modifier = Modifier.align(Alignment.Center).background(Color(0xBB101522)).padding(4.dp))
                                    }
                                }
                                Text("Linha do tempo  •  %.2f s".format(state.total / 1000.0))
                                ClipStrip(state) { index ->
                                    model.select(index)
                                    preview.seekTo(index, 0L)
                                }
                                Row(Modifier.horizontalScroll(rememberScrollState())) {
                                    TextButton(enabled = !state.busy && state.index > 0, onClick = { model.edit("left") }) { Text("← Mover") }
                                    TextButton(enabled = !state.busy, onClick = {
                                        val index = preview.currentMediaItemIndex
                                        val position = preview.currentPosition
                                        model.select(index)
                                        model.edit("split", position)
                                    }) { Text("Dividir no cursor") }
                                    TextButton(enabled = !state.busy, onClick = { model.edit("duplicate") }) { Text("Duplicar") }
                                    TextButton(enabled = !state.busy, onClick = { model.edit("remove") }) { Text("Remover") }
                                    TextButton(enabled = !state.busy && state.index < state.clips.lastIndex, onClick = { model.edit("right") }) { Text("Mover →") }
                                }
                                Text("Clipe ${state.index + 1}  •  Ajustar corte")
                                Text("Entrada  %.2f s     •     Saída  %.2f s".format(range.start / 1000, range.endInclusive / 1000))
                                RangeSlider(value = range, enabled = !state.busy,
                                    valueRange = 0f..cut.duration.toFloat(),
                                    onValueChange = { if (it.endInclusive.toLong() > it.start.toLong()) range = it },
                                    onValueChangeFinished = {
                                        model.edit("trim", range.start.toLong(),
                                            range.endInclusive.toLong().coerceAtMost(cut.duration))
                                    })
                                FineTrim(cut, !state.busy) { start, end -> model.edit("trim", start, end) }
                                Text("Cortes com IA", style = MaterialTheme.typography.titleMedium)
                                Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                    OutlinedButton(enabled = !state.busy, onClick = { preview.pause(); consent = true }) { Text("30–60 s") }
                                    OutlinedButton(enabled = !state.busy, onClick = { preview.pause(); consent = false }) { Text("5–15 min") }
                                }
                                if (cut.srt.isNotBlank()) {
                                    Text("Cortes por legenda • offline")
                                    Row(Modifier.horizontalScroll(rememberScrollState())) {
                                        TextButton(enabled = !state.busy, onClick = { preview.pause(); model.analyze(true, true) }) { Text("30–60 s") }
                                        TextButton(enabled = !state.busy, onClick = { preview.pause(); model.analyze(false, true) }) { Text("5–15 min") }
                                    }
                                }
                                state.suggestions.forEachIndexed { i, item ->
                                    Card(Modifier.fillMaxWidth()) {
                                        Column(Modifier.padding(12.dp)) {
                                            Text("${item.score}/100  •  ${item.title}", style = MaterialTheme.typography.titleMedium)
                                            Text("%.1f s – %.1f s".format(item.cut.start / 1000.0, item.cut.end / 1000.0))
                                            Text(item.reason)
                                            Row(Modifier.horizontalScroll(rememberScrollState())) {
                                                TextButton(enabled = !state.busy, onClick = { model.applyHighlight(item) }) { Text("Aplicar corte") }
                                                TextButton(enabled = !state.busy && item.srt.isNotBlank(), onClick = {
                                                    pendingSrt = i
                                                    subtitles.launch("BLS-corte-${i+1}.srt")
                                                }) { Text("Salvar legenda SRT") }
                                            }
                                        }
                                    }
                                }
                                OutlinedButton(enabled = !state.busy, onClick = {
                                    preview.pause()
                                    loadSrt.launch(arrayOf("application/x-subrip", "text/*", "application/octet-stream"))
                                }) { Text("Importar SRT para este clipe") }
                                if (cut.srt.isNotBlank()) {
                                    FilterChip(selected = cut.showText, enabled = !state.busy,
                                        onClick = { model.edit("captions") }, label = { Text("Legendas animadas no MP4") })
                                    TextButton(enabled = !state.busy, onClick = {
                                        pendingSrt = -2
                                        subtitles.launch("BLS-legenda.srt")
                                    }) { Text("Salvar SRT deste corte") }
                                }
                                OutputPanel(model.output, !state.busy, model::configure)
                                if (state.busy) Text(state.note)
                                if (model.exporting) TextButton(onClick = model::cancelExport) { Text("Cancelar exportação") }
                                Button(enabled = !state.busy, modifier = Modifier.fillMaxWidth(), onClick = {
                                    preview.pause()
                                    save.launch("BLS-${System.currentTimeMillis()}.mp4")
                                }) { Text("Exportar MP4  •  %.2f s".format(state.total / 1000.0)) }
                            }
                        }



                    }
                }
            }
        }
    }
}
