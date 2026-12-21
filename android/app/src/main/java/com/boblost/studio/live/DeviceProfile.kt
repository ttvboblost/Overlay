package com.boblost.studio.live

import android.app.ActivityManager
import android.content.Context
import android.media.MediaCodecInfo
import android.media.MediaCodecList
import android.media.MediaFormat
import android.os.Build

/** Faixa do aparelho. Decide resolução, bitrate, áudio, fila e quanto o overlay pode pesar. */
enum class DeviceTier(val js: String) { HIGH("high"), MID("mid"), LOW("low"), MIN("min") }

data class LiveProfile(
    /** Identificador estável (vai para a UI e para os logs). */
    val key: String,
    val width: Int,
    val height: Int,
    val fps: Int,
    val videoBitrate: Int,
    /** Piso do bitrate adaptativo. Abaixo disso a imagem vira borrão; melhor descartar quadros atrasados. */
    val minBitrate: Int,
    val audioBitrate: Int = 160_000,
    val sampleRate: Int = 48_000,
    val stereo: Boolean = true,
    val iFrameInterval: Int = 2,
    /** Teto do overlay (fps). O painel pede 15/24; aqui é o limite do aparelho. */
    val overlayMaxFps: Int = 30,
    /**
     * Fila de envio RTMP em pacotes (vídeo ~30/s + áudio AAC ~47/s ≈ 77/s).
     * Fila pequena = menos RAM e menos atraso; quando enche, quadros velhos são descartados.
     */
    val cacheSize: Int,
    val label: String,
)

/**
 * Escolhe a qualidade pelo que o aparelho aguenta. 720p30 é o padrão; 1080p30 só em aparelho forte.
 *
 *  HIGH  ≥ 3,3 GB + H.264 1080p30 por hardware  → 1080p30 · 6 Mbps   · overlay ≤ 30 fps · fila ~3,9 s
 *  MID   ≥ 2,6 GB (3 GB)                          → 720p30  · 3,5 Mbps · overlay ≤ 15 fps · fila ~3,1 s
 *  LOW   ≥ 1,4 GB (2 GB, ex.: Galaxy A01)         → 720p30  · 2,5 Mbps · overlay ≤ 8 fps  · fila ~2,3 s · áudio 128k
 *  MIN   < 1,4 GB, Android Go ou sem H.264 720p HW → 480p30 · 1,5 Mbps · overlay ≤ 5 fps  · fila ~1,6 s · áudio mono 96k
 *
 * Aparelhos "de 2 GB" informam ~1,7–1,9 GB em totalMem; "de 4 GB", ~3,6–3,8 GB. Por isso os cortes.
 * 4 núcleos ou menos descem uma faixa (no máximo até LOW): o overlay disputa CPU com o áudio.
 *
 * A sondagem dos codecs leva 50–200 ms; é feita uma vez por processo e guardada.
 */
object DeviceProfile {
    val P1080 = LiveProfile("1080p", 1920, 1080, 30, 6_000_000, 2_500_000, overlayMaxFps = 30, cacheSize = 300, label = "1080p30")
    val P720 = LiveProfile("720p", 1280, 720, 30, 3_500_000, 1_500_000, overlayMaxFps = 15, cacheSize = 240, label = "720p30")
    val P720_LITE = LiveProfile("720p-lite", 1280, 720, 30, 2_500_000, 1_200_000, audioBitrate = 128_000,
        overlayMaxFps = 8, cacheSize = 180, label = "720p30 leve")
    val P480 = LiveProfile("480p", 854, 480, 30, 1_500_000, 700_000, audioBitrate = 96_000, stereo = false,
        overlayMaxFps = 5, cacheSize = 120, label = "480p30")

    /** Do mais pesado para o mais leve. Quedas e voltas andam nesta escada. */
    val LADDER = listOf(P1080, P720, P720_LITE, P480)

    private const val MIN_RAM_MB_FOR_1080 = 3_300L
    private const val MIN_RAM_MB_FOR_MID = 2_600L
    private const val MIN_RAM_MB_FOR_LOW = 1_400L

    @Volatile private var cachedTier: DeviceTier? = null
    private val avcCache = HashMap<String, Boolean>()

    fun lower(p: LiveProfile): LiveProfile? = LADDER.getOrNull(LADDER.indexOf(p) + 1)

    private fun memInfo(ctx: Context): ActivityManager.MemoryInfo =
        ActivityManager.MemoryInfo().also { ctx.getSystemService(ActivityManager::class.java).getMemoryInfo(it) }

    fun totalRamMb(ctx: Context): Long = memInfo(ctx).totalMem / (1024 * 1024)

    /** RAM livre agora (inclui o que o sistema pode recuperar). */
    fun availRamMb(ctx: Context): Long = memInfo(ctx).availMem / (1024 * 1024)

    /** O próprio Android acha que a memória está acabando. */
    fun systemLowMemory(ctx: Context): Boolean = memInfo(ctx).lowMemory

    /** Android Go / aparelhos que o sistema marca como "pouca RAM". */
    fun isLowRam(ctx: Context): Boolean =
        ctx.getSystemService(ActivityManager::class.java).isLowRamDevice

    /** RAM livre mínima para considerar voltar a uma qualidade maior. */
    fun restoreFreeMb(target: LiveProfile): Long = when (target) {
        P1080 -> 900L
        P720 -> 650L
        else -> 450L
    }

    @Synchronized
    fun hardwareAvcSupports(width: Int, height: Int, fps: Int): Boolean {
        val k = "${width}x$height@$fps"
        avcCache[k]?.let { return it }
        var ok = false
        val list = MediaCodecList(MediaCodecList.REGULAR_CODECS)
        for (info in list.codecInfos) {
            if (!info.isEncoder || !isHardware(info)) continue
            val type = info.supportedTypes.firstOrNull { it.equals(MediaFormat.MIMETYPE_VIDEO_AVC, true) } ?: continue
            val caps = runCatching { info.getCapabilitiesForType(type).videoCapabilities }.getOrNull() ?: continue
            if (caps.areSizeAndRateSupported(width, height, fps.toDouble()) ||
                caps.areSizeAndRateSupported(height, width, fps.toDouble())) { ok = true; break }
        }
        avcCache[k] = ok
        return ok
    }

    private fun isHardware(info: MediaCodecInfo): Boolean {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) return info.isHardwareAccelerated && !info.isSoftwareOnly
        val n = info.name.lowercase()
        return !(n.startsWith("omx.google.") || n.startsWith("c2.android.") || n.contains(".sw."))
    }

    fun tier(ctx: Context): DeviceTier {
        cachedTier?.let { return it }
        val ram = totalRamMb(ctx)
        val cores = Runtime.getRuntime().availableProcessors()
        val base = when {
            isLowRam(ctx) || ram < MIN_RAM_MB_FOR_LOW -> DeviceTier.MIN
            ram < MIN_RAM_MB_FOR_MID -> DeviceTier.LOW
            ram >= MIN_RAM_MB_FOR_1080 && hardwareAvcSupports(1920, 1080, 30) -> DeviceTier.HIGH
            else -> DeviceTier.MID
        }
        val t = when {
            // Sem H.264 720p30 por hardware, o encoder de software come a CPU: 480p.
            !hardwareAvcSupports(1280, 720, 30) -> DeviceTier.MIN
            cores <= 4 && base == DeviceTier.HIGH -> DeviceTier.MID
            cores <= 4 && base == DeviceTier.MID -> DeviceTier.LOW
            else -> base
        }
        cachedTier = t
        return t
    }

    fun isWeak(t: DeviceTier) = t == DeviceTier.LOW || t == DeviceTier.MIN

    fun profileFor(t: DeviceTier): LiveProfile = when (t) {
        DeviceTier.HIGH -> P1080
        DeviceTier.MID -> P720
        DeviceTier.LOW -> P720_LITE
        DeviceTier.MIN -> P480
    }

    /**
     * Pedido do usuário limitado pelo aparelho: pedir 1080p num A01 vira 720p30 leve;
     * pedir 720p num aparelho fraco mantém 720p, com o bitrate e o overlay da faixa dele.
     */
    fun choose(ctx: Context, requested: String): LiveProfile {
        val auto = profileFor(tier(ctx))
        return when (requested) {
            "1080p" -> auto
            "720p" -> when (auto) { P1080 -> P720; P480 -> P720_LITE; else -> auto }
            "480p" -> P480
            else -> auto
        }
    }
}
