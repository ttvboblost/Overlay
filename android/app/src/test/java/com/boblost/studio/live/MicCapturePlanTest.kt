package com.boblost.studio.live

import org.junit.Assert.*
import org.junit.Test

class MicCapturePlanTest {
    @Test fun analogFirstUsesMonoMicAndRetriesEverySupportedFormat() {
        val plans = MicCapturePlan.options(true, 48_000, true, true)
        assertEquals(MicCapturePlan(MicCapturePlan.Source.MIC, 48_000, false), plans.first())
        assertTrue(plans.contains(MicCapturePlan(MicCapturePlan.Source.MIC, 44_100, false)))
        assertTrue(plans.contains(MicCapturePlan(MicCapturePlan.Source.MIC, 48_000, true)))
        var cursor = 0
        val seen = mutableSetOf<MicCapturePlan>()
        repeat(plans.size) { seen.add(plans[cursor]); cursor = MicCapturePlan.next(cursor, plans.size) }
        assertEquals(plans.toSet(), seen)
        assertEquals(0, cursor)
        assertFalse(MicCapturePlan.options(true, 48_000, false, false).any { it.stereo || it.source == MicCapturePlan.Source.RAW })
    }

    @Test fun usbKeepsExistingFormatAndSourcePriority() {
        val plans = MicCapturePlan.options(false, 48_000, true, true)
        assertEquals(listOf(MicCapturePlan.Source.RAW, MicCapturePlan.Source.MIC, MicCapturePlan.Source.CAMCORDER), plans.map { it.source })
        assertTrue(plans.all { it.stereo && it.rate == 48_000 })
    }

    private fun pcm(vararg samples: Int): ByteArray = ByteArray(samples.size * 2).also {
        samples.forEachIndexed { i, v -> it[i * 2] = v.toByte(); it[i * 2 + 1] = (v shr 8).toByte() }
    }
    private fun sample(bytes: ByteArray, i: Int) = (bytes[i].toInt() and 255) or (bytes[i + 1].toInt() shl 8)

    @Test fun monoExpandsToStereoWithoutGainOrChangingFrameDuration() {
        val adapter = MicPcmAdapter(48_000, 48_000, true)
        val input = pcm(-32768, -1234, 0, 1234, 32767)
        val output = ByteArray(20)
        assertEquals(10, adapter.maxInputBytes(output.size))
        assertEquals(20, adapter.convert(input, input.size, output))
        assertArrayEquals(pcm(-32768, -32768, -1234, -1234, 0, 0, 1234, 1234, 32767, 32767), output)
    }

    @Test fun analog44100To48000KeepsDurationAndSignedAmplitudeAcrossChunks() {
        val adapter = MicPcmAdapter(44_100, 48_000, true)
        val output = ByteArray(4096)
        var frames = 0
        var remaining = 44_100
        while (remaining > 0) {
            val n = minOf(remaining, adapter.maxInputBytes(output.size) / 2)
            val input = pcm(*IntArray(n) { -15_000 })
            val size = adapter.convert(input, input.size, output)
            frames += size / 4
            for (i in 0 until size step 4) {
                assertEquals(-15_000, sample(output, i))
                assertEquals(-15_000, sample(output, i + 2))
            }
            remaining -= n
        }
        assertEquals(48_000, frames)
    }

    @Test fun resettingRouteDoesNotMixPreviousUntrustedSample() {
        val adapter = MicPcmAdapter(44_100, 48_000, false)
        val output = ByteArray(32)
        adapter.convert(pcm(32767, 32767), 4, output)
        adapter.reset()
        val count = adapter.convert(pcm(-32768, -32768), 4, output)
        for (i in 0 until count step 2) assertEquals(-32768, sample(output, i))
    }
}
