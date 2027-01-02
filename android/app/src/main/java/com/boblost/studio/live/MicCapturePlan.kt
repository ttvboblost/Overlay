package com.boblost.studio.live

/** Hardware capture format is independent of the encoder PCM format. */
internal data class MicCapturePlan(val source: Source, val rate: Int, val stereo: Boolean) {
    enum class Source { RAW, MIC, CAMCORDER }

    companion object {
        fun options(analog: Boolean, encoderRate: Int, encoderStereo: Boolean, raw: Boolean): List<MicCapturePlan> {
            val sources = if (analog) buildList {
                add(Source.MIC)
                add(Source.CAMCORDER)
                if (raw) add(Source.RAW)
            } else buildList {
                if (raw) add(Source.RAW)
                add(Source.MIC)
                add(Source.CAMCORDER)
            }
            val formats = if (analog) buildList {
                add(encoderRate to false)
                if (encoderStereo) add(encoderRate to true)
                if (encoderRate != 44_100) add(44_100 to false)
            } else listOf(encoderRate to encoderStereo)
            return formats.flatMap { (rate, stereo) -> sources.map { MicCapturePlan(it, rate, stereo) } }
        }

        /** Advance after a recorder starts but delivers no PCM or the wrong route. */
        fun next(index: Int, size: Int): Int = (index + 1) % size
    }
}

/**
 * Converts mono PCM16 into the requested number of encoder channels, preserving
 * signed samples and fractional frame counts across reads. The linear resampler
 * is only used for the 44.1 kHz analog fallback; matching rates are copied exactly.
 */
internal class MicPcmAdapter(private val inputRate: Int, private val outputRate: Int, private val outputStereo: Boolean) {
    private var phase = 0L
    private var previous: Int? = null
    private val bytesPerFrame = if (outputStereo) 4 else 2

    fun reset() { phase = 0; previous = null }

    /** Leave a one-frame margin for the carried fraction. */
    fun maxInputBytes(outputBytes: Int): Int {
        val frames = outputBytes / bytesPerFrame
        return if (inputRate == outputRate) frames * 2
        else minOf(frames, ((frames - 1L).coerceAtLeast(0) * inputRate / outputRate).toInt()) * 2
    }

    fun convert(input: ByteArray, count: Int, output: ByteArray): Int {
        var written = 0
        for (i in 0 until minOf(count, input.size) - 1 step 2) {
            val sample = (input[i].toInt() and 255) or (input[i + 1].toInt() shl 8)
            val last = previous ?: sample
            phase += outputRate
            while (phase >= inputRate) {
                phase -= inputRate
                val interpolated = if (inputRate == outputRate) sample else
                    last + ((sample - last).toLong() * (outputRate - phase) / outputRate).toInt()
                check(written + bytesPerFrame <= output.size)
                output[written++] = interpolated.toByte()
                output[written++] = (interpolated shr 8).toByte()
                if (outputStereo) {
                    output[written++] = interpolated.toByte()
                    output[written++] = (interpolated shr 8).toByte()
                }
            }
            previous = sample
        }
        return written
    }
}
