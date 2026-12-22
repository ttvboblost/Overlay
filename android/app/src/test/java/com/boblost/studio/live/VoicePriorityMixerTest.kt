package com.boblost.studio.live

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.nio.ByteBuffer
import java.nio.ByteOrder

class VoicePriorityMixerTest {
    private fun pcm(vararg samples: Int): ByteArray =
        ByteBuffer.allocate(samples.size * 2).order(ByteOrder.LITTLE_ENDIAN).apply {
            samples.forEach { putShort(it.toShort()) }
        }.array()

    private fun sample(data: ByteArray, index: Int = 0): Int =
        ByteBuffer.wrap(data).order(ByteOrder.LITTLE_ENDIAN).getShort(index * 2).toInt()

    @Test fun voiceBeatsLoudGameAfterAttackInBothStereoChannels() {
        val voice = pcm(*IntArray(960) { if (it % 2 == 0) 1000 else -1000 })
        val game = pcm(*IntArray(960) { if (it % 2 == 0) 24000 else -24000 })
        VoicePriorityMixer(48000, 2).mixInto(voice, game, game.size)
        for (i in 480..959) assertEquals(if (i % 2 == 0) 1500 else -1500, sample(voice, i))
    }

    @Test fun onsetDoesNotStepAcrossBlocksAndAttenuationSettlesWithinFiveMilliseconds() {
        val mixer = VoicePriorityMixer(48000, 1)
        val game = pcm(*IntArray(1024) { 16000 })
        val silence = ByteArray(game.size)
        mixer.mixInto(silence, game, game.size)
        val ramp = IntArray(1024) { it * 1000 / 1023 }
        val talking = pcm(*ramp)
        mixer.mixInto(talking, game, game.size)
        var previousGame = sample(silence, 1023)
        for (i in ramp.indices) {
            val gameOutput = sample(talking, i) - ramp[i]
            assertTrue("Game gain jumped at frame $i", kotlin.math.abs(gameOutput - previousGame) <= 35)
            previousGame = gameOutput
        }
        assertTrue(sample(talking, 240) - ramp[240] in 280..295)
    }

    @Test fun noGameDoesNotChangeVoiceAndMicSilenceDoesNotMuteGame() {
        val mixer = VoicePriorityMixer(48000, 1)
        val voice = pcm(2000, -4200)
        mixer.mixInto(voice, pcm(32000, -32000), 0)
        assertArrayEquals(pcm(2000, -4200), voice)
        val silent = pcm(0, 0)
        mixer.mixInto(silent, pcm(20000, -20000), 4)
        assertArrayEquals(pcm(10000, -10000), silent)
    }

    @Test fun gameComesBackGraduallyDuringSilence() {
        val mixer = VoicePriorityMixer(48000, 1)
        val game = pcm(*IntArray(960) { 16000 })
        val talking = pcm(*IntArray(960) { 2000 })
        mixer.mixInto(talking, game, game.size)
        val silence = ByteArray(game.size)
        mixer.mixInto(silence, game, game.size)
        assertEquals(1000, sample(silence))
        assertTrue(sample(silence, 959) in 1001..3000)
        repeat(80) { mixer.mixInto(ByteArray(game.size), game, game.size) }
        val recovered = ByteArray(game.size)
        mixer.mixInto(recovered, game, game.size)
        assertTrue(sample(recovered) in 7900..8000)
    }

    @Test fun insufficientHeadroomLimitsOnlyGameAndIgnoresIncompleteStereoFrames() {
        val voice = pcm(32760, -32760, 1000, -1000)
        val game = pcm(32000, -32000, 32000, -32000)
        VoicePriorityMixer(48000, 2).mixInto(voice, game, 6)
        assertArrayEquals(pcm(32767, -32768, 1000, -1000), voice)
    }
}
