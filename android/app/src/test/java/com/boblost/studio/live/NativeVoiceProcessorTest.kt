package com.boblost.studio.live

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.abs

class NativeVoiceProcessorTest {
    private fun pcm(vararg input: Int): ByteArray = ByteArray(input.size * 2).also { out ->
        for (i in input.indices) {
            out[2*i] = input[i].toByte()
            out[2*i+1] = (input[i] shr 8).toByte()
        }
    }

    private fun sample(pcm: ByteArray, index: Int): Int =
        (pcm[index*2].toInt() and 255) or (pcm[index*2+1].toInt() shl 8)

    @Test fun unityIsBitExactAndGainAttenuatesBothPolarities() {
        val raw = pcm(-32768, 32767, -3000, 8000, 0)
        val copy = raw.copyOf()
        val processor = NativeVoiceProcessor(48000, 1)
        processor.process(raw, NativeVoiceSettings())
        assertTrue(raw.contentEquals(copy))
        processor.process(raw, NativeVoiceSettings(gainPercent = 50))
        assertEquals(-16384, sample(raw, 0))
        assertEquals(4000, sample(raw, 3))
    }

    @Test fun limiterWorksOnFirstStereoFrameAndMeterIsBeforeLimiter() {
        val input = pcm(26000, -26000, 18000, -18000)
        val peak = NativeVoiceProcessor(48000, 2).process(input, NativeVoiceSettings(gainPercent = 200, limiter = true))
        assertEquals(100, peak)
        assertTrue(abs(sample(input, 0)) <= 29205)
        assertTrue(abs(sample(input, 1)) <= 29205)
        assertEquals(sample(input, 0), -sample(input, 1))
    }

    @Test fun lowCutRemovesDcAndCompressorReducesSustainedLoudVoice() {
        val dc = pcm(*IntArray(4800) { 16000 })
        val loud = pcm(*IntArray(4800) { if (it % 2 == 0) 24000 else -24000 })
        NativeVoiceProcessor(48000, 1).process(dc, NativeVoiceSettings(lowCut = true))
        NativeVoiceProcessor(48000, 1).process(loud, NativeVoiceSettings(compressor = true))
        assertTrue(abs(sample(dc, 4799)) < 4)
        assertTrue(abs(sample(loud, 4799)) in 7000..10000)
    }
}
