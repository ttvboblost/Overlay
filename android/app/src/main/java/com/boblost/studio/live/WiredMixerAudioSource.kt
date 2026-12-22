package com.boblost.studio.live

import android.annotation.SuppressLint
import android.content.Context
import android.media.AudioAttributes
import android.media.AudioDeviceInfo
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioPlaybackCaptureConfiguration
import android.media.AudioRecord
import android.media.MediaRecorder
import android.media.projection.MediaProjection
import android.os.Build
import android.os.Process
import android.os.SystemClock
import com.pedro.common.TimeUtils
import com.pedro.encoder.Frame
import com.pedro.encoder.input.audio.GetMicrophoneData
import com.pedro.encoder.input.sources.audio.AudioSource

/** Strict wired input, selected by the user. Never feeds audio from a rerouted microphone. */
internal class WiredMixerAudioSource(
    private val context: Context,
    private val projection: MediaProjection?,
    private val onFault: (String) -> Unit,
) : AudioSource() {
    companion object {
        const val NOT_FOUND = "O Android não reconheceu uma entrada P2 da mesa V8. Confira a conexão e tente de novo."
        private const val CAPTURE_ERROR = "Não foi possível captar a mesa V8. O microfone interno não foi usado."
        private const val ROUTE_LOST = "A entrada da mesa V8 não está ativa. O microfone interno não foi usado."

        fun device(context: Context): AudioDeviceInfo? = context.getSystemService(AudioManager::class.java)
            ?.getDevices(AudioManager.GET_DEVICES_INPUTS)?.firstOrNull {
                it.isSource && (it.type == AudioDeviceInfo.TYPE_WIRED_HEADSET || it.type == AudioDeviceInfo.TYPE_LINE_ANALOG)
            }

        internal fun mixSample(mic: Int, game: Int): Int =
            (mic + game).coerceIn(Short.MIN_VALUE.toInt(), Short.MAX_VALUE.toInt())
    }

    @Volatile var micMuted = false
    @Volatile private var running = false
    private var mic: AudioRecord? = null
    private var game: AudioRecord? = null
    private var worker: Thread? = null

    override fun create(sampleRate: Int, isStereo: Boolean, echoCanceler: Boolean, noiseSuppressor: Boolean): Boolean =
        AudioRecord.getMinBufferSize(sampleRate, channelMask(isStereo), AudioFormat.ENCODING_PCM_16BIT) > 0

    private fun channelMask(stereo: Boolean): Int =
        if (stereo) AudioFormat.CHANNEL_IN_STEREO else AudioFormat.CHANNEL_IN_MONO

    // The foreground capture flow requests RECORD_AUDIO before constructing this source.
    @SuppressLint("MissingPermission")
    override fun start(getMicrophoneData: GetMicrophoneData) {
        if (running) return
        val selected = device(context) ?: throw IllegalStateException(NOT_FOUND)
        val mask = channelMask(isStereo)
        val format = AudioFormat.Builder().setEncoding(AudioFormat.ENCODING_PCM_16BIT)
            .setSampleRate(sampleRate).setChannelMask(mask).build()
        val chunkBytes = 1024 * (if (isStereo) 4 else 2)
        val buffer = maxOf(AudioRecord.getMinBufferSize(sampleRate, mask, AudioFormat.ENCODING_PCM_16BIT), chunkBytes * 4)
        try {
            val input = AudioRecord.Builder().setAudioSource(MediaRecorder.AudioSource.MIC)
                .setAudioFormat(format).setBufferSizeInBytes(buffer).build().also { mic = it }
            check(input.state == AudioRecord.STATE_INITIALIZED && input.setPreferredDevice(selected)) { CAPTURE_ERROR }
            val playback = projection?.let { token ->
                if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) throw IllegalStateException(CAPTURE_ERROR)
                buildPlayback(token, format, buffer).also { game = it }
            }
            input.startRecording()
            check(input.recordingState == AudioRecord.RECORDSTATE_RECORDING) { CAPTURE_ERROR }
            playback?.startRecording()
            check(playback == null || playback.recordingState == AudioRecord.RECORDSTATE_RECORDING) { CAPTURE_ERROR }
            running = true
            worker = Thread({
                runCatching { Process.setThreadPriority(Process.THREAD_PRIORITY_AUDIO) }
                val source = ByteArray(chunkBytes)
                val gameBytes = if (playback == null) null else ByteArray(chunkBytes)
                val initialDeadline = SystemClock.elapsedRealtime() + 450L
                var confirmed = false
                var starvedSince = -1L
                try {
                    while (running) {
                        val stamp = TimeUtils.getCurrentTimeMicro()
                        val count = input.read(source, 0, source.size, AudioRecord.READ_BLOCKING)
                        if (!running) break
                        if (count < 0) { onFault(CAPTURE_ERROR); break }
                        if (count == 0) {
                            val now = SystemClock.elapsedRealtime()
                            if (starvedSince < 0L) starvedSince = now
                            if (now - starvedSince >= 500L) { onFault(CAPTURE_ERROR); break }
                            Thread.sleep(10)
                            continue
                        }
                        starvedSince = -1L
                        // A successful setPreferredDevice() only records the preference.
                        // The real route must match on each read, even following a disconnect.
                        if (input.routedDevice?.id != selected.id) {
                            if (confirmed || SystemClock.elapsedRealtime() >= initialDeadline) {
                                onFault(ROUTE_LOST)
                                break
                            }
                            continue
                        }
                        confirmed = true
                        val length = count - (count % (if (isStereo) 4 else 2))
                        if (length == 0) continue
                        val gameCount = if (gameBytes == null || playback == null) 0
                            else playback.read(gameBytes, 0, length, AudioRecord.READ_NON_BLOCKING)
                        if (gameCount < 0) { onFault("O Android interrompeu a captura do som do jogo."); break }
                        val frame = source.copyOf(length)
                        val mute = micMuted
                        if (gameBytes != null || mute) {
                            var i = 0
                            while (i < length) {
                                val a = if (mute) 0 else (source[i].toInt() and 255) or (source[i + 1].toInt() shl 8)
                                val b = if (gameBytes != null && i + 1 < gameCount)
                                    (gameBytes[i].toInt() and 255) or (gameBytes[i + 1].toInt() shl 8) else 0
                                val mixed = mixSample(a, b)
                                frame[i] = mixed.toByte()
                                frame[i + 1] = (mixed shr 8).toByte()
                                i += 2
                            }
                        }
                        if (input.routedDevice?.id != selected.id) { onFault(ROUTE_LOST); break }
                        getMicrophoneData.inputPCMData(Frame(frame, 0, frame.size, stamp))
                    }
                } catch (_: Exception) {
                    if (running) onFault(CAPTURE_ERROR)
                }
            }, "Studio-V8-audio").also { it.start() }
        } catch (error: Exception) {
            stop()
            throw error
        }
    }

    @androidx.annotation.RequiresApi(Build.VERSION_CODES.Q)
    @SuppressLint("MissingPermission")
    private fun buildPlayback(token: MediaProjection, format: AudioFormat, buffer: Int): AudioRecord {
        val config = AudioPlaybackCaptureConfiguration.Builder(token)
            .addMatchingUsage(AudioAttributes.USAGE_GAME)
            .addMatchingUsage(AudioAttributes.USAGE_MEDIA)
            .addMatchingUsage(AudioAttributes.USAGE_UNKNOWN)
            .build()
        return AudioRecord.Builder().setAudioPlaybackCaptureConfig(config).setAudioFormat(format)
            .setBufferSizeInBytes(buffer).build()
    }

    override fun stop() {
        running = false
        val audio = listOfNotNull(mic, game)
        audio.forEach { runCatching { it.stop() } }
        val previous = worker
        worker = null
        if (previous != null && previous !== Thread.currentThread()) runCatching { previous.join(300L) }
        audio.forEach { runCatching { it.release() } }
        mic = null
        game = null
    }

    override fun release() = stop()
    override fun isRunning(): Boolean = running
}
