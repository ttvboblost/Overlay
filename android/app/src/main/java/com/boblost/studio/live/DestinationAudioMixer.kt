package com.boblost.studio.live

/** Synchronous PCM16LE buses. Consumers must treat the shared clean/VOD buffer as read-only. */
internal data class AudioBuses(val live: ByteArray, val clean: ByteArray) {
    val vod: ByteArray get() = clean
}

/** One instance per session, used on the capture thread after verification of the microphone route. */
internal class DestinationAudioMixer(sampleRate: Int, private val channels: Int) {
    init {
        require(sampleRate > 0)
        require(channels == 1 || channels == 2)
    }

    private val gameDucking = VoicePriorityMixer(sampleRate, channels)
    private val musicDucking = VoicePriorityMixer(sampleRate, channels)
    private val frameBytes = channels * 2

    /** Sources must use the same format and clock. An absent/partial source contributes silence. */
    fun mix(
        voice: ByteArray,
        game: ByteArray? = null,
        gameBytes: Int = game?.size ?: 0,
        call: ByteArray? = null,
        callBytes: Int = call?.size ?: 0,
        music: ByteArray? = null,
        musicBytes: Int = music?.size ?: 0,
        musicEnabled: Boolean = true,
    ): AudioBuses {
        require(voice.size % frameBytes == 0)
        val clean = voice.copyOf()
        if (game != null) gameDucking.mixInto(clean, game, gameBytes)
        if (call != null) {
            val end = alignedBytes(voice.size, call.size, callBytes)
            for (i in 0 until end step 2) {
                val local = sample(voice, i)
                val duckedGame = sample(clean, i) - local
                val voices = withHeadroom(local, sample(call, i))
                put(clean, i, withHeadroom(voices, duckedGame))
            }
        }

        val musicEnd = if (musicEnabled && music != null) alignedBytes(voice.size, music.size, musicBytes) else 0
        if (music == null || musicEnd == 0) return AudioBuses(clean, clean)
        val live = voice.copyOf()
        // The music gain uses a separate ducking state. It cannot affect call, game, or clean output.
        musicDucking.mixInto(live, music, musicEnd)
        for (i in 0 until musicEnd step 2) {
            val duckedMusic = sample(live, i) - sample(voice, i)
            put(live, i, withHeadroom(sample(clean, i), duckedMusic))
        }
        clean.copyInto(live, destinationOffset = musicEnd, startIndex = musicEnd)
        return AudioBuses(live, clean)
    }

    private fun alignedBytes(capacity: Int, inputSize: Int, count: Int): Int =
        minOf(capacity, inputSize, count).coerceAtLeast(0) / frameBytes * frameBytes

    private fun withHeadroom(base: Int, term: Int): Int =
        base + term.coerceIn(Short.MIN_VALUE.toInt() - base, Short.MAX_VALUE.toInt() - base)

    private fun sample(pcm: ByteArray, i: Int): Int =
        (pcm[i].toInt() and 255) or (pcm[i + 1].toInt() shl 8)

    private fun put(pcm: ByteArray, i: Int, value: Int) {
        pcm[i] = value.toByte()
        pcm[i + 1] = (value shr 8).toByte()
    }
}
