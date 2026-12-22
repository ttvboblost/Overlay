package com.boblost.studio.live

import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.exp
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.roundToInt
import kotlin.math.sin
import kotlin.math.sqrt

internal data class NativeVoiceSettings(
    val gainPercent: Int = 100,
    val lowCut: Boolean = false,
    val compressor: Boolean = false,
    val limiter: Boolean = false,
    val echoCancellation: Boolean = false,
    val noiseSuppression: Boolean = false,
)

/** One instance per capture worker; consumes only confirmed microphone PCM, never game audio. */
internal class NativeVoiceProcessor(sampleRate: Int, private val channels: Int) {
    private val attack = exp(-1.0 / (sampleRate * .005))
    private val release = exp(-1.0 / (sampleRate * .150))
    private val limiterRelease = exp(-1.0 / (sampleRate * .080))
    private val threshold = 10.0.pow(-18.0 / 20.0)
    private val ceiling = 10.0.pow(-1.0 / 20.0)
    private val omega = 2 * PI * 80 / sampleRate
    private val alpha = sin(omega) / sqrt(2.0)
    private val a0 = 1 + alpha
    private val b0 = (1 + cos(omega)) / (2 * a0)
    private val b1 = -2 * b0
    private val a1 = -2 * cos(omega) / a0
    private val a2 = (1 - alpha) / a0
    private val z1 = DoubleArray(channels)
    private val z2 = DoubleArray(channels)
    private val values = DoubleArray(channels)
    private var compressorGain = 1.0
    private var limiterGain = 1.0

    fun reset() {
        z1.fill(0.0)
        z2.fill(0.0)
        compressorGain = 1.0
        limiterGain = 1.0
    }

    /** Processes signed little-endian PCM16 in place. Meter is post-trim, pre-dynamics. */
    fun process(pcm: ByteArray, settings: NativeVoiceSettings): Int {
        val scale = settings.gainPercent.coerceIn(50, 400) / 100.0
        var peak = 0.0
        var offset = 0
        val stride = 2 * channels
        while (offset + stride <= pcm.size) {
            var framePeak = 0.0
            for (ch in 0 until channels) {
                val byte = offset + ch * 2
                val input = (((pcm[byte].toInt() and 255) or (pcm[byte + 1].toInt() shl 8)) / 32768.0)
                // Keep the filter warm when bypassed; toggling does not reset its memory.
                val filtered = input * b0 + z1[ch]
                z1[ch] = input * b1 - a1 * filtered + z2[ch]
                z2[ch] = input * b0 - a2 * filtered
                val value = (if (settings.lowCut) filtered else input) * scale
                values[ch] = value
                framePeak = max(framePeak, abs(value))
            }
            peak = max(peak, framePeak)
            val target = if (settings.compressor && framePeak > threshold) (threshold / framePeak).pow(2.0 / 3.0) else 1.0
            compressorGain = if (settings.compressor)
                target + (compressorGain - target) * if (target < compressorGain) attack else release else 1.0
            val compressedPeak = framePeak * compressorGain
            limiterGain = if (settings.limiter)
                min(1 + (limiterGain - 1) * limiterRelease, ceiling / max(compressedPeak, ceiling)) else 1.0
            val gain = compressorGain * limiterGain
            for (ch in 0 until channels) {
                val s = (values[ch] * gain * 32768).coerceIn(-32768.0, 32767.0).roundToInt()
                val byte = offset + ch * 2
                pcm[byte] = s.toByte()
                pcm[byte + 1] = (s shr 8).toByte()
            }
            offset += stride
        }
        return (peak * 100).coerceIn(0.0, 100.0).roundToInt()
    }
}
