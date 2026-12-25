package com.boblost.studio.live

import com.pedro.encoder.Frame
import com.pedro.encoder.input.audio.GetMicrophoneData
import com.pedro.encoder.input.sources.audio.AudioSource

/** Samples the same PCM sent to AAC, without copying or uploading any sound. */
internal class MeteredAudioSource(val input: AudioSource, private val onLevel: (Int) -> Unit) : AudioSource() {
    override fun create(sampleRate: Int, isStereo: Boolean, echoCanceler: Boolean, noiseSuppressor: Boolean): Boolean =
        input.init(sampleRate, isStereo, echoCanceler, noiseSuppressor)

    override fun start(getMicrophoneData: GetMicrophoneData) {
        input.start(object : GetMicrophoneData {
            override fun inputPCMData(frame: Frame) {
                val bytes = frame.buffer
                val first = frame.offset.coerceIn(0, bytes.size)
                val limit = first + frame.size.coerceIn(0, bytes.size - first)
                var peak = 0
                var i = first
                // Sample one stereo frame out of every four. No allocation on the audio thread.
                while (i + 1 < limit) {
                    val left = kotlin.math.abs((bytes[i + 1].toInt() shl 8) or (bytes[i].toInt() and 255))
                    val right = if (i + 3 < limit)
                        kotlin.math.abs((bytes[i + 3].toInt() shl 8) or (bytes[i + 2].toInt() and 255)) else 0
                    peak = maxOf(peak, left, right)
                    i += 16
                }
                onLevel((peak * 100 + 16_384) / 32_768)
                getMicrophoneData.inputPCMData(frame)
            }
        })
    }

    override fun stop() = input.stop()
    override fun isRunning() = input.isRunning()
    override fun release() = input.release()
}
