package com.boblost.studio.live

import androidx.core.net.toUri
import com.getcapacitor.PluginCall

/**
 * Limites fixos da live. Conservadores de propósito: valem para um Galaxy A01 (2 GB) e
 * para um A01 Core (1 GB). Mudar aqui muda o comportamento de todos os aparelhos.
 */
object LiveLimits {
    const val TITLE_MAX = 100
    const val REASON_MAX = 200
    const val OVERLAY_FPS_MIN = 5
    const val OVERLAY_FPS_MAX = 30
    const val OVERLAY_FPS_DEFAULT = 15

    /** Ciclo do monitor (fila, encoder parado, estatísticas para a UI). */
    const val TICK_MS = 2_000L
    const val HEARTBEAT_S = 2L

    /** Encoder sem mandar quadro por 3 ciclos (~6 s) com a conexão aberta = encoder travado. */
    const val STALL_TICKS = 3
    /** Fila de envio acima de 80% por 5 ciclos (~10 s) = rede não dá conta. */
    const val QUEUE_HIGH = 0.8f
    const val QUEUE_HIGH_TICKS = 5

    /** Erros de encoder: até 2 resets em 60 s; depois disso, desce de qualidade. */
    const val ENCODER_RESETS_MAX = 2
    const val ENCODER_WINDOW_MS = 60_000L

    /** Pressão de memória: eventos dentro desta janela contam juntos. */
    const val PRESSURE_WINDOW_MS = 60_000L
    /** Sem pressão por 5 min, com memória e calor ok: dá para voltar a qualidade. */
    const val RESTORE_STABLE_MS = 5 * 60_000L

    /** Trocas de resolução por live (cada uma corta 2–4 s). Evita ficar em laço. */
    const val SOFT_RESTARTS_MAX = 4

    const val RECONNECT_TRIES = 30
    const val RECONNECT_DELAY_MS = 5_000L

    /** Aviso antes de começar. */
    const val MIN_FREE_MB_START = 350L

    /** O mesmo aviso não sai de novo antes disso (protege a ponte JS de excesso de eventos). */
    const val WARN_DEDUP_MS = 10_000L
}

/** Parâmetros de uma live, validados antes de qualquer coisa tocar câmera, microfone ou rede. */
data class LiveConfig(
    val apiBase: String,
    val overlayUrl: String?,
    val destination: String,
    val title: String,
    val privacy: String,
    val quality: String,
    val source: String,
    val audio: String,
    val cameraFacing: String,
    val overlayFps: Int,
    /** true: volta sozinho de 480p para 720p quando a pressão some. false: só oferece o botão. */
    val autoRestore: Boolean,
    val competitive: Boolean,
    val localRecording: Boolean = false,
    val recordingDeck: Boolean = false,
    val recordingFacecamA01: Boolean = false,
    val allowPlainRtmp: Boolean = false,
    val presetId: String? = null,
    val targets: List<String> = emptyList(),
    val requireSourceFilters: Boolean = false,
) {
    val needsProjection: Boolean get() = source == SOURCE_SCREEN || needsPlayback(audio)

    companion object {
        const val SOURCE_CAMERA = "camera"
        const val SOURCE_SCREEN = "screen"
        const val AUDIO_MIC = "mic"
        const val AUDIO_MIX = "mic+internal"
        const val AUDIO_INTERNAL = "internal"
        const val AUDIO_V8 = "v8"
        const val AUDIO_V8_MIX = "v8+internal"

        fun isWiredMixer(mode: String): Boolean = mode == AUDIO_V8 || mode == AUDIO_V8_MIX
        fun needsPlayback(mode: String): Boolean = mode == AUDIO_MIX || mode == AUDIO_INTERNAL || mode == AUDIO_V8_MIX

        const val MULTISTREAM_DESTINATION = "youtube+twitch"
        const val FLEXIBLE_MULTISTREAM = "multi"
        val DESTINATIONS = setOf("twitch", "youtube", "kick", "custom", MULTISTREAM_DESTINATION, FLEXIBLE_MULTISTREAM)
        val SOURCES = setOf(SOURCE_CAMERA, SOURCE_SCREEN)
        val AUDIOS = setOf(AUDIO_MIC, AUDIO_MIX, AUDIO_INTERNAL, AUDIO_V8, AUDIO_V8_MIX)
        val QUALITIES = setOf("auto", "1080p", "720p", "480p")
        val PRIVACY = setOf("public", "unlisted", "private")

        fun from(call: PluginCall, record: Boolean = false): LiveConfig {
            val apiBase = call.getString("apiBase") ?: throw IllegalArgumentException("apiBase obrigatório")
            LiveApi.requireAllowed(apiBase)
            val overlay = call.getString("overlayUrl")?.takeIf { it.isNotBlank() }
            if (overlay != null) OverlayLayer.requireAllowed(overlay)
            val destination = call.getString("destination", "")!!
            require(record || destination in DESTINATIONS) { "Destino inválido" }
            val targets = call.getArray("targets")?.let { arr ->
                require(arr.length() in 2..MAX_LIVE_OUTPUTS) { "Selecione dois ou mais destinos disponíveis." }
                List(arr.length()) { arr.opt(it) as? String ?: "" }
            } ?: emptyList()
            require(if (destination == FLEXIBLE_MULTISTREAM) !record && validOutputTargets(targets) else targets.isEmpty()) {
                "Destinos de transmissão inválidos."
            }
            val presetId = call.getString("presetId")
            require(presetId == null || (!record && destination == "custom" &&
                Regex("^[a-fA-F0-9]{8}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{12}$").matches(presetId))) {
                "Destino salvo inválido"
            }
            val source = call.getString("source", SOURCE_CAMERA)!!
            require(source in SOURCES) { "Fonte de vídeo inválida" }
            val audio = call.getString("audio", AUDIO_MIC)!!
            require(audio in AUDIOS) { "Modo de áudio inválido" }
            val quality = call.getString("quality", "auto")!!
            require(quality in QUALITIES) { "Qualidade inválida" }
            val privacy = call.getString("privacy", "public")!!
            require(privacy in PRIVACY) { "Privacidade inválida" }
            val facing = if (call.getString("cameraFacing", "back") == "front") "front" else "back"
            val competitive = !record && call.getBoolean("competitive", false) == true
            val requireSourceFilters = call.getBoolean("requireSourceFilters", false) == true
            require(!requireSourceFilters || (overlay != null && !competitive)) { "Filtros de vídeo exigem composição ativa." }
            require(!record || overlay != null) { "Carregue a cena do Studio antes de gravar." }
            val recordingFacecamA01 = record && call.getBoolean("recordingFacecamA01", false) == true
            require(!recordingFacecamA01 || (source == SOURCE_SCREEN &&
                overlay?.toUri()?.getQueryParameter("facecam") == "a01")) { "Facecam do outro celular requer gravar a tela." }
            require(!competitive || source == SOURCE_SCREEN) { "Modo competitivo transmite apenas a tela." }
            return LiveConfig(
                apiBase = apiBase.trimEnd('/'),
                overlayUrl = overlay.takeUnless { competitive },
                destination = destination,
                title = (call.getString("title", "") ?: "").trim().take(LiveLimits.TITLE_MAX),
                privacy = privacy,
                quality = if (competitive) "480p" else quality,
                source = source,
                audio = audio,
                cameraFacing = facing,
                overlayFps = (call.getInt("overlayFps") ?: LiveLimits.OVERLAY_FPS_DEFAULT)
                    .coerceIn(LiveLimits.OVERLAY_FPS_MIN, LiveLimits.OVERLAY_FPS_MAX),
                autoRestore = !competitive && (call.getBoolean("autoRestore", false) ?: false),
                competitive = competitive,
                localRecording = record,
                recordingDeck = record && call.getBoolean("recordingDeck", false) == true,
                recordingFacecamA01 = recordingFacecamA01,
                allowPlainRtmp = destination in setOf("custom", "kick", FLEXIBLE_MULTISTREAM) && call.getBoolean("allowPlainRtmp", false) == true,
                presetId = presetId,
                targets = targets,
                requireSourceFilters = requireSourceFilters,
            )
        }
    }
}
