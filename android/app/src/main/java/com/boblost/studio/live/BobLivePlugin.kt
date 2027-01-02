package com.boblost.studio.live

import android.Manifest
import android.app.Activity
import android.app.AlertDialog
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.ServiceConnection
import android.media.projection.MediaProjectionManager
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.provider.Settings
import androidx.activity.result.ActivityResult
import androidx.core.content.ContextCompat
import com.getcapacitor.JSObject
import com.getcapacitor.PermissionState
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.ActivityCallback
import com.getcapacitor.annotation.CapacitorPlugin
import com.getcapacitor.annotation.Permission
import com.getcapacitor.annotation.PermissionCallback

/**
 * Ponte entre o Studio (JavaScript na WebView) e a live nativa.
 *
 * JS: window.Capacitor.Plugins.BobLive
 *   getCapabilities() · start({...}) · stop() · setSource({source, overlayUrl})
 *   setAudio({audio}) · setMuted({muted}) · switchCamera() · setOverlayVisible({visible})
 *   setQuality({quality}) · getStatus() · requestOverlayPermission()
 * Eventos: liveState, liveStats, liveWarning, liveThermal, liveMemory, liveQualityRestorable
 *
 * Threads: o Capacitor chama os @PluginMethod numa thread própria. Tudo que toca o motor
 * passa por [withService], que sempre executa na thread principal.
 *
 * Ciclo de vida: o plugin liga no serviço (bind) no load e desliga no handleOnDestroy.
 * A Activity vai para o serviço como WeakReference e é retirada no onDestroy dela.
 * Chamadas JS na fila quando o serviço não liga são rejeitadas com SERVICE_UNAVAILABLE.
 */
@CapacitorPlugin(
    name = "BobLive",
    permissions = [
        Permission(alias = "camera", strings = [Manifest.permission.CAMERA]),
        Permission(alias = "microphone", strings = [Manifest.permission.RECORD_AUDIO]),
        Permission(alias = "notifications", strings = [Manifest.permission.POST_NOTIFICATIONS]),
    ],
)
class BobLivePlugin : Plugin() {

    private val main = Handler(Looper.getMainLooper())
    private var service: LiveService? = null
    private var binding = false
    private var bound = false
    private val waiting = mutableListOf<Pair<PluginCall?, (LiveService) -> Unit>>()
    private var pendingConfig: LiveConfig? = null
    private var internalMicDialog: AlertDialog? = null
    private var pendingSourceUrl: String? = null

    private val audioObserver: (org.json.JSONObject) -> Unit = {
        notifyListeners("audioInputsChanged", JSObject.fromJSONObject(it))
    }

    private val audioMeterObserver: (Int) -> Unit = {
        notifyListeners("nativeMicLevel", JSObject().put("level", it))
    }

    override fun load() {
        super.load()
        AudioInputManager.get(context).observe(audioObserver)
        AudioInputManager.get(context).observeMeter(audioMeterObserver)
    }

    @PluginMethod
    fun getAudioInputs(call: PluginCall) {
        main.post { call.resolve(JSObject.fromJSONObject(AudioInputManager.get(context).snapshot())) }
    }

    @PluginMethod
    fun selectAudioInput(call: PluginCall) {
        val id = call.getInt("id") ?: return call.reject("Entrada inválida.", "INVALID")
        main.post {
            val result = AudioInputManager.get(context).select(id)
            if (result == null) call.reject("Somente entradas externas conectadas podem ser selecionadas.", "AUDIO_INPUT_UNAVAILABLE")
            else call.resolve(JSObject.fromJSONObject(result))
        }
    }

    @PluginMethod
    fun confirmInternalAudioInput(call: PluginCall) {
        val id = call.getInt("id") ?: return call.reject("Entrada inválida.", "INVALID")
        withService(call) { s ->
            if (s.engine.state != LiveEngine.State.IDLE || pendingConfig != null || internalMicDialog != null)
                return@withService call.reject("Encerre a live ou gravação para selecionar o microfone interno.", "AUDIO_INPUT_BUSY")
            val host = activity?.takeUnless { it.isFinishing || it.isDestroyed }
                ?: return@withService call.reject("Abra o Studio para confirmar.", "AUDIO_INPUT_UNAVAILABLE")
            val manager = AudioInputManager.get(context)
            val choice = manager.internalChoice(id)
                ?: return@withService call.reject("Microfone interno indisponível.", "AUDIO_INPUT_UNAVAILABLE")
            val dialog = AlertDialog.Builder(host)
                .setTitle("Usar o microfone interno?")
                .setMessage("O microfone do celular pode captar o ambiente na próxima live ou gravação. Ele não substitui uma entrada externa desconectada.")
                .setNegativeButton("Cancelar") { _, _ -> call.reject("Seleção cancelada.", "CANCELLED") }
                .setPositiveButton("Confirmar seleção") { _, _ ->
                    if (s.engine.state != LiveEngine.State.IDLE || pendingConfig != null) {
                        call.reject("A sessão já começou. A entrada não foi alterada.", "AUDIO_INPUT_BUSY")
                    } else {
                        val result = manager.confirmInternal(choice)
                        if (result == null) call.reject("Microfone interno indisponível.", "AUDIO_INPUT_UNAVAILABLE")
                        else call.resolve(JSObject.fromJSONObject(result))
                    }
                }
                .setOnCancelListener { call.reject("Seleção cancelada.", "CANCELLED") }
                .create()
            internalMicDialog = dialog
            dialog.setOnDismissListener { if (internalMicDialog === dialog) internalMicDialog = null }
            dialog.show()
        }
    }

    @PluginMethod
    fun setPreferExternalAudioInput(call: PluginCall) {
        val enabled = call.getBoolean("enabled") ?: return call.reject("Preferência inválida.", "INVALID")
        main.post { call.resolve(JSObject.fromJSONObject(AudioInputManager.get(context).prefer(enabled))) }
    }

    @PluginMethod
    fun setNativeVoiceSettings(call: PluginCall) {
        main.post {
            val manager = AudioInputManager.get(context)
            val current = manager.voice
            val settings = current.copy(
                gainPercent = (call.getInt("gainPercent") ?: current.gainPercent).coerceIn(50, 400),
                lowCut = call.getBoolean("lowCut") ?: current.lowCut,
                compressor = call.getBoolean("compressor") ?: current.compressor,
                limiter = call.getBoolean("limiter") ?: current.limiter,
                echoCancellation = call.getBoolean("echoCancellation") ?: current.echoCancellation,
                noiseSuppression = call.getBoolean("noiseSuppression") ?: current.noiseSuppression,
            )
            call.resolve(JSObject.fromJSONObject(manager.setVoice(settings)))
        }
    }

    private val connection = object : ServiceConnection {
        override fun onServiceConnected(name: ComponentName?, binder: IBinder?) {
            val s = (binder as LiveService.LocalBinder).service
            service = s
            binding = false
            s.setActivity(activity)
            s.eventSink = { type, data -> notifyListeners(type, JSObject.fromJSONObject(data), true) }
            val queued = waiting.toList(); waiting.clear()
            queued.forEach { (_, block) -> block(s) }
        }

        override fun onServiceDisconnected(name: ComponentName?) {
            service = null
            notifyListeners("liveState", JSObject().put("state", "idle"), true)
        }

        override fun onBindingDied(name: ComponentName?) { onServiceDisconnected(name); rebind() }
        override fun onNullBinding(name: ComponentName?) { failWaiting() }
    }

    /** Executa [block] na thread principal com o serviço ligado. */
    private fun withService(call: PluginCall?, block: (LiveService) -> Unit) {
        main.post {
            service?.let { block(it); return@post }
            waiting += call to block
            if (!binding) {
                binding = true
                bound = runCatching {
                    context.bindService(Intent(context, LiveService::class.java), connection, Context.BIND_AUTO_CREATE)
                }.getOrDefault(false)
                if (!bound) failWaiting()
            }
        }
    }

    private fun failWaiting() {
        binding = false
        val queued = waiting.toList(); waiting.clear()
        queued.forEach { (call, _) -> call?.reject("O serviço da live não iniciou.", "SERVICE_UNAVAILABLE") }
    }

    private fun rebind() {
        if (bound) runCatching { context.unbindService(connection) }
        bound = false
        binding = false
        withService(null) { }
    }

    override fun handleOnResume() {
        super.handleOnResume()
        main.post { service?.setActivity(activity) }
    }

    override fun handleOnDestroy() {
        AudioInputManager.get(context).unobserve(audioObserver)
        AudioInputManager.get(context).unobserveMeter(audioMeterObserver)
        main.post {
            internalMicDialog?.cancel()
            service?.eventSink = null
            service?.setActivity(null) // overlay solta a Activity; a live continua no serviço
            if (bound) runCatching { context.unbindService(connection) }
            service = null
            bound = false
            binding = false
            pendingConfig = null
            pendingSourceUrl = null
            val queued = waiting.toList(); waiting.clear()
            queued.forEach { (call, _) -> call?.reject("O Studio foi fechado.", "ACTIVITY_DESTROYED") }
        }
        super.handleOnDestroy()
    }

    // ------------------------------------------------------------------ informações

    @PluginMethod
    fun getCapabilities(call: PluginCall) {
        val ctx = context
        call.resolve(JSObject().apply {
            put("ramMb", DeviceProfile.totalRamMb(ctx))
            put("lowRam", DeviceProfile.isLowRam(ctx))
            put("hardware1080p30", DeviceProfile.hardwareAvcSupports(1920, 1080, 30))
            put("competitiveMode", true)
            put("localLivePreview", true)
            put("screenComposition", true)
            put("sourceVideoFilters", true)
            put("localRecording", Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q)
            put("nativeScreenFacecam", Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && ctx.packageManager.hasSystemFeature(android.content.pm.PackageManager.FEATURE_CAMERA_ANY))
            put("nativeSceneCamera", Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && ctx.packageManager.hasSystemFeature(android.content.pm.PackageManager.FEATURE_CAMERA_ANY))
            put("cameraPermissionGranted", getPermissionState("camera") == PermissionState.GRANTED)
            put("recordingDeck", Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q)
            put("recordingFacecamA01", Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q)
            put("manualRtmp", true)
            put("multistream", true)
            put("multiTargets", MAX_LIVE_OUTPUTS)
            put("savedRtmpProfiles", true)
            put("recommended", DeviceProfile.choose(ctx, "auto").label)
            put("recommendedKey", DeviceProfile.choose(ctx, "auto").key)
            put("tier", DeviceProfile.tier(ctx).js)
            put("freeRamMb", DeviceProfile.availRamMb(ctx))
            put("cores", Runtime.getRuntime().availableProcessors())
            put("android", Build.VERSION.SDK_INT)
            put("wiredMixerAudio", true)
            put("wiredMixerDetected", AudioInputManager.get(ctx).selected(true) != null)
            put("audioInputManager", true)
            put("nativeVoiceControls", true)
            put("externalMicOnly", true) // legacy capability: no automatic internal fallback
            put("manualInternalMic", true)
            put("destinationAudio", Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q)
            put("internalAudio", Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q)
            put("canDrawOverlays", OverlayLayer.canDrawOverlays(ctx))
        })
    }

    @PluginMethod
    fun getStatus(call: PluginCall) {
        withService(call) { call.resolve(JSObject.fromJSONObject(it.engine.status())) }
    }

    @PluginMethod
    fun sampleLivePreview(call: PluginCall) = withService(call) { service ->
        val host = activity
        if (host == null || host.isFinishing || host.isDestroyed || !host.hasWindowFocus()) {
            return@withService call.resolve(JSObject().put("status", "hidden"))
        }
        service.engine.sampleLivePreview { status, jpeg ->
            val visible = activity === host && !host.isDestroyed && !host.isFinishing && host.hasWindowFocus()
            call.resolve(JSObject().apply {
                put("status", if (visible) status else "hidden")
                if (visible && jpeg != null) put("jpeg", jpeg)
            })
        }
    }

    @PluginMethod
    fun configureDestinationAudio(call: PluginCall) = withService(call) {
        if(it.engine.state!=LiveEngine.State.IDLE) return@withService call.reject("Configure fora da live.", "LIVE_ACTIVE")
        call.getBoolean("isolatedAnalog")?.let { isolated ->
            DestinationAudioSettings.isolatedAnalog=isolated
            if(!isolated) DestinationAudioSettings.mode="legacy"
        }
        val enabled=call.getBoolean("enabled")
        if (enabled!=null) {
            if (!DestinationAudioSettings.isolatedAnalog) return@withService call.reject(
                "Confirme que o sinal da interface USB não recebe música do Spotify ou do Discord.", "MIXED_ANALOG")
            DestinationAudioSettings.mode=if(enabled) "split" else "clean"
        }
        call.resolve(JSObject.fromJSONObject(it.engine.status()))
    }

    @PluginMethod
    fun chooseDestinationMusic(call: PluginCall) = withService(call) {
        if(it.engine.state!=LiveEngine.State.IDLE) return@withService call.reject("Configure fora da live.", "LIVE_ACTIVE")
        startActivityForResult(call, Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
            type="audio/*"
            addCategory(Intent.CATEGORY_OPENABLE)
            putExtra(Intent.EXTRA_LOCAL_ONLY,true)
        }, "onChooseDestinationMusic")
    }

    @ActivityCallback
    private fun onChooseDestinationMusic(call:PluginCall?, result:ActivityResult) {
        if(call==null) return
        if(result.resultCode!=Activity.RESULT_OK) return call.reject("Seleção cancelada.", "CANCELLED")
        val uri=result.data?.data?.takeIf { it.scheme=="content" }
            ?: return call.reject("Escolha um arquivo WAV local.", "INVALID")
        withService(call) {
            if(it.engine.state!=LiveEngine.State.IDLE) return@withService call.reject("Configure fora da live.", "LIVE_ACTIVE")
            DestinationAudioSettings.music=uri
            call.resolve(JSObject.fromJSONObject(it.engine.status()))
        }
    }

    @PluginMethod
    fun setDestinationMusicCut(call:PluginCall) = withService(call) {
        if (call.getBoolean("cut")!=true || !it.engine.cutDestinationMusic())
            return@withService call.reject("Música independente indisponível.", "UNAVAILABLE")
        call.resolve(JSObject.fromJSONObject(it.engine.status()))
    }

    @PluginMethod
    fun requestOverlayPermission(call: PluginCall) {
        if (OverlayLayer.canDrawOverlays(context)) { call.resolve(JSObject().put("granted", true)); return }
        val intent = Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, OverlayLayer.overlaySettingsUri(context))
        startActivityForResult(call, intent, "onOverlayPermissionResult")
    }

    @ActivityCallback
    private fun onOverlayPermissionResult(call: PluginCall?, result: ActivityResult) {
        call?.resolve(JSObject().put("granted", OverlayLayer.canDrawOverlays(context)))
    }

    // ------------------------------------------------------------------ iniciar

    @PluginMethod
    fun start(call: PluginCall) = startCapture(call, false)

    @PluginMethod
    fun startRecording(call: PluginCall) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
            call.reject("A gravação local exige Android 10 ou mais novo.", "UNSUPPORTED")
            return
        }
        startCapture(call, true)
    }

    private fun startCapture(call: PluginCall, recording: Boolean) {
        if (com.boblost.studio.StudioUpdateGate.installerBusy()) {
            call.reject("Feche o instalador Android antes de iniciar a captura.", "UPDATE_INSTALLER_BUSY")
            return
        }
        val source = call.getString("source", LiveConfig.SOURCE_CAMERA)
        val needed = buildList {
            if (getPermissionState("microphone") != PermissionState.GRANTED) add("microphone")
            if (source == LiveConfig.SOURCE_CAMERA && getPermissionState("camera") != PermissionState.GRANTED) add("camera")
            if (Build.VERSION.SDK_INT >= 33 && getPermissionState("notifications") == PermissionState.PROMPT) add("notifications")
        }
        if (needed.isNotEmpty()) {
            requestPermissionForAliases(needed.toTypedArray(), call, if (recording) "onRecordPermissions" else "onStartPermissions")
            return
        }
        val cfg = try { LiveConfig.from(call, recording) } catch (e: IllegalArgumentException) { call.reject(e.message, "INVALID"); return }

        if (AudioInputPolicy.blockStart(
                recording = recording,
                usesMic = cfg.audio != LiveConfig.AUDIO_INTERNAL,
                available = AudioInputManager.get(context).selected(LiveConfig.isWiredMixer(cfg.audio)) != null,
            )) {
            call.reject("Escolha uma entrada disponível no Mixer. O microfone interno não será usado automaticamente.", "AUDIO_INPUT_REQUIRED")
            return
        }
        if (cfg.audio == LiveConfig.AUDIO_V8_MIX && Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
            call.reject("Interface externa + som do jogo exige Android 10 ou mais novo.", "UNSUPPORTED")
            return
        }

        // Entra em primeiro plano já (Android exige que isso aconteça com o app visível).
        if (!com.boblost.studio.StudioUpdateGate.reserveCapture()) {
            call.reject("Feche o instalador Android antes de iniciar a captura.", "UPDATE_INSTALLER_BUSY")
            return
        }
        try {
            ContextCompat.startForegroundService(context,
                Intent(context, LiveService::class.java).putExtra(LiveService.EXTRA_CAMERA, cfg.source == LiveConfig.SOURCE_CAMERA)
                    .putExtra(LiveService.EXTRA_RECORDING, recording))
        } catch (e: Exception) {
            com.boblost.studio.StudioUpdateGate.releaseCaptureReservation()
            call.reject("O Android não deixou iniciar a live agora. Abra o Studio e tente de novo.", "FOREGROUND_NOT_ALLOWED"); return
        }

        withService(call) { s ->
            if (s.engine.state != LiveEngine.State.IDLE) {
                call.reject("Já existe uma live em andamento.", "ALREADY_LIVE")
            } else if (cfg.needsProjection) {
                pendingConfig = cfg
                startActivityForResult(call, projectionIntent(), "onStartProjection")
            } else {
                s.startLive(cfg)
                call.resolve(JSObject().put("ok", true))
            }
        }
    }

    @PermissionCallback
    private fun onStartPermissions(call: PluginCall) = afterStartPermissions(call, false)

    @PermissionCallback
    private fun onRecordPermissions(call: PluginCall) = afterStartPermissions(call, true)

    private fun afterStartPermissions(call: PluginCall, recording: Boolean) {
        val micOk = getPermissionState("microphone") == PermissionState.GRANTED
        val camOk = call.getString("source", LiveConfig.SOURCE_CAMERA) != LiveConfig.SOURCE_CAMERA ||
            getPermissionState("camera") == PermissionState.GRANTED
        if (!micOk || !camOk) { call.reject("Permita câmera e microfone para capturar.", "PERMISSION_DENIED"); return }
        startCapture(call, recording)
    }

    @ActivityCallback
    private fun onStartProjection(call: PluginCall?, result: ActivityResult) {
        if (call == null) return
        val cfg = pendingConfig ?: run {
            withService(null) { it.cancelIfIdle() }
            call.reject("Configuração da live perdida. Tente de novo.", "STATE_LOST"); return
        }
        pendingConfig = null
        withService(call) { s ->
            val data = result.data
            if (result.resultCode == Activity.RESULT_OK && data != null) {
                if (s.attachProjection(result.resultCode, data) == null) {
                    s.cancelIfIdle()
                    call.reject("O Android não liberou a captura de tela.", "PROJECTION_FAILED"); return@withService
                }
                s.startLive(cfg)
                call.resolve(JSObject().put("ok", true))
            } else if (cfg.source == LiveConfig.SOURCE_SCREEN || LiveConfig.isWiredMixer(cfg.audio)) {
                s.cancelIfIdle()
                call.reject("Captura de tela cancelada.", "PROJECTION_DENIED")
            } else {
                // Câmera + só microfone: segue sem o som do celular.
                s.startLive(cfg.copy(audio = LiveConfig.AUDIO_MIC))
                call.resolve(JSObject().put("ok", true).put("audio", LiveConfig.AUDIO_MIC))
            }
        }
    }

    // ------------------------------------------------------------------ durante a live

    @PluginMethod
    fun stop(call: PluginCall) {
        withService(call) { it.engine.stop(call.getString("reason", "user") ?: "user"); call.resolve() }
    }

    @PluginMethod
    fun setSource(call: PluginCall) {
        val source = call.getString("source") ?: return call.reject("source obrigatório", "INVALID")
        if (source !in LiveConfig.SOURCES) return call.reject("Fonte inválida", "INVALID")
        val url = call.getString("overlayUrl")?.takeIf { it.isNotBlank() }
        if (url != null) try { OverlayLayer.requireAllowed(url) } catch (e: IllegalArgumentException) { return call.reject(e.message, "INVALID") }
        if (source == LiveConfig.SOURCE_CAMERA && getPermissionState("camera") != PermissionState.GRANTED) {
            return call.reject("Permita a câmera primeiro.", "PERMISSION_DENIED")
        }
        withService(call) { s ->
            if (source == LiveConfig.SOURCE_SCREEN && !s.engine.hasProjection) {
                pendingSourceUrl = url
                startActivityForResult(call, projectionIntent(), "onSourceProjection")
            } else if (s.engine.setSource(source, url)) call.resolve(JSObject.fromJSONObject(s.engine.status()))
            else call.reject("Não foi possível trocar a fonte.", "UNAVAILABLE")
        }
    }

    @ActivityCallback
    private fun onSourceProjection(call: PluginCall?, result: ActivityResult) {
        if (call == null) return
        val url = pendingSourceUrl; pendingSourceUrl = null
        withService(call) { s ->
            val data = result.data
            if (result.resultCode != Activity.RESULT_OK || data == null) { call.reject("Captura de tela cancelada.", "PROJECTION_DENIED"); return@withService }
            if (s.attachProjection(result.resultCode, data) == null) { call.reject("O Android não liberou a captura de tela.", "PROJECTION_FAILED"); return@withService }
            if (s.engine.setSource(LiveConfig.SOURCE_SCREEN, url)) call.resolve(JSObject.fromJSONObject(s.engine.status()))
            else call.reject("Não foi possível trocar para a tela.", "UNAVAILABLE")
        }
    }

    @PluginMethod
    fun setAudio(call: PluginCall) {
        val audio = call.getString("audio") ?: return call.reject("audio obrigatório", "INVALID")
        if (audio !in LiveConfig.AUDIOS) return call.reject("Modo de áudio inválido", "INVALID")
        if (LiveConfig.needsPlayback(audio) && Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
            return call.reject("Som do celular exige Android 10 ou mais novo.", "UNSUPPORTED")
        }
        withService(call) { s ->
            if (LiveConfig.needsPlayback(audio) && !s.engine.hasProjection) {
                call.data.put("_audio", audio)
                startActivityForResult(call, projectionIntent(), "onAudioProjection")
            } else if (s.engine.setAudio(audio)) call.resolve(JSObject.fromJSONObject(s.engine.status()))
            else call.reject("Não foi possível trocar o áudio.", "UNAVAILABLE")
        }
    }

    @ActivityCallback
    private fun onAudioProjection(call: PluginCall?, result: ActivityResult) {
        if (call == null) return
        val audio = call.getString("_audio") ?: LiveConfig.AUDIO_MIX
        withService(call) { s ->
            val data = result.data
            if (result.resultCode != Activity.RESULT_OK || data == null) { call.reject("Permissão de captura cancelada.", "PROJECTION_DENIED"); return@withService }
            if (s.attachProjection(result.resultCode, data) == null) { call.reject("O Android não liberou a captura.", "PROJECTION_FAILED"); return@withService }
            if (s.engine.setAudio(audio)) call.resolve(JSObject.fromJSONObject(s.engine.status()))
            else call.reject("Não foi possível trocar o áudio.", "UNAVAILABLE")
        }
    }

    @PluginMethod
    fun setMuted(call: PluginCall) {
        val muted = call.getBoolean("muted", false) ?: false
        withService(call) { it.engine.setMuted(muted); call.resolve(JSObject.fromJSONObject(it.engine.status())) }
    }

    @PluginMethod
    fun setQuality(call: PluginCall) {
        val q = call.getString("quality") ?: return call.reject("quality obrigatório", "INVALID")
        if (q !in LiveConfig.QUALITIES) return call.reject("Qualidade inválida", "INVALID")
        withService(call) { s ->
            if (s.engine.setQuality(q)) call.resolve(JSObject.fromJSONObject(s.engine.status()))
            else call.reject("Não foi possível trocar a qualidade agora.", "UNAVAILABLE")
        }
    }

    @PluginMethod
    fun switchCamera(call: PluginCall) {
        withService(call) { it.engine.switchCamera(); call.resolve() }
    }

    @PluginMethod
    fun requestFacecamPermission(call: PluginCall) {
        main.post {
            if (activity?.hasWindowFocus() != true) {
                call.reject("Abra o Studio neste aparelho para permitir a câmera.", "FACE_CAMERA_PERMISSION")
                return@post
            }
            if (getPermissionState("camera") == PermissionState.GRANTED) {
                call.resolve(JSObject().put("granted", true))
                return@post
            }
            requestPermissionForAlias("camera", call, "onFacecamPermission")
        }
    }

    @PermissionCallback
    private fun onFacecamPermission(call: PluginCall) {
        call.resolve(JSObject().put("granted", getPermissionState("camera") == PermissionState.GRANTED))
    }

    @PluginMethod
    fun setFacecamConfig(call: PluginCall) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return call.reject("Facecam indisponível.", "UNSUPPORTED")
        val enabled = call.data.opt("enabled")
        val sceneCamera = call.data.opt("sceneCamera")
        val captureEnabled = call.data.opt("captureEnabled")
        if (call.data.has("captureEnabled") && captureEnabled !is Boolean) return call.reject("Estado de captura inválido.", "INVALID")
        if (call.data.has("sceneCamera") && sceneCamera !is Boolean)
            return call.reject("Escopo de câmera inválido.", "INVALID")
        if (sceneCamera == true && enabled != true)
            return call.reject("Ative a câmera da cena primeiro.", "INVALID")
        if (call.data.has("enabled") && enabled !is Boolean) return call.reject("Estado de facecam inválido.", "INVALID")
        val placement = if (call.data.has("placement")) {
            val values = call.data.optJSONObject("placement")
                ?: return call.reject("Posição de facecam inválida.", "INVALID")
            FacecamPlacement.from(values) ?: return call.reject("Posição de facecam inválida.", "INVALID")
        } else null
        val facing = call.getString("facing")
        if (facing != null && facing !in setOf("front", "back")) return call.reject("Câmera inválida.", "INVALID")
        if (facing != null && enabled != true) return call.reject("Escolha a câmera ao ativar a facecam.", "INVALID")
        withService(call) { service ->
            if (enabled == true && (activity?.hasWindowFocus() != true ||
                getPermissionState("camera") != PermissionState.GRANTED)) {
                return@withService call.reject("Abra o Studio no celular que grava e permita a câmera.", "FACE_CAMERA_PERMISSION")
            }
            // The foreground service may have started before Camera permission
            // was granted. Promote only after the user's explicit in-app action.
            if (enabled == true && service.engine.state != LiveEngine.State.IDLE &&
                service.engine.source == LiveConfig.SOURCE_SCREEN && !service.cameraForeground &&
                !service.promote(camera = true, withProjection = service.engine.hasProjection, reportFailure = false)) {
                return@withService call.reject("Não foi possível liberar a câmera durante a captura.", "FACE_CAMERA_PERMISSION")
            }
            if (!service.engine.configureScreenFacecam(enabled as? Boolean, facing, placement, service.cameraForeground, sceneCamera as? Boolean, captureEnabled as? Boolean)) {
                return@withService call.reject("A facecam local precisa da captura de tela com câmera autorizada.", "FACE_CAMERA_UNAVAILABLE")
            }
            call.resolve(JSObject.fromJSONObject(service.engine.status()))
        }
    }

    @PluginMethod
    fun stopRecordingFacecam(call: PluginCall) {
        withService(call) {
            it.engine.stopReceivedFacecam()
            call.resolve(JSObject.fromJSONObject(it.engine.status()))
        }
    }

    @PluginMethod
    fun setOverlayVisible(call: PluginCall) {
        val visible = call.getBoolean("visible", true) ?: true
        withService(call) { it.engine.setOverlayVisible(visible); call.resolve() }
    }

    private fun projectionIntent(): Intent =
        context.getSystemService(MediaProjectionManager::class.java).createScreenCaptureIntent()
}
