package com.boblost.studio.live

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class DestinationAudioMixerTest {
    private fun pcm(vararg samples: Int): ByteArray = ByteArray(samples.size * 2).also { bytes ->
        samples.forEachIndexed { i, value ->
            bytes[2 * i] = value.toByte()
            bytes[2 * i + 1] = (value shr 8).toByte()
        }
    }
    private fun sample(bytes: ByteArray, i: Int): Int =
        (bytes[2 * i].toInt() and 255) or (bytes[2 * i + 1].toInt() shl 8)

    @Test fun musicRoutesOnlyToLiveAndMuteLeavesCallAlone() {
        val mixer = DestinationAudioMixer(48000, 1)
        val local = pcm(100, -100)
        val game = pcm(1000, -1000)
        val call = pcm(260, -280)
        val music = pcm(2000, -2400)
        val on = mixer.mix(local, game = game, call = call, music = music)
        assertArrayEquals(pcm(860, -880), on.clean)
        assertArrayEquals(on.clean, on.vod)
        assertArrayEquals(pcm(1860, -2080), on.live)
        val off = mixer.mix(local, game = game, call = call, music = music, musicEnabled = false)
        assertArrayEquals(on.clean, off.clean)
        assertArrayEquals(off.clean, off.live)
        assertArrayEquals(pcm(100, -100), local)
        assertArrayEquals(pcm(260, -280), call)
    }
    @Test fun stereoOverflowCannotWrapOrChangeTheCleanBus() {
        val mixer = DestinationAudioMixer(48000, 2)
        val local = pcm(32000, -32000, 100, -200)
        val call = pcm(2000, -2000, 200, -500)
        val music = pcm(32767, -32768, 30000, -30000)
        val withMusic = mixer.mix(local, call = call, music = music)
        assertArrayEquals(pcm(32767, -32768, 300, -700), withMusic.clean)
        assertEquals(32767, sample(withMusic.live, 0))
        assertEquals(-32768, sample(withMusic.live, 1))
        assertTrue(sample(withMusic.live, 2) > sample(withMusic.clean, 2))
        assertTrue(sample(withMusic.live, 3) < sample(withMusic.clean, 3))
        assertArrayEquals(withMusic.clean,mixer.mix(local, call=call, music=music,musicEnabled=false).live)
    }
    @Test fun losingVoiceKeepsCallAndGameAndIgnoresIncompleteStereoFrames() {
        val mixer = DestinationAudioMixer(48000, 2)
        val buses = mixer.mix(
            pcm(0, 0, 0, 0), game = pcm(2000, -1000, 1800), gameBytes = 6,
            call = pcm(500, -250, 1500, -500), music = pcm(1000, 900), musicBytes = 3,
        )
        assertArrayEquals(pcm(1500, -750, 1500, -500), buses.clean)
        assertArrayEquals(buses.clean, buses.live)
    }
    @Test fun gameMatchesExistingPathAndMusicHasIndependentDucking() {
        val ref = VoicePriorityMixer(48000, 1)
        val mixer = DestinationAudioMixer(48000, 1)
        val silent = ByteArray(960)
        val local = pcm(*IntArray(480) { 2000 })
        val game = pcm(*IntArray(480) { 10000 })
        val music = pcm(*IntArray(480) { 16000 })
        for ((index, voice) in listOf(silent, local, local, silent).withIndex()) {
            val expectedClean = voice.copyOf().also { ref.mixInto(it, game, game.size) }
            val result = mixer.mix(voice, game=game, music=music, musicEnabled=index != 2)
            assertArrayEquals(expectedClean, result.clean)
            if (index == 1) assertTrue(sample(result.live,479)-sample(result.clean,479) <= 1000)
            if (index == 2) assertArrayEquals(result.clean, result.live)
        }
    }
    @Test fun physicalMixAlreadyInsideVoiceCannotBeSeparatedByTheMusicSwitch() {
        val mixer = DestinationAudioMixer(48000,1)
        val physicalUsb = pcm(400, -500)
        val dedicatedMusic = pcm(1000,-1200)
        val cut=mixer.mix(physicalUsb,music=dedicatedMusic,musicEnabled=false)
        assertArrayEquals(physicalUsb,cut.live)
        assertArrayEquals(physicalUsb,cut.vod)
    }
}
