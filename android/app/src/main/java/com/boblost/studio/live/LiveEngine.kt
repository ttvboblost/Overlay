package com.boblost.studio.live

import android.annotation.SuppressLint
import android.app.Activity
import android.content.ComponentCallbacks2
import android.content.Context
import android.graphics.Bitmap
import android.media.MediaCodec
import android.media.projection.MediaProjection
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import androidx.annotation.MainThread
import androidx.core.content.ContextCompat
import com.pedro.common.ConnectChecker
import com.pedro.common.socket.base.SocketType
import com.pedro.encoder.CodecErrorCallback
import com.pedro.encoder.input.sources.audio.AudioSource
import com.pedro.encoder.input.sources.audio.InternalAudioSource
import com.pedro.encoder.input.sources.video.Camera2Source
import com.pedro.encoder.input.sources.video.ScreenSource
import com.pedro.encoder.input.sources.video.VideoSource
import com.pedro.encoder.utils.CodecUtil
import com.pedro.library.base.recording.RecordController
import com.pedro.library.base.StreamBase
import com.pedro.library.rtmp.RtmpStream
import com.pedro.library.util.streamclient.RtmpStreamClient
import com.pedro.library.util.BitrateAdapter
import org.json.JSONObject
import java.util.concurrent.Executors
import java.util.concurrent.RejectedExecutionException
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit

/**
 * Motor da live: fontes → GPU (+ overlay) → H.264/AAC por hardware → RTMPS.
 *
 * Threads: todo método público roda na thread principal (o plugin garante isso).
 * Rede (Render) só em [io]. Callbacks do RootEncoder chegam em threads dele e são
 * reenviados para a principal com a geração atual ([gen]); se a live mudou, o callback é ignorado.
 *
 * Proteções para 1–2 GB:
 *  - Faixa do aparelho ([DeviceTier]) decide resolução, bitrate, fila de envio e teto do overlay.
 *  - Quadros nunca saem da GPU (sem Bitmap/ByteArray por quadro → sem pausas de GC).
 *  - Fila RTMP limitada ([LiveProfile.cacheSize]). Fila cheia por ~10 s com bitrate no piso →
 *    descarta o atrasado e pede keyframe (atraso não cresce; RAM não cresce).
 *  - Memória: 1º aviso reduz o overlay; crítico tira o overlay; crítico de novo em 60 s desce
 *    para 480p30. Sem pressão por 5 min, oferece voltar (ou volta sozinho com autoRestore).
 *  - Encoder: erro → reset do encoder (até 2 em 60 s) → desce um degrau. Encoder parado ~6 s → idem.
 *
 * Troca de resolução no meio da live ("soft restart"): para o stream, libera câmera e encoder,
 * prepara de novo no novo perfil e reconecta na mesma URL e na mesma sessão. Corta 2–4 s.
 * Exceção: modo Tela no Android 14+ — o MediaProjection só cria a tela virtual uma vez, então
 * ali a queda é "no lugar": mesma resolução, com bitrate, fps e overlay do perfil menor.
 */
private const val MEMORY_POLL_TICKS = 5

class LiveEngine(
    ctx: Context,
    private val activityProvider: () -> Activity?,
    private val listener: Listener,
) : ConnectChecker {

    interface Listener { fun onEvent(type: String, data: JSONObject) }

    enum class State(val js: String) {
        IDLE("idle"), STARTING("starting"), LIVE("live"), RECONNECTING("reconnecting"),
        ADJUSTING("adjusting"), RECORDING("recording"), STOPPING("stopping")
    }

    /** Service (dono do motor). Usado só para o overlay; o resto usa o contexto da aplicação. */
    private val serviceCtx = ctx
    private val app = ctx.applicationContext
    private val main = Handler(Looper.getMainLooper())
    private val io = Executors.newSingleThreadScheduledExecutor { r -> Thread(r, "BobLive-io").apply { isDaemon = true } }

    private var stream: StreamBase? = null
    private var localFile: GalleryRecording? = null
    @Volatile private var liveRecordingTap: LiveRecordingTap? = null
    @Volatile private var recordRejected: String? = null

    @MainThread
    private fun startLiveRecording(): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q || state != State.LIVE || freeRecordingBytes() < 128L * 1024 * 1024)
            return false
        val tap = liveRecordingTap ?: return false
        if (!tap.start()) return false
        runCatching { stream?.requestKeyframe() }
        main.postDelayed({
            if (liveRecordingTap === tap && tap.state == "starting") tap.finish()
        }, 8_000)
        return true
    }

    @MainThread
    private fun finishLiveRecording(): Boolean =
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && liveRecordingTap?.finish() == true

    private fun liveRecordingStatus(): String? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q)
        liveRecordingTap?.state?.takeUnless { it == "unavailable" } else null

    private class RecordingRemote(val api: LiveApi, val deck: Boolean, val facecamA01: Boolean) {
        val id = java.util.UUID.randomUUID().toString()
        @Volatile var token: String? = null
        @Volatile var closed = false
        val frame = java.util.concurrent.atomic.AtomicReference<String?>()
        @Volatile var facecamOff = false
        val reply = java.util.concurrent.atomic.AtomicReference<JSONObject?>()
        var lastFacecamOkAt = 0L // IO thread
        var answered: String? = null // IO thread
        var lastPhoto = 0L // main thread
    }
    private var recordingRemote: RecordingRemote? = null
    val isLocalRecording get() = cfg?.localRecording == true && state != State.IDLE
    private var overlay: OverlayLayer? = null
    private var screenPlacementFilter: NativeScreenPlacementFilter? = null
    private var screenPlacement = ScreenPlacement.FULLSCREEN
    private var screenPlacementEpoch = 0
    private var sourceFilterSnapshot: SourceFilterSnapshot? = null
    private fun activeSourceFilters(): List<FilterPass> = if(source==LiveConfig.SOURCE_SCREEN)
        sourceFilterSnapshot?.screen.orEmpty() else sourceFilterSnapshot?.camera.orEmpty()
    @MainThread
    private fun applySourceFilters(s: StreamBase, snapshot: SourceFilterSnapshot) {
        if(stream!==s)return
        sourceFilterSnapshot=snapshot
        screenFacecam?.filter?.filters=snapshot.camera
        applyScreenPlacement(s,if(source==LiveConfig.SOURCE_SCREEN)snapshot.placement?:screenPlacement else ScreenPlacement.FULLSCREEN)
    }

    /** No additional GPU pass for fullscreen legacy scenes. */
    @MainThread
    private fun applyScreenPlacement(s: StreamBase, next: ScreenPlacement) {
        if (stream !== s) return
        screenPlacement = next
        val previous = screenPlacementFilter
        val filters = activeSourceFilters()
        if (next == ScreenPlacement.FULLSCREEN && filters.isEmpty()) {
            if (previous != null) {
                s.getGlInterface().removeFilter(previous)
                screenPlacementFilter = null
            }
        } else if (previous == null) {
            val filter = NativeScreenPlacementFilter(next){
                main.post{if(stream===s&&state!=State.STOPPING&&state!=State.IDLE)fail("Não foi possível aplicar os filtros de vídeo na GPU.")}
            }.apply { update(next,filters) }
            // Always below overlays, stinger and local native facecam.
            s.getGlInterface().addFilter(0, filter)
            screenPlacementFilter = filter
        } else previous.update(next,filters)
    }

    @MainThread
    private fun withInitialScreenPlacement(s: StreamBase, ready: () -> Unit) {
        if (stream !== s || state != State.STARTING) return
        val layer = overlay
        if (layer == null || cfg?.competitive == true) { ready(); return }
        if(source!=LiveConfig.SOURCE_SCREEN){
            layer.awaitSourceFilters(cfg?.requireSourceFilters==true){snapshot->
                if(stream!==s||state!=State.STARTING)return@awaitSourceFilters
                if(snapshot==null&&cfg?.requireSourceFilters==true){fail("Não foi possível carregar os filtros de vídeo.");return@awaitSourceFilters}
                if(snapshot!=null)applySourceFilters(s,snapshot)
                ready()
            }
            return
        }
        val generation = gen
        layer.awaitScreenPlacement { placement ->
            if (generation != gen || stream !== s || state != State.STARTING) return@awaitScreenPlacement
            if (placement == null) {
                fail("Não foi possível confirmar a geometria da captura de tela.")
                return@awaitScreenPlacement
            }
            applyScreenPlacement(s, placement)
            layer.awaitSourceFilters(cfg?.requireSourceFilters==true){snapshot->
                if(generation!=gen||stream!==s||state!=State.STARTING)return@awaitSourceFilters
                if(snapshot==null&&cfg?.requireSourceFilters==true){fail("Não foi possível carregar os filtros de vídeo.");return@awaitSourceFilters}
                if(snapshot!=null)applySourceFilters(s,snapshot)
                ready()
            }
        }
    }

    @MainThread
    private fun startScreenPlacementPoll() {
        val epoch = ++screenPlacementEpoch
        val generation = gen
        fun poll() {
            val s = stream ?: return
            val layer = overlay ?: return
            if (epoch != screenPlacementEpoch || generation != gen ||
                cfg?.competitive == true ||
                state == State.IDLE || state == State.STOPPING) return
            layer.readSourceFilters(sourceFilterSnapshot?.revision,onGpuError={
                if(epoch==screenPlacementEpoch&&generation==gen&&stream===s&&overlay===layer)
                    fail("Não foi possível aplicar os filtros da câmera na GPU.")
            }){snapshot->
                if(epoch!=screenPlacementEpoch||generation!=gen||stream!==s||overlay!==layer)return@readSourceFilters
                if(snapshot!=null)applySourceFilters(s,snapshot)
                // Modern bundles publish geometry and filter lists as one revision.
                // The legacy geometry reader is only used when that metadata is absent.
                if(source==LiveConfig.SOURCE_SCREEN&&sourceFilterSnapshot?.placement==null){
                    layer.readScreenPlacement { placement ->
                        if(epoch!=screenPlacementEpoch||generation!=gen||stream!==s||overlay!==layer)return@readScreenPlacement
                        if(placement!=null&&placement!=screenPlacement)applyScreenPlacement(s,placement)
                        main.postDelayed({poll()},500)
                    }
                }else main.postDelayed({poll()},500)
            }
        }
        poll()
    }

    private var screenFacecam: NativeScreenFacecam? = null
    private var facecamArmed = false
    private var facecamSceneCamera = false
    private var facecamForeground = false
    private var facecamStatus = "off"
    private var facecamFacing = "front"
    private var facecamPlacement = FacecamPlacement.DEFAULT
    private var facecamCaptureEnabled = true
    private var facecamPresentationEpoch = 0
    private var facecamPresentationAllowed = true
    private var lastFacecamPresentation = 0L
    private var facecamReadSequence = 0L
    private var facecamAppliedSequence = 0L
    // Scene switching only changes placement/visibility. Explicit room capture
    // disable closes Camera2 but keeps the already-authorized session armed.
    private val facecamPresentationPoll = object : Runnable {
        override fun run() {
            if (!facecamArmed || stream == null) return
            val layer = overlay
            if (layer == null || !facecamPresentationAllowed || SystemClock.elapsedRealtime() - lastFacecamPresentation > 800L) screenFacecam?.setVisible(false)
            val epoch = facecamPresentationEpoch
            val sequence = ++facecamReadSequence
            if (layer != null) layer.readNativeFacecamPresentation(facecamSceneCamera) { position, visible, mirror, transition, captureEnabled ->
                if (!facecamArmed || epoch != facecamPresentationEpoch || overlay !== layer || sequence <= facecamAppliedSequence) return@readNativeFacecamPresentation
                facecamAppliedSequence = sequence
                lastFacecamPresentation = SystemClock.elapsedRealtime()
                if (facecamSceneCamera && captureEnabled != null && captureEnabled != facecamCaptureEnabled) {
                    facecamCaptureEnabled = captureEnabled
                    if (!captureEnabled) {
                        stopScreenFacecam(keepPresentationPoll = true)
                        facecamStatus = "disabled"
                        emitState()
                    } else runCatching { mountScreenFacecam() }.onFailure {
                        suspendScreenFacecam("Câmera indisponível; a captura continua.")
                    }
                }
                val camera = screenFacecam ?: return@readNativeFacecamPresentation
                if (position != null && position != facecamPlacement) {
                    facecamPlacement = position
                    camera.place(position)
                }
                mirror?.let { camera.setMirror(it) }
                camera.setVisible(facecamPresentationAllowed && !transition && visible == true && position != null)
            }
            if (facecamArmed) main.postDelayed(this, 150L)
        }
    }
    private fun startFacecamPresentationPoll() {
        main.removeCallbacks(facecamPresentationPoll)
        main.post(facecamPresentationPoll)
    }

    @MainThread
    internal fun configureScreenFacecam(enabled: Boolean?, facing: String?, placement: FacecamPlacement?, cameraForeground: Boolean, sceneCamera: Boolean? = null, captureEnabled: Boolean? = null): Boolean {
        if (enabled == true && (state == State.STOPPING ||
            (state != State.IDLE && (source != LiveConfig.SOURCE_SCREEN || cfg?.competitive == true || !cameraForeground ||
                (sceneCamera == true && overlay == null))))) return false
        if (captureEnabled != null) facecamCaptureEnabled = captureEnabled
        if (sceneCamera != null) {
            facecamSceneCamera = sceneCamera
            overlay?.setNativeSceneCameraActive(sceneCamera)
            screenFacecam?.setVisible(!sceneCamera)
            if (sceneCamera) screenFacecam?.filter?.filters = emptyList()
        }
        if (placement != null) {
            facecamPlacement = placement
            screenFacecam?.place(placement)
        }
        when (enabled) {
            true -> {
                if (screenFacecam != null && facing != null && facing != facecamFacing) stopScreenFacecam()
                facecamFacing = facing ?: facecamFacing
                facecamForeground = cameraForeground
                facecamArmed = true
                if (screenFacecam == null) facecamStatus = if (facecamCaptureEnabled) "armed" else "disabled"
                if (state != State.IDLE) runCatching { mountScreenFacecam() }.onFailure {
                    suspendScreenFacecam("Facecam indisponível; a captura continua.")
                }
            }
            false -> {
                facecamArmed = false
                stopScreenFacecam()
                facecamStatus = "off"
            }
            null -> Unit
        }
        if (enabled != null && state != State.IDLE) emitState()
        return true
    }

    @MainThread
    fun onCaptureForeground(cameraForeground: Boolean) { facecamForeground = cameraForeground }

    private fun mountScreenFacecam() {
        val s = stream ?: return
        if (!facecamArmed || screenFacecam != null) return
        if (!facecamCaptureEnabled && facecamSceneCamera) { startFacecamPresentationPoll(); return }
        if (source != LiveConfig.SOURCE_SCREEN || cfg?.competitive == true || !facecamForeground) {
            suspendScreenFacecam("A facecam local requer gravação ou live de tela com a câmera autorizada.")
            return
        }
        val producerEpoch = ++facecamPresentationEpoch
        val facecam = NativeScreenFacecam(serviceCtx, facecamFacing) { result ->
            if (stream !== s || facecamPresentationEpoch != producerEpoch || screenFacecam == null) return@NativeScreenFacecam
            if (result == "unavailable") suspendScreenFacecam("Câmera indisponível; a captura continua sem facecam.")
            else { facecamStatus = result; emitState() }
        }
        screenFacecam = facecam
        facecam.filter.filters = sourceFilterSnapshot?.camera.orEmpty()
        if (facecamSceneCamera || overlayUrl?.contains("facecam=g42") == true) facecam.setVisible(false)
        facecamStatus = "opening"
        facecam.mount(facecamPlacement)
        try {
            s.getGlInterface().addFilter(facecam.filter)
            startFacecamPresentationPoll()
        }
        catch (_: Exception) { suspendScreenFacecam("Facecam indisponível; a captura continua.") }
    }

    private fun stopScreenFacecam(keepPresentationPoll: Boolean = false) {
        ++facecamPresentationEpoch
        if (!keepPresentationPoll) main.removeCallbacks(facecamPresentationPoll)
        val facecam = screenFacecam ?: return
        screenFacecam = null
        facecam.close()
        stream?.let { runCatching { it.getGlInterface().removeFilter(facecam.filter) } }
    }

    private fun suspendScreenFacecam(message: String) {
        if (!facecamArmed && screenFacecam == null) return
        facecamArmed = false
        stopScreenFacecam()
        facecamStatus = "unavailable"
        warn("native_facecam_unavailable", message)
        emitState()
    }
    private var overlayUrl: String? = null
    private var overlaySuspended = false
    private var api: LiveApi? = null
    private var cfg: LiveConfig? = null
    @Volatile private var currentDestinationAudio: ParallelTwitchAudio? = null
    private var cleanGameOnly = false
    private var streamAudioMode = "legacy"
    private var destinationFallback: String? = null
    private var tier: DeviceTier = DeviceTier.MID
    private var profile: LiveProfile = DeviceProfile.P720
    /** Perfil de onde a live desceu (para poder voltar). null = está no perfil escolhido. */
    private var downgradedFrom: LiveProfile? = null
    /** Queda "no lugar" (Android 14+ no modo Tela): resolução igual, limites do perfil menor. */
    private var inPlaceProfile: LiveProfile? = null
    private var sessionId: String? = null
    @Volatile private var acknowledgedCommand: String? = null
    private var watchUrl: String? = null
    /** URLs com chave: em memória só durante a live; nunca em log ou evento. */
    private var ingestUrls: Map<String, String> = emptyMap()
    private enum class OutputState(val js: String) {
        CONNECTING("connecting"), LIVE("live"), RETRYING("reconnecting"), FAILED("failed")
    }
    private data class Output(var state: OutputState = OutputState.CONNECTING, var bitrate: Long = 0L,
                              var queueHighTicks: Int = 0, var lastSent: Long = 0, var stallTicks: Int = 0,
                              var connectSince: Long = SystemClock.elapsedRealtime())
    private val outputs = linkedMapOf<String, Output>()
    private var projection: MediaProjection? = null
    /** Android 14+: este MediaProjection já criou uma tela virtual e não pode criar outra. */
    private var projectionScreenUsed = false
    private var bitrateAdapter: BitrateAdapter? = null
    private var heartbeat: ScheduledFuture<*>? = null
    private var thermalListener: PowerManager.OnThermalStatusChangedListener? = null
    private var gen = 0
    private var released = false
    /** Hora (relógio de parede) em que a live entrou no ar; o painel usa para o cronômetro. */
    private var startedAtWall = 0L

    var state = State.IDLE; private set
    var source = LiveConfig.SOURCE_CAMERA; private set
    var audioMode = LiveConfig.AUDIO_MIC; private set
    var muted = false; private set
    val hasProjection get() = projection != null
    /** A tela pode ser (re)ligada com a projeção atual? */
    val canUseScreen get() = projection != null && !(projectionScreenUsed && Build.VERSION.SDK_INT >= 34)

    private val audioPeak = java.util.concurrent.atomic.AtomicInteger(-1)
    @Volatile private var lastBitrate = 0L
    @Volatile private var thermalStatus = 0
    private var thermalCap = 1f

    // monitor
    private var lastSentVideo = 0L
    private var stallTicks = 0
    private var queueHighTicks = 0
    private var encoderResets = ArrayDeque<Long>()
    private var pressureEvents = ArrayDeque<Long>()
    private var lastPressureAt = 0L
    private var restoreOffered = false
    private var softRestarts = 0
    private val lastWarnAt = HashMap<String, Long>()

    private val ticker = object : Runnable {
        override fun run() {
            tick()
            if (stream != null && state != State.STOPPING && state != State.IDLE) {
                main.removeCallbacks(this)
                main.postDelayed(this, LiveLimits.TICK_MS)
            }
        }
    }

    private val effective get() = inPlaceProfile ?: profile

    // ------------------------------------------------------------------ início

    @MainThread
    fun start(c: LiveConfig, mp: MediaProjection?) {
        check(!released) { "motor liberado" }
        if (state != State.IDLE) { warn("already_live", "Já existe uma live em andamento."); return }
        val myGen = ++gen
        cfg = c
        streamAudioMode = if (DestinationAudioSettings.isolatedAnalog) DestinationAudioSettings.mode else "legacy"
        cleanGameOnly = streamAudioMode != "legacy"
        destinationFallback = null
        projection = mp
        source = c.source
        audioMode = c.audio
        muted = false
        tier = DeviceProfile.tier(app)
        profile = if (c.localRecording && c.quality == "1080p") DeviceProfile.P1080 else DeviceProfile.choose(app, c.quality)
        if (!c.localRecording && c.destination == LiveConfig.MULTISTREAM_DESTINATION &&
            profile.videoBitrate > DeviceProfile.P720_LITE.videoBitrate) {
            profile = DeviceProfile.P720_LITE
            warn("multistream_quality", "Duas plataformas usam mais upload. Começando em 720p30 leve.")
        }
        resetMonitor()
        softRestarts = 0
        downgradedFrom = null
        inPlaceProfile = null
        if (!c.localRecording && c.quality == "1080p" && profile.height < 1080) {
            warn("quality_downgraded", "Este aparelho não aguenta 1080p30 com segurança. Usando ${profile.label}.")
        }
        if (!c.localRecording && c.quality == "720p" && tier == DeviceTier.MIN) {
            warn("quality_heavy", "720p pode travar neste aparelho. Se a live engasgar, use 480p30.")
        }
        val free = DeviceProfile.availRamMb(app)
        if (free < LiveLimits.MIN_FREE_MB_START) {
            warn("memory_before_start", "Só $free MB de memória livre. Feche outros apps antes da live para ela não cair.")
        }
        if (LiveConfig.needsPlayback(c.audio) && (mp == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.Q)) {
            if (LiveConfig.isWiredMixer(c.audio) || cleanGameOnly) {
                fail("Permita a captura do jogo para usar o modo de áudio escolhido.")
                return
            }
            audioMode = LiveConfig.AUDIO_MIC
            warn("internal_audio_unavailable", "Som do celular exige Android 10+ e permissão de captura. Usando só o microfone.")
        }
        if (cleanGameOnly && audioMode == LiveConfig.AUDIO_INTERNAL) {
            fail("Áudio limpo requer Mic ou Mic + Jogo para usar a captura filtrada.")
            return
        }
        val usesMic = audioMode != LiveConfig.AUDIO_INTERNAL
        val micAvailable = AudioInputManager.get(app).selected(LiveConfig.isWiredMixer(audioMode)) != null
        if (AudioInputPolicy.blockStart(c.localRecording, usesMic, micAvailable)) {
            fail("Selecione uma entrada no Mixer. O microfone interno não será usado automaticamente.")
            return
        }
        if (c.localRecording) {
            if (usesMic && !micAvailable) warn(
                "recording_waiting_for_mic",
                "Gravando sem microfone até o Android reconhecer a entrada externa.",
            )
            beginRecording(c)
            return
        }
        setState(State.STARTING, "Pedindo a URL de transmissão…")
        val client = LiveApi(c.apiBase).also { api = it }
        submitIo {
            try {
                val res = client.start(c.destination, c.title, c.privacy, c.allowPlainRtmp, c.presetId, c.targets)
                main.post {
                    if (gen == myGen && state == State.STARTING) begin(res)
                    else submitIo { runCatching { client.stop(res.sessionId, "cancelled") } }
                }
            } catch (e: Exception) {
                val msg = (e as? LiveApi.ApiException)?.message ?: "sem conexão com o servidor"
                main.post { if (gen == myGen) fail("Não foi possível iniciar: $msg") }
            }
        }
    }

    @MainThread
    private fun beginRecording(c: LiveConfig) {
        setState(State.STARTING, "Preparando a gravação local…")
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q ||
            (source == LiveConfig.SOURCE_SCREEN && projection == null)) {
            fail("A gravação precisa da permissão de captura de tela e do Android 10 ou mais novo.")
            return
        }
        if (freeRecordingBytes() < 128L * 1024 * 1024) {
            fail("Libere pelo menos 128 MB de armazenamento antes de gravar.")
            return
        }
        val url = c.overlayUrl ?: run { fail("Abra a cena do Studio antes de gravar."); return }
        val s = prepareStream(c, profile) ?: run {
            val message = if (c.quality == "auto") "O encoder não conseguiu preparar a gravação."
                else "Não foi possível gravar em ${profile.label} neste aparelho. Selecione outra resolução."
            fail(message)
            return
        }
        stream = s
        try {
            val file = GalleryRecording.open(app).also { localFile = it }
            s.setRecordController(file.muxer())
            val generation = gen
            s.getGlInterface().setForceRender(true, profile.fps)
            s.setEncoderErrorCallback(object : CodecErrorCallback {
                override fun onCodecError(type: CodecUtil.CodecTypeError, e: MediaCodec.CodecException) {
                    main.post { if (generation == gen) fail("O encoder parou. Finalizando a gravação.") }
                }
            })
            overlayUrl = url
            mountOverlay(s, url)
            overlay?.awaitScene { ready ->
                if (generation != gen || state != State.STARTING) return@awaitScene
                if (!ready) {
                    fail("Não foi possível carregar as overlays antes de gravar.")
                    return@awaitScene
                }
                withInitialScreenPlacement(s) {
                try {
                    s.startRecord(file.name, listener = object : RecordController.Listener {
                        override fun onStatusChange(status: RecordController.Status) {
                            if (status != RecordController.Status.RECORDING) return
                            main.post {
                                if (generation == gen && state == State.STARTING) {
                                    startedAtWall = System.currentTimeMillis()
                                    setState(State.RECORDING, null)
                                    runCatching { mountScreenFacecam() }.onFailure {
                                        suspendScreenFacecam("Facecam indisponível; a captura continua.")
                                    }
                                    if (c.recordingDeck || c.recordingFacecamA01) {
                                        startRecordingRemote(c.apiBase, generation, c.recordingDeck, c.recordingFacecamA01)
                                    }
                                }
                            }
                        }
                        override fun onError(e: Exception?) {
                            main.post { if (generation == gen) fail("Falha ao gravar no armazenamento.") }
                        }
                    })
                    if (source == LiveConfig.SOURCE_SCREEN) projectionScreenUsed = true
                    applyMute()
                    registerThermal()
                    startTicker()
                    startScreenPlacementPoll()
                    main.postDelayed({
                        if (generation == gen && state == State.STARTING) fail("Nenhum quadro ficou pronto para gravar.")
                    }, 8_000)
                } catch (_: Exception) {
                    fail(if (LiveConfig.isWiredMixer(c.audio)) "A gravação não conseguiu abrir a entrada da interface externa. O microfone interno não foi usado."
                        else "Não foi possível iniciar a gravação local.")
                }
                }
            } ?: fail("Não foi possível montar as overlays.")
        } catch (_: Exception) {
            fail("Não foi possível iniciar a gravação local.")
        }
    }

    private fun freeRecordingBytes(): Long = runCatching {
        val directory = app.getExternalFilesDir(null) ?: app.filesDir
        android.os.StatFs(directory.absolutePath).availableBytes
    }.getOrDefault(0L)

    @MainThread
    private fun begin(res: LiveApi.StartResult) {
        val c = cfg ?: return
        acknowledgedCommand = null
        recordRejected = null
        sessionId = res.sessionId
        remotePreviewSupported = res.remotePreview
        remotePreviewFrame.set(null)
        watchUrl = res.watchUrl
        ingestUrls = res.ingests.toMap()

        val s = prepareStream(c, profile) ?: run {
            fail(if (c.competitive) "Modo competitivo: não foi possível iniciar o encoder H.264 por hardware."
                 else "O aparelho não conseguiu preparar o encoder de vídeo.")
            return
        }
        stream = s
        configureStream(s)

        overlayUrl = c.overlayUrl
        overlaySuspended = false
        c.overlayUrl?.let { url ->
            mountOverlay(s, url)
            if (!OverlayLayer.canDrawOverlays(app) && c.source == LiveConfig.SOURCE_SCREEN) {
                warn("overlay_background", "Sem a permissão \"Sobrepor a outros apps\", o overlay pode congelar enquanto você estiver no jogo.")
            }
        }

        withInitialScreenPlacement(s) {
        setState(State.STARTING, "Conectando à plataforma…")
        try {
            startTransport(s)
            if (source == LiveConfig.SOURCE_SCREEN) projectionScreenUsed = true
            // Camera2 is optional and must never prevent the screen encoder
            // and transport from starting. Add it after the base is running.
            runCatching { mountScreenFacecam() }.onFailure {
                suspendScreenFacecam("Facecam indisponível; a captura continua.")
            }
        } catch (e: Exception) {
            fail(if (LiveConfig.isWiredMixer(c.audio)) "Não foi possível iniciar com a interface externa. O microfone interno não foi usado." else "Falha ao abrir câmera/microfone.")
            return@withInitialScreenPlacement
        }
        applyMute()
        registerThermal()
        if (s is StudioDualRtmpStream) startHeartbeat()
        startTicker()
        startScreenPlacementPoll()
        }
    }

    /** Ajustes que valem para cada stream novo (início e troca de resolução). */
    @MainThread
    private fun configureStream(s: StreamBase) {
        val myGen = gen
        // Tela parada (menu de jogo, lobby) ainda precisa mandar quadros para a plataforma não cair.
        s.getGlInterface().setForceRender(true, profile.fps)
        outputs.clear()
        if (s is StudioDualRtmpStream) {
            s.outputs.forEach { (name, client) ->
                outputs[name] = Output()
                configureClient(client, dual = true)
            }
        } else {
            configureClient((s as RtmpStream).getStreamClient(), dual = false)
        }
        s.setEncoderErrorCallback(object : CodecErrorCallback {
            override fun onCodecError(type: CodecUtil.CodecTypeError, e: MediaCodec.CodecException) {
                main.post { if (gen == myGen) onEncoderError(type) }
            }
        })
        val p = profile
        bitrateAdapter = BitrateAdapter { bitrate ->
            // Piso: abaixo dele é melhor descartar quadros atrasados do que mandar borrão.
            stream?.setVideoBitrateOnFly(maxOf(bitrate, p.minBitrate))
        }.apply { setMaxBitrate((p.videoBitrate * thermalCap).toInt()) }
    }

    private fun configureClient(client: RtmpStreamClient, dual: Boolean) = client.apply {
        // Keep normal server trust and hostname validation on every handshake/reconnect.
        setSocketType(SocketType.JAVA)
        setTlsHostVerification(true)
        setLogs(false)
        setReTries(LiveLimits.RECONNECT_TRIES)
        resizeCache(if (dual) minOf(profile.cacheSize, (240 / ingestUrls.size).coerceAtLeast(24),120) else profile.cacheSize)
        if (dual) shouldFailOnRead(true)
    }

    private fun startTransport(s: StreamBase) {
        val routed = s as? StudioDualRtmpStream
        val pendingAudio = routed?.destinationAudio
        if (pendingAudio!=null) {
            if (runCatching { pendingAudio.start() }.isSuccess) currentDestinationAudio=pendingAudio
            else {
                routed.clearDestinationAudio()
                destinationFallback="Falha ao abrir a segunda faixa. Faixa única sem a música do Studio."
            }
        }
        try {
            s.startStream(if (s is StudioDualRtmpStream) "" else ingestUrls.values.single())
            currentDestinationAudio?.pcmAllowed=true
        } catch(e:Exception) {
            currentDestinationAudio=null
            pendingAudio?.close()
            throw e
        }
    }

    /**
     * Prepara um stream começando em [start] e descendo a escada se o encoder recusar:
     * hardware em cada degrau → 480p em qualquer encoder. Ex.: A01 → 720p leve → 480p → 480p software.
     */
    @MainThread
    private fun prepareStream(c: LiveConfig, start: LiveProfile): StreamBase? {
        val from = DeviceProfile.LADDER.indexOf(start).coerceAtLeast(0)
        val fixedRecordingResolution = c.localRecording && c.quality != "auto"
        val attempts = buildList {
            DeviceProfile.LADDER.drop(from)
                .filter { !fixedRecordingResolution || (it.width == start.width && it.height == start.height) }
                .forEach { add(it to CodecUtil.CodecType.HARDWARE) }
            // Explicit recording keeps its dimensions. Software fallback is 720p/480p only;
            // 1080p still needs a compatible hardware encoder. Live behavior is unchanged.
            if (!c.competitive) {
                val fallback = if (!fixedRecordingResolution) DeviceProfile.P480 else when (start.height) {
                    720 -> DeviceProfile.P720_LITE
                    480 -> DeviceProfile.P480
                    else -> null
                }
                fallback?.let { add(it to CodecUtil.CodecType.FIRST_COMPATIBLE_FOUND) }
            }
        }
        for ((p, codec) in attempts) {
            val s = runCatching {
                val video = buildVideo(source, c.cameraFacing)
                val twitchTargets = ingestUrls.filterValues(::isDirectTwitchVodIngest).keys
                val allowSeparate = streamAudioMode == "split" && !c.localRecording &&
                    twitchTargets.isNotEmpty() && p.sampleRate == 48_000 &&
                    AudioInputManager.get(app).selected(LiveConfig.isWiredMixer(audioMode))?.priority == 0
                if (streamAudioMode=="split" && !c.localRecording && !allowSeparate) {
                    destinationFallback = if (twitchTargets.isEmpty())
                        "Este destino recebe uma faixa única sem a música do Studio."
                    else "A faixa VOD precisa de entrada USB confirmada e áudio de 48 kHz. Enviando sem a música do Studio."
                }
                val audio = buildAudio(audioMode, cleanGameOnly) { currentDestinationAudio }
                if (ingestUrls.size > 1 || allowSeparate) {
                    val generation = gen
                    StudioDualRtmpStream(app, video, audio, ingestUrls) { dualChecker(it, generation) }.also { output ->
                        if (allowSeparate) {
                            val auxiliary = ParallelTwitchAudio(app, DestinationAudioSettings.music,
                                if (p.stereo) 2 else 1, output::canIncludeTwitchMusic, output::sendTwitchLiveAac) {
                                main.post {
                                    if (gen==generation && stream===output) {
                                        twitchTargets.forEach { name ->
                                            outputs[name]?.takeIf { stream===output && it.state!=OutputState.FAILED }?.let {
                                                failDualOutput(output,name,it,"parou de codificar a faixa principal.")
                                            }
                                        }
                                    }
                                }
                            }
                            if (auxiliary.prepare(p.audioBitrate,p.stereo)) {
                                output.configureDestinationAudio(auxiliary,p.stereo)
                            } else {
                                auxiliary.close()
                                destinationFallback = "O encoder AAC extra não abriu. Faixa única sem música."
                            }
                        }
                    }
                } else RtmpStream(app, this, video, audio)
            }.getOrNull() ?: continue
            s.forceCodecType(codec, CodecUtil.CodecType.FIRST_COMPATIBLE_FOUND)
            val ok = runCatching {
                s.prepareVideo(p.width, p.height, p.videoBitrate, p.fps, p.iFrameInterval, 0) &&
                    s.prepareAudio(p.sampleRate, p.stereo, p.audioBitrate)
            }.getOrDefault(false)
            if (ok) {
                if (!c.localRecording && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    val tap = LiveRecordingTap(app) { main.post { if (stream === s) emitState() } }
                    s.setRecordController(tap)
                    liveRecordingTap = tap
                }
                if (p != start) warn("quality_downgraded", "O encoder não aceitou ${start.label}. Usando ${p.label}.")
                profile = p
                return s
            }
            (s as? StudioDualRtmpStream)?.destinationAudio?.close()
            runCatching { s.release() }
        }
        return null
    }

    private fun buildVideo(src: String, facing: String): VideoSource {
        val mp = projection
        return if (src == LiveConfig.SOURCE_SCREEN && mp != null) ScreenSource(app, mp)
        else Camera2Source(app).also { if (facing == "front") it.switchCamera() }
    }

    private fun buildAudio(mode: String, gameOnly:Boolean = cleanGameOnly,
        buses:(() -> ParallelTwitchAudio?)? = null): AudioSource {
        val input = buildAudioInput(mode,gameOnly,buses)
        return if (cfg?.localRecording == true) input else MeteredAudioSource(input) { level ->
            var old = audioPeak.get()
            while (level > old && !audioPeak.compareAndSet(old, level)) old = audioPeak.get()
        }
    }

    private fun buildAudioInput(mode: String, gameOnly:Boolean, buses:(() -> ParallelTwitchAudio?)?): AudioSource {
        val mp = projection
        if (mode == LiveConfig.AUDIO_INTERNAL && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && mp != null) {
            return InternalAudioSource(mp, null)
        }
        lateinit var input: RoutedMicrophoneAudioSource
        input = RoutedMicrophoneAudioSource(
            AudioInputManager.get(app),
            if (LiveConfig.needsPlayback(mode)) requireNotNull(mp) else null,
            LiveConfig.isWiredMixer(mode),
            if (cfg?.localRecording == true) "recording" else "live",
            gameOnly = gameOnly,
            destinationAudio = buses,
        ) { message ->
            main.post {
                val active = stream?.audioSource
                if (((active as? MeteredAudioSource)?.input ?: active) === input &&
                    state != State.IDLE && state != State.STOPPING) fail(message)
            }
        }
        input.micMuted = muted
        return input
    }

    @MainThread
    private fun mountOverlay(s: StreamBase, url: String) {
        if (cfg?.competitive == true) return
        val layer = OverlayLayer(serviceCtx, profile.width, profile.height, activityProvider, overlayFpsFor()) { code, msg ->
            if (code == "overlay_fatal") main.post { if (stream === s) fail(msg) } else warn(code, msg)
        }
        overlay = layer
        // Queue the input transform before the overlay so the first composed
        // frames cannot momentarily resize the already-painted overlay.
        if (source == LiveConfig.SOURCE_SCREEN && screenPlacementFilter == null) {
            applyScreenPlacement(s, ScreenPlacement.BLACK)
        }
        layer.load(url)
        s.getGlInterface().addFilter(layer.filter)
    }

    private fun overlayFpsFor(): Int =
        minOf(cfg?.overlayFps ?: LiveLimits.OVERLAY_FPS_DEFAULT, effective.overlayMaxFps).coerceAtLeast(LiveLimits.OVERLAY_FPS_MIN)

    // ------------------------------------------------------------------ controles durante a live

    /** Projeção nova (ou fim dela). Se o áudio usava a antiga, refaz o áudio com a nova. */
    @MainThread
    fun setProjection(mp: MediaProjection?) {
        val replaced = projection != null && mp != null && projection !== mp
        projection = mp
        projectionScreenUsed = false
        if (replaced && stream != null && LiveConfig.needsPlayback(audioMode)) setAudio(audioMode)
    }

    /** Troca câmera ⇄ tela sem reconectar. Retorna false se faltar a permissão de captura. */
    @MainThread
    fun setSource(src: String, newOverlayUrl: String?): Boolean {
        if (cfg?.competitive == true || isLocalRecording) return false
        val s = stream ?: return false
        if (src == LiveConfig.SOURCE_SCREEN && !canUseScreen) return false
        return try {
            ++screenPlacementEpoch
            if (src != LiveConfig.SOURCE_SCREEN) {
                suspendScreenFacecam("A facecam local foi encerrada ao sair da captura de tela.")
            }
            if (overlay != null) applyScreenPlacement(s, ScreenPlacement.BLACK)
            else applyScreenPlacement(s, ScreenPlacement.FULLSCREEN)
            s.changeVideoSource(buildVideo(src, cfg?.cameraFacing ?: "back"))
            source = src
            if (src == LiveConfig.SOURCE_SCREEN) projectionScreenUsed = true
            if (newOverlayUrl != null) {
                overlayUrl = newOverlayUrl
                overlay?.load(newOverlayUrl)
            }
            if (overlay != null) {
                applyScreenPlacement(s,if(src==LiveConfig.SOURCE_SCREEN)sourceFilterSnapshot?.placement?:ScreenPlacement.BLACK else ScreenPlacement.FULLSCREEN)
                startScreenPlacementPoll()
            }
            s.requestKeyframe()
            emitState()
            true
        } catch (e: Exception) {
            // A failed source switch must not leave the wrong geometry on the old input.
            if (source != LiveConfig.SOURCE_SCREEN) applyScreenPlacement(s, ScreenPlacement.FULLSCREEN)
            else startScreenPlacementPoll()
            warn("source_failed", "Não deu para trocar a fonte.")
            false
        }
    }

    @MainThread
    fun setAudio(mode: String): Boolean {
        val s = stream ?: return false
        if (currentDestinationAudio != null || (cleanGameOnly && mode==LiveConfig.AUDIO_INTERNAL)) return false
        if (LiveConfig.needsPlayback(mode) && (projection == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.Q)) return false
        return try {
            s.changeAudioSource(buildAudio(mode))
            audioMode = mode
            applyMute()
            emitState()
            true
        } catch (e: Exception) {
            warn("audio_failed", "Não deu para trocar o áudio.")
            false
        }
    }

    @MainThread
    fun setMuted(value: Boolean) { muted = value; applyMute(); emitState() }

    @MainThread
    fun cutDestinationMusic(): Boolean {
        currentDestinationAudio?.cut() ?: return false
        emitState()
        return true
    }

    private fun destinationStatus(): JSONObject = JSONObject()
        .put("enabled", if(state==State.IDLE) DestinationAudioSettings.mode=="split" else streamAudioMode=="split")
        .put("isolatedAnalog",DestinationAudioSettings.isolatedAnalog)
        .put("mode",if(state==State.IDLE) DestinationAudioSettings.mode else streamAudioMode)
        .put("musicSelected",DestinationAudioSettings.music!=null)
        .put("canConfigure",state==State.IDLE)
        .put("callViaV8",currentDestinationAudio?.voiceViaUsb==true)
        .put("musicState",if(currentDestinationAudio?.musicOnWire==true) "active" else "cut")
        .apply { destinationFallback?.let { put("fallbackReason",it) } }

    private fun applyMute() {
        val input = stream?.audioSource ?: return
        val a = (input as? MeteredAudioSource)?.input ?: input
        when {
            a is RoutedMicrophoneAudioSource -> a.micMuted = muted
            Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && a is InternalAudioSource -> Unit // mic mute never changes game-only audio
        }
    }

    @MainThread
    fun switchCamera() { (stream?.videoSource as? Camera2Source)?.switchCamera() }

    @MainThread
    fun setOverlayVisible(visible: Boolean) {
        facecamPresentationAllowed = visible
        if (!visible) screenFacecam?.setVisible(false)
        val s = stream ?: return
        val layer = overlay
        if (layer == null) {
            // Overlay foi desligado por falta de memória: recria só se pedirem.
            val url = overlayUrl ?: return
            if (visible) { overlaySuspended = false; mountOverlay(s, url); startScreenPlacementPoll(); emitState() }
            return
        }
        runCatching { s.getGlInterface().removeFilter(layer.filter) }
        if (visible) s.getGlInterface().addFilter(layer.filter)
    }

    /**
     * Troca de qualidade pedida pela UI (inclusive "voltar para 720p" depois de uma queda).
     * Retorna false se não for possível agora.
     */
    @MainThread
    fun setQuality(requested: String): Boolean {
        if (cfg?.competitive == true) return false
        if (state != State.LIVE) return false
        val target = DeviceProfile.choose(app, requested)
        if (target == effective) return true
        val ok = changeProfile(target, "user")
        if (ok) { downgradedFrom = null; restoreOffered = false }
        return ok
    }

    /** A Activity do Studio foi destruída (o serviço segue). */
    @MainThread
    fun onActivityGone() { overlay?.onActivityGone() }

    @MainThread
    fun onActivityAvailable() { overlay?.onActivityAvailable() }

    // ------------------------------------------------------------------ queda e volta de qualidade

    /** Desce um degrau. Retorna false se já estiver no mais leve ou se estourou o limite de trocas. */
    @MainThread
    private fun downgrade(reason: String): Boolean {
        val next = DeviceProfile.lower(effective) ?: return false
        val from = downgradedFrom ?: profile
        val ok = changeProfile(next, reason)
        if (ok) {
            downgradedFrom = from
            restoreOffered = false
            if (stream is StudioDualRtmpStream && inPlaceProfile != null) return true
            warn("quality_auto_down", when (reason) {
                "memory" -> "Memória acabando: a live desceu para ${next.label} para não cair."
                "encoder" -> "O encoder falhou: a live desceu para ${next.label}."
                else -> "A live desceu para ${next.label}."
            })
        }
        return ok
    }

    @MainThread
    private fun changeProfile(target: LiveProfile, reason: String): Boolean {
        val c = cfg ?: return false
        if (stream == null || ingestUrls.isEmpty()) return false
        // Never restart both publishers for thermal/network quality changes in the pilot.
        if (stream is StudioDualRtmpStream) {
            applyInPlace(if (target.videoBitrate <= DeviceProfile.P720_LITE.videoBitrate) target else DeviceProfile.P720_LITE)
            return true
        }
        // Android 14+, modo Tela: não dá para criar outra tela virtual com a mesma permissão.
        if (source == LiveConfig.SOURCE_SCREEN && Build.VERSION.SDK_INT >= 34) {
            applyInPlace(target)
            return true
        }
        if (softRestarts >= LiveLimits.SOFT_RESTARTS_MAX) {
            warn("quality_locked", "A qualidade já mudou muitas vezes nesta live. Fica como está.")
            return false
        }
        softRestarts++
        return softRestart(c, target, reason)
    }

    /** Mesma resolução, limites do perfil menor (ou de volta ao normal se [target] == profile). */
    @MainThread
    private fun applyInPlace(target: LiveProfile) {
        val s = stream ?: return
        inPlaceProfile = if (target == profile) null else target
        val p = effective
        bitrateAdapter?.setMaxBitrate((p.videoBitrate * thermalCap).toInt())
        s.setVideoBitrateOnFly(minOf(p.videoBitrate, maxOf(lastBitrate.toInt(), p.minBitrate)))
        overlay?.setBaseFps(overlayFpsFor())
        if (inPlaceProfile != null) {
            val mode = if (s is StudioDualRtmpStream) "No multistream" else "No modo Tela do Android 14+"
            warn("quality_in_place", "$mode, a resolução não muda no meio da live; reduzi taxa e overlay.")
        }
        emitState()
    }

    @MainThread
    private fun softRestart(c: LiveConfig, target: LiveProfile, reason: String): Boolean {
        if (ingestUrls.isEmpty()) return false
        val old = stream ?: return false
        finishLiveRecording()
        liveRecordingTap = null
        if (screenFacecam != null) { stopScreenFacecam(); facecamStatus = "armed" }
        val myGen = ++gen // callbacks do stream antigo deixam de valer
        setState(State.ADJUSTING, "Ajustando a qualidade para ${target.label}…")
        stopTicker()
        ++screenPlacementEpoch
        screenPlacementFilter = null
        overlay?.let { runCatching { old.getGlInterface().removeFilter(it.filter) } }
        old.setEncoderErrorCallback(null)
        runCatching { if (old.isStreaming) old.stopStream() }
        runCatching { old.release() } // câmera, microfone e encoder do perfil antigo
        stream = null
        inPlaceProfile = null
        bitrateAdapter = null

        val s = prepareStream(c, target) ?: run { fail("Não foi possível trocar a qualidade ($reason)."); return false }
        if (gen != myGen) { runCatching { s.release() }; return false }
        stream = s
        configureStream(s)
        if (overlay != null) applyScreenPlacement(s, if(source==LiveConfig.SOURCE_SCREEN)screenPlacement else ScreenPlacement.FULLSCREEN)
        overlay?.let { layer ->
            layer.setBaseFps(overlayFpsFor())
            s.getGlInterface().addFilter(layer.rebindFilter())
        }
        try {
            startTransport(s)
            runCatching { mountScreenFacecam() }.onFailure { suspendScreenFacecam("Câmera indisponível; a live continua.") }
        } catch (e: Exception) {
            fail("Falha ao reabrir a live em ${profile.label}.")
            return false
        }
        applyMute()
        resetMonitor()
        startTicker()
        startScreenPlacementPoll()
        emitState()
        return true
    }

    // ------------------------------------------------------------------ fim

    @MainThread
    fun stop(reason: String = "user") {
        if (state == State.IDLE || state == State.STOPPING) return
        if (isLocalRecording) {
            stopRecording(null)
            return
        }
        val stoppingGeneration = ++gen
        setState(State.STOPPING, null)
        val id = sessionId
        val client = api
        teardown()
        if (id != null && client != null) submitIo {
            val acknowledged = runCatching { client.stop(id, reason) }.getOrDefault(false)
            if (!acknowledged) main.post {
                if (!released && gen == stoppingGeneration && state == State.IDLE) {
                    warn("stop_not_confirmed", "A live foi encerrada neste aparelho, mas o servidor não confirmou. Confira no destino antes de iniciar outra.")
                }
            }
        }
        setState(State.IDLE, null)
    }

    @MainThread
    private fun stopRecording(problem: String?) {
        if (state == State.STOPPING || state == State.IDLE) return
        ++gen
        setState(State.STOPPING, "Salvando a gravação…")
        val file = localFile
        val remote = recordingRemote
        recordingRemote = null
        remote?.closed = true
        localFile = null
        // stopRecord waits for the MP4 muxer to finalize; never publish before this returns.
        stream?.let { runCatching { it.stopRecord() } }
        teardown()
        submitIo {
            val saved = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) file?.finish() == true else false
            main.post {
                if (!released) {
                    val message = if (saved) "Gravação salva em Vídeos › Bob Lost Studio."
                        else "Não foi possível salvar um vídeo válido."
                    setState(State.IDLE, listOfNotNull(problem, message).joinToString(" "))
                }
            }
            remote?.token?.let { token ->
                runCatching { remote.api.finishRecording(remote.id, token, saved) }
            }
        }
    }

    /**
     * Liberação determinística, sempre na mesma ordem, idempotente:
     * monitor → heartbeat → calor → callbacks do encoder → overlay sai da GPU → stream
     * (para envio, câmera, microfone, encoder) → WebView → referências.
     * A projeção é do serviço (ele chama setProjection(null) e para a projeção).
     */
    @MainThread
    private fun teardown() {
        finishLiveRecording()
        liveRecordingTap = null
        stopTicker()
        heartbeat?.cancel(true); heartbeat = null
        remotePreviewSupported = false; remotePreviewFrame.set(null)
        unregisterThermal()
        val oldAudio=currentDestinationAudio
        currentDestinationAudio=null
        oldAudio?.close()
        stopScreenFacecam()
        facecamArmed = false
        facecamSceneCamera = false
        facecamCaptureEnabled = true
        facecamPresentationAllowed = true
        lastFacecamPresentation = 0L
        facecamForeground = false
        facecamStatus = "off"
        stream?.let { s ->
            s.setEncoderErrorCallback(null)
            overlay?.let { runCatching { s.getGlInterface().removeFilter(it.filter) } }
            runCatching { if (s.isStreaming) s.stopStream() }
            runCatching { s.getGlInterface().clearFilters() }
            runCatching { s.release() }
        }
        stream = null
        ++screenPlacementEpoch
        screenPlacementFilter = null
        sourceFilterSnapshot = null
        screenPlacement = ScreenPlacement.FULLSCREEN
        AudioInputManager.get(app).clearInternalSelection()
        overlay?.release(); overlay = null
        overlayUrl = null
        overlaySuspended = false
        bitrateAdapter = null
        ingestUrls = emptyMap()
        outputs.clear()
        sessionId = null
        watchUrl = null
        downgradedFrom = null
        inPlaceProfile = null
        lastBitrate = 0
        startedAtWall = 0L
        resetMonitor()
        lastWarnAt.clear()
    }

    private fun fail(message: String) {
        if (isLocalRecording && state != State.IDLE) { stopRecording(message); return }
        gen++
        val id = sessionId
        val client = api
        teardown()
        if (id != null && client != null) submitIo { runCatching { client.stop(id, "error") } }
        state = State.IDLE
        listener.onEvent("liveState", JSONObject().put("state", "error").put("message", message))
        listener.onEvent("liveState", status())
    }

    /** Chamado pelo serviço no onDestroy. Depois disso o motor não aceita mais nada. */
    @MainThread
    fun release() {
        if (released) return
        stop("released")
        released = true
        main.removeCallbacks(ticker)
        io.shutdown() // deixa sair o aviso de fim já enfileirado; não aceita mais tarefas
        api = null
        cfg = null
    }

    private fun submitIo(task: () -> Unit) {
        if (io.isShutdown) return
        try { io.execute(task) } catch (_: RejectedExecutionException) { }
    }

    // ------------------------------------------------------------------ monitor (fila, encoder, volta)

    private fun startTicker() { main.removeCallbacks(ticker); main.postDelayed(ticker, LiveLimits.TICK_MS) }
    private fun stopTicker() = main.removeCallbacks(ticker)

    private fun resetMonitor() {
        lastSentVideo = 0; stallTicks = 0; queueHighTicks = 0
        audioPeak.set(-1)
        encoderResets.clear(); pressureEvents.clear(); lastPressureAt = 0; restoreOffered = false
    }

    @MainThread
    private fun tick() {
        val s = stream ?: return
        if (isLocalRecording) {
            if (freeRecordingBytes() < 64L * 1024 * 1024) {
                stopRecording("Pouco armazenamento. Gravação encerrada para salvar o vídeo.")
            } else {
                pollMemory()
            }
            return
        }
        if (liveRecordingStatus() in setOf("starting", "recording") && freeRecordingBytes() < 64L * 1024 * 1024) {
            finishLiveRecording()
            warn("live_recording_low_space", "Pouco espaço. Salvando a gravação; a live continua.")
        }
        if (s is StudioDualRtmpStream) { tickDual(s); return }
        val client = (s as RtmpStream).getStreamClient()

        if (state == State.LIVE) {
            // Encoder parado com a conexão aberta.
            val sent = client.getSentVideoFrames()
            stallTicks = if (sent == lastSentVideo) stallTicks + 1 else 0
            lastSentVideo = sent
            if (stallTicks >= LiveLimits.STALL_TICKS) {
                stallTicks = 0
                onEncoderError(CodecUtil.CodecTypeError.VIDEO_CODEC)
                return
            }

            // Fila de envio: a rede não dá conta nem com o bitrate no piso.
            val cap = client.getCacheSize()
            val used = if (cap > 0) client.getItemsInCache().toFloat() / cap else 0f
            queueHighTicks = if (used >= LiveLimits.QUEUE_HIGH) queueHighTicks + 1 else 0
            if (queueHighTicks >= LiveLimits.QUEUE_HIGH_TICKS) {
                queueHighTicks = 0
                if (lastBitrate <= effective.minBitrate * 1.2) {
                    client.clearCache()
                    s.requestKeyframe()
                    warn("network_backpressure", "Internet lenta: descartei quadros atrasados para a live não ficar para trás.")
                }
            }

            maybeOfferRestore(used)
            pollMemory()
        }

        listener.onEvent("liveStats", JSONObject()
            .put("bitrate", lastBitrate)
            .put("droppedVideo", client.getDroppedVideoFrames())
            .put("queue", client.getItemsInCache())
            .put("queueMax", client.getCacheSize())
            .put("thermal", thermalStatus)
            .put("quality", displayedQuality()))
    }

    private fun maybeOfferRestore(queueUsed: Float) {
        val target = downgradedFrom ?: return
        if (restoreOffered) return
        val now = SystemClock.elapsedRealtime()
        if (now - lastPressureAt < LiveLimits.RESTORE_STABLE_MS) return
        if (thermalStatus >= PowerManager.THERMAL_STATUS_MODERATE || queueUsed > 0.3f) return
        if (DeviceProfile.systemLowMemory(app) || DeviceProfile.availRamMb(app) < DeviceProfile.restoreFreeMb(target)) return
        restoreOffered = true
        listener.onEvent("liveQualityRestorable", JSONObject().put("quality", target.key).put("label", target.label))
        if (cfg?.autoRestore == true) {
            val back = if (source == LiveConfig.SOURCE_SCREEN && Build.VERSION.SDK_INT >= 34) { applyInPlace(target); true }
            else changeProfile(target, "restore")
            if (back) { downgradedFrom = null; warn("quality_restored", "A memória folgou: a live voltou para ${target.label}.") }
        }
    }

    @MainThread
    private fun onEncoderError(type: CodecUtil.CodecTypeError) {
        if (state != State.LIVE && state != State.RECONNECTING) return
        val s = stream ?: return
        finishLiveRecording()
        val now = SystemClock.elapsedRealtime()
        while (encoderResets.isNotEmpty() && now - encoderResets.first() > LiveLimits.ENCODER_WINDOW_MS) encoderResets.removeFirst()
        if (encoderResets.size < LiveLimits.ENCODER_RESETS_MAX) {
            encoderResets.addLast(now)
            val ok = runCatching {
                if (type == CodecUtil.CodecTypeError.AUDIO_CODEC) s.resetAudioEncoder() else s.resetVideoEncoder()
            }.getOrDefault(false)
            if (ok) { s.requestKeyframe(); warn("encoder_reset", "O encoder engasgou e foi reiniciado."); return }
        }
        if (!downgrade("encoder")) fail("O encoder deste aparelho parou de funcionar.")
    }

    // ------------------------------------------------------------------ heartbeat / estado

    @MainThread
    fun stopReceivedFacecam() {
        val remote = recordingRemote
        if (remote?.facecamA01 != true) return
        remote.facecamOff = true
        remote.reply.set(null)
        overlay?.updateRecordingFacecam(null)
        emitState()
    }

    private fun startRecordingRemote(base: String, generation: Int, deck: Boolean, facecamA01: Boolean) {
        val remote = RecordingRemote(LiveApi(base), deck, facecamA01)
        recordingRemote = remote
        heartbeat = io.scheduleWithFixedDelay({
            if (remote.closed) return@scheduleWithFixedDelay
            runCatching {
                val token = remote.token ?: remote.api.registerRecording(remote.id, remote.deck, remote.facecamA01 && !remote.facecamOff)
                    .also { remote.token = it }
                if (remote.closed) return@runCatching
                val response = remote.api.recordingHeartbeat(remote.id, token, remote.frame.getAndSet(null), facecamOff = remote.facecamOff)
                if (remote.facecamA01 && !remote.facecamOff) {
                    remote.lastFacecamOkAt = SystemClock.elapsedRealtime()
                    val signal = response.optJSONObject("facecam")
                    val answer = remote.reply.getAndSet(null)
                    val key = if (signal?.has("offer") == true && signal.has("publisherId"))
                        signal.optString("epoch") + ":" + signal.optString("publisherId") else null
                    val replyKey = answer?.let { it.optString("epoch") + ":" + it.optString("publisherId") }
                    if (answer != null && key != null && replyKey == key && key != remote.answered && !remote.facecamOff) {
                        if (runCatching { remote.api.answerRecordingFacecam(remote.id, token, answer) }.getOrDefault(false)) remote.answered = key
                    }
                    if (key != remote.answered || key == null) {
                        if (key == null) remote.answered = null
                        main.post {
                            if (!remote.closed && !remote.facecamOff && gen == generation && state == State.RECORDING) {
                                overlay?.updateRecordingFacecam(signal) { reply ->
                                    if (!remote.closed && !remote.facecamOff) remote.reply.set(reply)
                                }
                            }
                        }
                    }
                }
                if (response.optBoolean("stop")) {
                    main.post {
                        if (!remote.closed && gen == generation && state == State.RECORDING) stop("remote_controller")
                    }
                } else if (response.optBoolean("wantFrame")) {
                    main.post {
                        val now = SystemClock.elapsedRealtime()
                        if (remote.closed || gen != generation || state != State.RECORDING ||
                            now - remote.lastPhoto < 4_000 || thermalStatus >= PowerManager.THERMAL_STATUS_MODERATE ||
                            lastPressureAt > 0 && now - lastPressureAt < 30_000 ||
                            DeviceProfile.availRamMb(app) < LiveLimits.MIN_FREE_MB_START) return@post
                        remote.lastPhoto = now
                        // One occasional sample of the same composited output; no second encoder.
                        stream?.getGlInterface()?.takePhoto { photo ->
                            if (remote.closed || io.isShutdown) photo.recycle()
                            else try {
                                io.execute {
                                    try {
                                        if (!remote.closed) remote.frame.set(encodeRecordingPreview(photo))
                                    } finally { photo.recycle() }
                                }
                            } catch (_: RejectedExecutionException) { photo.recycle() }
                        }
                    }
                }
            }.onFailure {
                if (remote.facecamA01 && !remote.facecamOff &&
                    SystemClock.elapsedRealtime() - remote.lastFacecamOkAt >= 8_000L) {
                    remote.answered = null
                    main.post {
                        if (!remote.closed && gen == generation && !remote.facecamOff) {
                            overlay?.updateRecordingFacecam(null)
                            warn("recording_facecam_offline", "Conexão da facecam indisponível; a gravação continua.")
                        }
                    }
                }
            }
        }, 0, LiveLimits.HEARTBEAT_S, TimeUnit.SECONDS)
    }

    @SuppressLint("UseKtx") // Framework API avoids introducing a dependency for a single bitmap resize.
    private fun encodeRecordingPreview(photo: Bitmap): String? {
        val scale = minOf(1.0, 240.0 / maxOf(photo.width, photo.height))
        val small = Bitmap.createScaledBitmap(photo, (photo.width * scale).toInt().coerceAtLeast(1),
            (photo.height * scale).toInt().coerceAtLeast(1), true)
        return try {
            val bytes = java.io.ByteArrayOutputStream(9_000)
            for (quality in listOf(55, 35, 20)) {
                bytes.reset()
                small.compress(Bitmap.CompressFormat.JPEG, quality, bytes)
                if (bytes.size() <= 9_000) return android.util.Base64.encodeToString(bytes.toByteArray(), android.util.Base64.NO_WRAP)
            }
            null
        } finally { if (small !== photo) small.recycle() }
    }

    @Volatile private var remotePreviewSupported = false
    private val remotePreviewFrame = java.util.concurrent.atomic.AtomicReference<String?>()
    private var livePreviewBusy = false
    private var lastLivePreviewAt = -4_000L

    /** A single sampled frame of the encoder composition. No disk/storage; only an authorized remote subscriber may receive it. */
    @MainThread
    internal fun sampleLivePreview(callback: (String, String?) -> Unit) {
        val s = stream
        if (state !in listOf(State.LIVE,State.RECORDING) || s == null || released) {
            callback("idle", null)
            return
        }
        val now = SystemClock.elapsedRealtime()
        if (thermalStatus >= PowerManager.THERMAL_STATUS_MODERATE ||
            (lastPressureAt > 0 && now - lastPressureAt < 30_000) ||
            DeviceProfile.systemLowMemory(app) ||
            DeviceProfile.availRamMb(app) < LiveLimits.MIN_FREE_MB_START) {
            callback("pressure", null)
            return
        }
        if (livePreviewBusy || now - lastLivePreviewAt < 3_000) {
            callback("waiting", null)
            return
        }
        lastLivePreviewAt = now
        livePreviewBusy = true
        val generation = gen
        var finished = false
        lateinit var timeout: Runnable
        fun finish(result: String, jpeg: String?) {
            if (finished) return
            finished = true
            main.removeCallbacks(timeout)
            livePreviewBusy = false
            val current = gen == generation && state in listOf(State.LIVE,State.RECORDING) && stream === s && !released
            callback(if (current) result else "idle", if (current) jpeg else null)
        }
        timeout = Runnable { finish("waiting", null) }
        main.postDelayed(timeout, 2_500)
        try {
            s.getGlInterface().takePhoto { photo ->
                // Do not JPEG-encode on the GL thread or hold the full-sized bitmap.
                try {
                    io.execute {
                        val jpeg = try { runCatching { encodeRecordingPreview(photo) }.getOrNull() }
                            finally { photo.recycle() }
                        main.post { finish(if (jpeg != null) "ready" else "waiting", jpeg) }
                    }
                } catch (_: RejectedExecutionException) {
                    photo.recycle()
                    main.post { finish("idle", null) }
                }
            }
        } catch (_: RuntimeException) {
            finish("waiting", null)
        }
    }

    private fun startHeartbeat() {
        if (heartbeat != null || io.isShutdown) return
        heartbeat = runCatching {
            io.scheduleWithFixedDelay({
                val id = sessionId ?: return@scheduleWithFixedDelay
                val sentAt = SystemClock.elapsedRealtime()
                runCatching {
                    val response = api?.heartbeat(id, state.js, lastBitrate, thermalStatus, source, muted, acknowledgedCommand, audioPeak.getAndSet(-1).takeIf { it >= 0 },
                        currentDestinationAudio?.let { if (it.musicOnWire) "active" else "cut" },
                        currentDestinationAudio?.voiceViaUsb == true, liveRecordingStatus(), recordRejected,
                        remotePreviewSupported,remotePreviewFrame.getAndSet(null))
                    if (remotePreviewSupported && response?.optBoolean("wantPreviewFrame") == true) {
                        main.post {
                            if (sessionId == id && state == State.LIVE && remotePreviewSupported) {
                                sampleLivePreview { status,jpeg ->
                                    if (sessionId == id && state == State.LIVE && remotePreviewSupported && status == "ready")
                                        remotePreviewFrame.set(jpeg)
                                }
                            }
                        }
                    }
                    val command = response?.optJSONObject("command") ?: return@runCatching
                    val commandId = command.optString("id")
                    val ttl = command.optLong("ttlMs", 0).coerceIn(0, 15_000)
                    main.post {
                        if (sessionId != id || state == State.IDLE || state == State.STOPPING ||
                            SystemClock.elapsedRealtime() - sentAt >= ttl || commandId.isBlank() ||
                            acknowledgedCommand == commandId || recordRejected == commandId) return@post
                        when (command.optString("kind")) {
                            "stop" -> stop("remote_controller")
                            "music-cut" -> if(cutDestinationMusic()) acknowledgedCommand=commandId
                            "record-start", "record-stop" -> {
                                val success = if (command.optString("kind") == "record-start")
                                    startLiveRecording() else finishLiveRecording()
                                if (success) acknowledgedCommand = commandId
                                else recordRejected = commandId
                            }
                            "mute" -> {
                                setMuted(command.optBoolean("muted"))
                                acknowledgedCommand = commandId
                            }
                        }
                    }
                }
            }, 0, LiveLimits.HEARTBEAT_S, TimeUnit.SECONDS)
        }.getOrNull()
    }

    private fun setState(s: State, message: String?) {
        state = s
        listener.onEvent("liveState", status().apply { message?.let { put("message", it) } })
    }

    private fun emitState() = listener.onEvent("liveState", status())

    private fun displayedQuality() =
        if (stream is StudioDualRtmpStream && inPlaceProfile != null) profile.label + " · bitrate reduzido"
        else effective.label

    fun status(): JSONObject = JSONObject()
        .put("state", state.js)
        .put("recording", isLocalRecording)
        .put("liveRecordingState", liveRecordingStatus())
        .put("source", source)
        .put("audio", audioMode)
        .put("muted", muted)
        .put("destinationAudio",destinationStatus())
        .put("quality", displayedQuality())
        .put("qualityKey", effective.key)
        .put("downgradedFrom", downgradedFrom?.key ?: JSONObject.NULL)
        .put("tier", tier.js)
        .put("competitive", cfg?.competitive == true)
        .put("facecamState", facecamStatus)
        .put("facecamSceneCamera", facecamSceneCamera)
        .put("facecamFacing", facecamFacing)
        .put("recordingFacecamA01", recordingRemote?.let { it.facecamA01 && !it.facecamOff } == true)
        .put("overlaySuspended", overlaySuspended)
        .put("overlayEnabled", cfg?.overlayUrl != null)
        .put("hasProjection", projection != null)
        .put("outputs", if (outputs.isEmpty()) JSONObject.NULL else JSONObject().apply {
            outputs.forEach { (name, output) -> put(name, output.state.js) }
        })
        .put("watchUrl", watchUrl.takeIf { outputs.isEmpty() || outputs["youtube"]?.state == OutputState.LIVE ||
            (outputs.size==1 && outputs["twitch"]?.state==OutputState.LIVE) } ?: JSONObject.NULL)
        .put("startedAt", if (startedAtWall > 0) startedAtWall else JSONObject.NULL)

    /** Avisos repetidos dentro de 10 s são descartados (a ponte JS não enche de eventos). */
    private fun warn(code: String, message: String) {
        val now = SystemClock.elapsedRealtime()
        val last = lastWarnAt[code]
        if (last != null && now - last < LiveLimits.WARN_DEDUP_MS) return
        lastWarnAt[code] = now
        listener.onEvent("liveWarning", JSONObject().put("code", code).put("message", message))
    }

    // ------------------------------------------------------------------ calor e memória

    private fun registerThermal() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q || thermalListener != null) return
        val pm = app.getSystemService(PowerManager::class.java)
        val myGen = gen
        val l = PowerManager.OnThermalStatusChangedListener { status -> main.post { if (gen == myGen || stream != null) applyThermal(status) } }
        pm.addThermalStatusListener(ContextCompat.getMainExecutor(app), l)
        thermalListener = l
        applyThermal(pm.currentThermalStatus)
    }

    private fun unregisterThermal() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return
        val l = thermalListener ?: return
        runCatching { app.getSystemService(PowerManager::class.java).removeThermalStatusListener(l) }
        thermalListener = null
    }

    /**
     * Calor não troca a resolução (isso corta a live). Reduz teto de bitrate, fps e overlay.
     */
    private fun applyThermal(status: Int) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return
        thermalStatus = status
        val s = stream ?: return
        val p = effective
        data class Step(val cap: Float, val fps: Int, val overlayFps: Int?)
        val weak = DeviceProfile.isWeak(tier)
        val step = when {
            status >= PowerManager.THERMAL_STATUS_CRITICAL -> Step(0.45f, 20, 5)
            status >= PowerManager.THERMAL_STATUS_SEVERE -> Step(0.6f, 24, 5)
            status >= PowerManager.THERMAL_STATUS_MODERATE -> Step(if (weak) 0.7f else 0.8f, p.fps, if (weak) 5 else 10)
            else -> Step(1f, p.fps, null)
        }
        thermalCap = step.cap
        s.getGlInterface().forceFpsLimit(step.fps)
        overlay?.throttle(step.overlayFps)
        val maxVideo = maxOf((p.videoBitrate * step.cap).toInt(), p.minBitrate)
        bitrateAdapter?.setMaxBitrate(maxVideo)
        if (isLocalRecording || lastBitrate > maxVideo) s.setVideoBitrateOnFly(maxVideo)
        listener.onEvent("liveThermal", JSONObject().put("status", status).put("fps", step.fps).put("maxBitrate", maxVideo))
        if (status >= PowerManager.THERMAL_STATUS_SEVERE) {
            suspendScreenFacecam("Celular quente. A gravação ou live continua sem a facecam local.")
            warn("thermal", "Celular muito quente: qualidade reduzida. Tire a capinha, evite carregar durante a live e baixe o brilho.")
        }
    }

    /**
     * Aviso do sistema. Os níveis RUNNING_* só chegam até o Android 13; do 14 em diante o
     * [tick] mede a memória sozinho (ver [pollMemory]). UI_HIDDEN (app minimizado) não é falta de memória.
     */
    @Suppress("DEPRECATION")
    @MainThread
    fun onTrimMemory(level: Int) {
        val critical = level == ComponentCallbacks2.TRIM_MEMORY_RUNNING_CRITICAL || level >= ComponentCallbacks2.TRIM_MEMORY_COMPLETE
        val low = level == ComponentCallbacks2.TRIM_MEMORY_RUNNING_LOW || level == ComponentCallbacks2.TRIM_MEMORY_MODERATE
        if (critical || low) onMemoryPressure(critical)
    }

    /**
     * Medição própria (todas as versões; essencial no Android 14+):
     * lowMemory do sistema → crítico; RAM livre abaixo de 1,5× o limiar do sistema → baixo.
     * Uma chamada ao ActivityManager a cada [MEMORY_POLL_TICKS] ciclos (~10 s).
     */
    private var memoryTicks = 0
    private fun pollMemory() {
        if (++memoryTicks < MEMORY_POLL_TICKS) return
        memoryTicks = 0
        val mi = android.app.ActivityManager.MemoryInfo()
        runCatching { app.getSystemService(android.app.ActivityManager::class.java).getMemoryInfo(mi) }.onFailure { return }
        when {
            mi.lowMemory -> onMemoryPressure(critical = true)
            mi.availMem < mi.threshold * 3 / 2 -> onMemoryPressure(critical = false)
        }
    }

    /**
     * Escada de memória:
     *  baixo   → overlay a 5 fps.
     *  crítico, 1ª vez em 60 s → overlay sai da live (aparelho fraco) ou vai a 5 fps (forte).
     *  crítico, 2ª vez em 60 s → desce um degrau (720p → 480p), reversível depois.
     */
    @MainThread
    private fun onMemoryPressure(critical: Boolean) {
        if (!critical) suspendScreenFacecam("Pouca memória. A gravação ou live continua sem a facecam local.")
        if (state == State.RECORDING) {
            lastPressureAt = SystemClock.elapsedRealtime()
            if (critical) stopRecording("Memória crítica. Gravação encerrada para salvar o vídeo.")
            else overlay?.throttle(5)
            return
        }
        if (state != State.LIVE && state != State.RECONNECTING) return
        val now = SystemClock.elapsedRealtime()
        lastPressureAt = now
        restoreOffered = false
        if (!critical) {
            overlay?.throttle(5)
            warn("memory_low", "Pouca memória livre: o overlay foi reduzido. Feche outros apps se puder.")
            return
        }
        // Never drop an opaque scene and expose camera/gameplay under it.
        fail("Memória crítica: transmissão encerrada para preservar a composição da cena.")
    }

    // ------------------------------------------------------------------ multistream: transporte por destino

    private fun outputName(name: String) = when (name) {
        "youtube" -> "YouTube"
        "twitch" -> "Twitch"
        "kick" -> "Kick"
        else -> "RTMP ${ingestUrls.keys.indexOf(name) + 1}"
    }

    private fun aggregateDualState() {
        when {
            outputs.values.any { it.state == OutputState.LIVE } -> {
                if (startedAtWall == 0L) startedAtWall = System.currentTimeMillis()
                setState(State.LIVE, null)
                startHeartbeat()
            }
            outputs.values.all { it.state == OutputState.FAILED } ->
                fail("Nenhuma plataforma está recebendo a transmissão.")
            outputs.values.any { it.state == OutputState.RETRYING } || startedAtWall > 0L ->
                setState(State.RECONNECTING, "Reconectando aos destinos disponíveis…")
            else -> emitState()
        }
    }

    private fun dualChecker(name: String, generation: Int) = object : ConnectChecker {
        private fun deliver(action: (StudioDualRtmpStream, Output) -> Unit) {
            main.post {
                if (gen != generation || state == State.STOPPING || state == State.IDLE) return@post
                val active = stream as? StudioDualRtmpStream ?: return@post
                val output = outputs[name] ?: return@post
                if (output.state != OutputState.FAILED) action(active, output)
            }
        }

        // The library passes a credential-bearing URL here. Never copy it or log it.
        override fun onConnectionStarted(url: String) = deliver { _, output ->
            if (output.state == OutputState.RETRYING) output.state = OutputState.CONNECTING
            output.connectSince = SystemClock.elapsedRealtime()
            emitState()
        }

        override fun onConnectionSuccess() = deliver { active, output ->
            output.state = OutputState.LIVE
            output.stallTicks = 0
            output.queueHighTicks = 0
            output.lastSent = 0
            // An asynchronous RTMP publish may complete after the initial IDR.
            active.requestKeyframe()
            aggregateDualState()
        }

        override fun onConnectionFailed(reason: String) = deliver { active, output ->
            if (output.state != OutputState.RETRYING) retryDualOutput(active, name, output, reason)
        }

        override fun onNewBitrate(bitrate: Long) = deliver { _, output ->
            if (output.state == OutputState.LIVE) output.bitrate = bitrate.coerceAtLeast(0)
        }

        override fun onDisconnect() {}
        override fun onAuthError() = deliver { active, output ->
            failDualOutput(active, name, output, "recusou a chave de transmissão.")
        }
        override fun onAuthSuccess() {}
    }

    private fun retryDualOutput(s: StudioDualRtmpStream, name: String, output: Output, reason: String) {
        val client = s.outputs.getValue(name)
        if (client.reTry(LiveLimits.RECONNECT_DELAY_MS, reason, null)) {
            output.state = OutputState.RETRYING
            output.bitrate = 0
            output.connectSince = SystemClock.elapsedRealtime()
            aggregateDualState()
            warn("multistream_retry_$name", "${outputName(name)}: tentando reconectar.")
        } else {
            failDualOutput(s, name, output, "perdeu a conexão.")
        }
    }

    private fun failDualOutput(s: StudioDualRtmpStream, name: String, output: Output, reason: String) {
        output.state = OutputState.FAILED
        output.bitrate = 0
        if (outputs.values.any { it.state != OutputState.FAILED }) s.disconnectOutput(name)
        aggregateDualState()
        if (stream === s) warn("multistream_failed_$name", "${outputName(name)} $reason")
    }

    private fun tickDual(s: StudioDualRtmpStream) {
        val now = SystemClock.elapsedRealtime()
        var queueUsed = 0f
        var items = 0
        var capacity = 0
        var dropped = 0L
        for ((name, output) in outputs.toList()) {
            if (stream !== s) return
            if ((output.state == OutputState.CONNECTING || output.state == OutputState.RETRYING) &&
                now - output.connectSince >= 25_000L) {
                // A server can accept the socket but never acknowledge publish. Keep its peer alive.
                failDualOutput(s, name, output, "não confirmou a transmissão a tempo.")
                continue
            }
            if (output.state != OutputState.LIVE) continue
            val client = s.outputs.getValue(name)
            val sent = client.getSentVideoFrames()
            val cap = client.getCacheSize()
            val used = if (cap > 0) client.getItemsInCache().toFloat() / cap else 0f
            output.stallTicks = if (sent == output.lastSent) output.stallTicks + 1 else 0
            output.lastSent = sent
            output.queueHighTicks = if (used >= LiveLimits.QUEUE_HIGH) output.queueHighTicks + 1 else 0
            if (output.stallTicks >= LiveLimits.STALL_TICKS) {
                retryDualOutput(s, name, output, "No video packets sent")
                continue
            }
            if (output.queueHighTicks >= LiveLimits.QUEUE_HIGH_TICKS && lastBitrate <= effective.minBitrate * 1.2) {
                output.queueHighTicks = 0
                client.clearCache()
                s.requestKeyframe()
                warn("network_backpressure_$name", "${outputName(name)}: descartei quadros atrasados para não aumentar o atraso.")
            }
            queueUsed = maxOf(queueUsed, used)
            items += client.getItemsInCache()
            capacity += cap
            dropped += client.getDroppedVideoFrames()
        }
        if (stream !== s) return
        val measured = outputs.values.filter { it.state == OutputState.LIVE && it.bitrate > 0 }.map { it.bitrate }
        lastBitrate = measured.minOrNull() ?: 0
        if (measured.isNotEmpty()) {
            val video = (lastBitrate - effective.audioBitrate).coerceAtLeast(0)
            bitrateAdapter?.adaptBitrate(video, queueUsed >= .2f)
        }
        if (state == State.LIVE) {
            maybeOfferRestore(queueUsed)
            pollMemory()
        }
        if (stream !== s) return
        listener.onEvent("liveStats", JSONObject()
            .put("bitrate", lastBitrate)
            .put("uploadBitrate", measured.sum())
            .put("droppedVideo", dropped)
            .put("queue", items)
            .put("queueMax", capacity)
            .put("thermal", thermalStatus)
            .put("quality", displayedQuality()))
    }

    // ------------------------------------------------------------------ callbacks RTMP (threads da biblioteca)

    override fun onConnectionStarted(url: String) {}

    override fun onConnectionSuccess() {
        val myGen = gen
        main.post {
            if (gen != myGen || stream !is RtmpStream) return@post
            if (startedAtWall == 0L) startedAtWall = System.currentTimeMillis()
            setState(State.LIVE, null)
            startHeartbeat()
        }
    }

    override fun onConnectionFailed(reason: String) {
        val myGen = gen
        main.post {
            if (gen != myGen) return@post
            val s = stream as? RtmpStream ?: return@post
            if (s.getStreamClient().reTry(LiveLimits.RECONNECT_DELAY_MS, reason, null)) {
                setState(State.RECONNECTING, "Rede instável, reconectando…")
            } else {
                fail("Conexão perdida com a plataforma.")
            }
        }
    }

    override fun onNewBitrate(bitrate: Long) {
        val myGen = gen
        main.post {
            if (gen != myGen) return@post
            val s = stream as? RtmpStream ?: return@post
            lastBitrate = bitrate
            val video = (bitrate - effective.audioBitrate).coerceAtLeast(0)
            bitrateAdapter?.adaptBitrate(video, s.getStreamClient().hasCongestion(20f))
        }
    }

    override fun onDisconnect() {}

    override fun onAuthError() {
        val myGen = gen
        main.post { if (gen == myGen && stream is RtmpStream) fail("A plataforma recusou a chave de transmissão. Confira a chave salva.") }
    }

    override fun onAuthSuccess() {}
}
