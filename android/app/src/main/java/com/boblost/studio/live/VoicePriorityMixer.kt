package com.boblost.studio.live

import kotlin.math.exp
import kotlin.math.sqrt

/** Mixes optional game capture beneath the processed, route-verified microphone. */
internal class VoicePriorityMixer(private val sampleRate: Int, private val channels: Int) {
    private var gameGain = GAME_IDLE_GAIN

    fun mixInto(voice: ByteArray, game: ByteArray, gameBytes: Int) {
        val frameBytes = channels * 2
        val bytes = minOf(voice.size, game.size, gameBytes).coerceAtLeast(0)
        val frames = bytes / frameBytes
        if (frames == 0) return
        val end = frames * frameBytes
        var voiceEnergy = 0L
        var gameEnergy = 0L
        for (i in 0 until end step 2) {
            val v = sample(voice, i)
            val g = sample(game, i)
            voiceEnergy += v.toLong() * v
            gameEnergy += g.toLong() * g
        }
        val minimumVoiceEnergy = VOICE_RMS_FLOOR.toLong() * VOICE_RMS_FLOOR * (end / 2)
        val target = if (voiceEnergy >= minimumVoiceEnergy && gameEnergy > 0) {
            minOf(GAME_IDLE_GAIN, VOICE_MARGIN * sqrt(voiceEnergy.toDouble() / gameEnergy))
        } else GAME_IDLE_GAIN

        // Bound the downward change per sample to avoid a click at block boundaries.
        // The full gain range can be traversed within 5 ms; release stays slower.
        val startGain = gameGain
        val attackStep = GAME_IDLE_GAIN / (sampleRate * ATTACK_SECONDS)
        val ducking = target < startGain
        val endGain = if (ducking) maxOf(target, startGain - attackStep * frames)
            else target + (startGain - target) * exp(-frames.toDouble() / (sampleRate * RELEASE_SECONDS))
        val releaseStep = (endGain - startGain) / frames
        for (frame in 0 until frames) {
            val gain = if (ducking) maxOf(target, startGain - attackStep * frame)
                else startGain + releaseStep * frame
            for (channel in 0 until channels) {
                val i = frame * frameBytes + channel * 2
                val v = sample(voice, i)
                val g = (sample(game, i) * gain).toInt()
                    .coerceIn(Short.MIN_VALUE.toInt() - v, Short.MAX_VALUE.toInt() - v)
                val mixed = v + g
                voice[i] = mixed.toByte()
                voice[i + 1] = (mixed shr 8).toByte()
            }
        }
        gameGain = endGain
    }

    private fun sample(pcm: ByteArray, i: Int): Int =
        (pcm[i].toInt() and 255) or (pcm[i + 1].toInt() shl 8)

    private companion object {
        const val GAME_IDLE_GAIN = 0.5 // About -6 dB in mic + game mode.
        const val VOICE_MARGIN = 0.5 // Game RMS at most half of active voice RMS.
        const val VOICE_RMS_FLOOR = 128 // Ignore near-silence below about -48 dBFS.
        const val ATTACK_SECONDS = 0.005
        const val RELEASE_SECONDS = 0.30
    }
}
