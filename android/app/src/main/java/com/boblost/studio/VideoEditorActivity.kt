package com.boblost.studio

import android.app.Application
import android.media.MediaMetadataRetriever
import android.net.Uri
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

data class Cut(val uri: Uri, val duration: Long, val start: Long = 0, val end: Long = duration) {
    fun media() = MediaItem.Builder().setUri(uri).setClippingConfiguration(
        MediaItem.ClippingConfiguration.Builder().setStartPositionMs(start).setEndPositionMs(end).build()
    ).build()
}

data class EditState(val cut: Cut? = null, val busy: Boolean = false, val note: String = "")

@UnstableApi
class CutModel(private val app: Application) : AndroidViewModel(app) {
    val state = MutableStateFlow(EditState())
    private var transformer: Transformer? = null
    private var temp: File? = null

    fun load(uri: Uri) {
        if (state.value.busy) return
        state.value = state.value.copy(busy = true, note = "Lendo vídeo…")
        viewModelScope.launch {
            try {
                val duration = withContext(Dispatchers.IO) {
                    val reader = MediaMetadataRetriever()
                    try {
                        reader.setDataSource(app, uri)
                        require(reader.extractMetadata(MediaMetadataRetriever.METADATA_KEY_HAS_VIDEO) == "yes")
                        requireNotNull(reader.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)).toLong()
                    } finally { reader.release() }
                }
                require(duration > 0)
                state.value = EditState(Cut(uri, duration))
            } catch (e: Exception) {
                if (e is CancellationException) throw e
                state.value = state.value.copy(busy = false, note = "Não foi possível ler este vídeo.")
            }
        }
    }

    private fun finishExport(ok: Boolean) {
        temp?.delete()
        temp = null
        transformer = null
        state.value = state.value.copy(busy = false, note =
            if (ok) "Vídeo salvo." else "Falha na exportação. Confira o espaço e o formato do vídeo.")
    }

    fun export(destination: Uri) {
        val cut = state.value.cut ?: return
        if (state.value.busy || destination == cut.uri) return
        state.value = state.value.copy(busy = true, note = "Exportando… Mantenha o editor aberto.")
        try {
            val file = File.createTempFile("bls-", ".mp4", app.cacheDir)
            temp = file
            val engine = Transformer.Builder(app).addListener(object : Transformer.Listener {
                override fun onError(composition: Composition, result: ExportResult, exception: ExportException) {
                    finishExport(false)
                }
                override fun onCompleted(composition: Composition, result: ExportResult) {
                    transformer = null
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
            engine.start(EditedMediaItem.Builder(cut.media()).build(), file.absolutePath)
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
            BackHandler(enabled = state.busy) {}
            MaterialTheme(colorScheme = darkColorScheme(primary = Color(0xFF75E4CE), background = Color(0xFF0C1019))) {
                Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
                    Column(Modifier.safeDrawingPadding().verticalScroll(rememberScrollState()).padding(20.dp),
                        verticalArrangement = Arrangement.spacedBy(12.dp)) {
                        Text("BOB LOST STUDIO", color = MaterialTheme.colorScheme.primary)
                        Text("Editor de vídeo", style = MaterialTheme.typography.headlineMedium)
                        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            OutlinedButton(enabled = !state.busy, onClick = { finish() }) { Text("Voltar") }
                            Button(enabled = !state.busy, onClick = { picker.launch(arrayOf("video/*")) }) {
                                Text(if (state.cut == null) "Importar vídeo" else "Trocar vídeo")
                            }
                        }
                        state.cut?.let { cut ->
                            key(cut.uri, cut.duration) {
                                var range by remember { mutableStateOf(cut.start.toFloat()..cut.end.toFloat()) }
                                val preview = remember { ExoPlayer.Builder(applicationContext).build() }
                                DisposableEffect(preview) {
                                    player = preview
                                    onDispose { player = null; preview.release() }
                                }
                                LaunchedEffect(cut) {
                                    preview.setMediaItem(cut.media())
                                    preview.prepare()
                                }
                                AndroidView(factory = { ctx -> PlayerView(ctx).apply { this.player = preview } },
                                    modifier = Modifier.fillMaxWidth().height(240.dp))
                                Text("Entrada  %.2f s     •     Saída  %.2f s".format(range.start / 1000, range.endInclusive / 1000))
                                RangeSlider(value = range, enabled = !state.busy,
                                    valueRange = 0f..cut.duration.toFloat(),
                                    onValueChange = { if (it.endInclusive.toLong() > it.start.toLong()) range = it },
                                    onValueChangeFinished = {
                                        model.state.value = EditState(cut.copy(start = range.start.toLong(),
                                            end = range.endInclusive.toLong().coerceAtMost(cut.duration)))
                                    })
                                Button(enabled = !state.busy, modifier = Modifier.fillMaxWidth(), onClick = {
                                    preview.pause()
                                    save.launch("BLS-${System.currentTimeMillis()}.mp4")
                                }) { Text("Exportar MP4  •  %.2f s".format((cut.end - cut.start) / 1000.0)) }
                            }
                        }
                        if (state.busy) LinearProgressIndicator(Modifier.fillMaxWidth())
                        Text(state.note)
                    }
                }
            }
        }
    }
}
