package com.boblost.studio.live

import android.annotation.SuppressLint
import android.content.Context
import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioDeviceInfo
import android.media.AudioPlaybackCaptureConfiguration
import android.media.AudioRecord
import android.media.MediaRecorder
import android.media.projection.MediaProjection
import android.media.audiofx.AcousticEchoCanceler
import android.media.audiofx.AudioEffect
import android.media.audiofx.NoiseSuppressor
import android.os.Build
import android.os.Process
import android.os.SystemClock
import android.util.Log
import com.pedro.common.TimeUtils
import com.pedro.encoder.Frame
import com.pedro.encoder.input.audio.GetMicrophoneData
import com.pedro.encoder.input.sources.audio.AudioSource

/** Captures only confirmed microphone frames. A route change does not restart the encoder. */
internal class RoutedMicrophoneAudioSource(
    private val inputs: AudioInputManager,
    private val projection: MediaProjection?,
    private val wiredLegacy: Boolean,
    private val purpose: String,
    private val gameOnly: Boolean = false,
    private val destinationAudio: (() -> ParallelTwitchAudio?)? = null,
    private val onFault: (String) -> Unit,
) : AudioSource() {
    @Volatile var micMuted = false
    // Each start has a distinct token so a finishing worker cannot feed a later session.
    @Volatile private var token: Any? = null
    private var worker: Thread? = null

    private fun analog(target: AudioInputManager.Input?) =
        target?.type == AudioDeviceInfo.TYPE_WIRED_HEADSET || target?.type == AudioDeviceInfo.TYPE_LINE_ANALOG

    override fun create(sampleRate: Int, isStereo: Boolean, echoCanceler: Boolean, noiseSuppressor: Boolean): Boolean {
        if (AudioRecord.getMinBufferSize(sampleRate, channelMask(isStereo), AudioFormat.ENCODING_PCM_16BIT) > 0) return true
        // A mono headset can be valid even when its stereo capture format cannot be opened.
        return projection == null && analog(inputs.selected(wiredLegacy)) &&
            listOf(sampleRate, 44_100).any {
                AudioRecord.getMinBufferSize(it, channelMask(false), AudioFormat.ENCODING_PCM_16BIT) > 0
            }
    }

    private fun channelMask(stereo: Boolean): Int =
        if (stereo) AudioFormat.CHANNEL_IN_STEREO else AudioFormat.CHANNEL_IN_MONO

    private data class OpenedMic(val record: AudioRecord, val plan: MicCapturePlan, val next: Int)

    @SuppressLint("MissingPermission")
    private fun openMic(target: AudioInputManager.Input, systemEffects: Boolean, first: Int): OpenedMic {
        val plans = MicCapturePlan.options(analog(target), sampleRate, isStereo, !systemEffects && inputs.supportsRaw())
        // Try other compatible AudioRecord configurations, NEVER another physical device.
        for (offset in plans.indices) {
            val index = (first + offset) % plans.size
            val plan = plans[index]
            val source = when (plan.source) {
                MicCapturePlan.Source.RAW -> MediaRecorder.AudioSource.UNPROCESSED
                MicCapturePlan.Source.MIC -> MediaRecorder.AudioSource.MIC
                MicCapturePlan.Source.CAMCORDER -> MediaRecorder.AudioSource.CAMCORDER
            }
            val mask = channelMask(plan.stereo)
            val minimum = AudioRecord.getMinBufferSize(plan.rate, mask, AudioFormat.ENCODING_PCM_16BIT)
            if (minimum <= 0) continue
            val format = AudioFormat.Builder().setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                .setSampleRate(plan.rate).setChannelMask(mask).build()
            val buffer = maxOf(minimum, 1024 * (if (plan.stereo) 4 else 2) * 4)
            var record: AudioRecord? = null
            try {
                val candidate = AudioRecord.Builder().setAudioSource(source).setAudioFormat(format)
                    .setBufferSizeInBytes(buffer).build()
                record = candidate
                check(candidate.state == AudioRecord.STATE_INITIALIZED && candidate.setPreferredDevice(target.info))
                check(inputs.selected(wiredLegacy)?.id == target.id)
                candidate.startRecording()
                check(candidate.recordingState == AudioRecord.RECORDSTATE_RECORDING)
                Log.i(AudioInputManager.TAG, "$purpose capture source=${plan.source} rate=${plan.rate} channels=${if (plan.stereo) 2 else 1} preferredDevice.id=${target.id}")
                return OpenedMic(candidate, plan, if (analog(target)) MicCapturePlan.next(index, plans.size) else 0)
            } catch (e: RuntimeException) {
                Log.w(AudioInputManager.TAG, "$purpose capture rejected source=${plan.source} rate=${plan.rate} stereo=${plan.stereo} preferredDevice.id=${target.id}: ${e.javaClass.simpleName}")
                close(record)
            }
        }
        error("O Android não abriu a entrada selecionada.")
    }

    private fun close(record: AudioRecord?) {
        if (record == null) return
        runCatching { record.stop() }
        runCatching { record.release() }
    }

    @SuppressLint("MissingPermission")
    override fun start(getMicrophoneData: GetMicrophoneData) {
        if (token != null) return
        val owner = Any()
        val mask = channelMask(isStereo)
        val format = AudioFormat.Builder().setEncoding(AudioFormat.ENCODING_PCM_16BIT)
            .setSampleRate(sampleRate).setChannelMask(mask).build()
        val bytesPerFrame = if (isStereo) 4 else 2
        val chunkBytes = 1024 * bytesPerFrame
        val buffer = maxOf(AudioRecord.getMinBufferSize(sampleRate, mask, AudioFormat.ENCODING_PCM_16BIT), chunkBytes * 4)
        token = owner
        inputs.capture(owner, "starting")
        worker = Thread({
            runCatching { Process.setThreadPriority(Process.THREAD_PRIORITY_AUDIO) }
            val pcm = ByteArray(chunkBytes)
            val gamePcm = ByteArray(chunkBytes)
            val micPcm = ByteArray(chunkBytes)
            var adapter: MicPcmAdapter? = null
            var nextPlan = 0
            var target: AudioInputManager.Input? = null
            var mic: AudioRecord? = null
            var playback: AudioRecord? = null
            var sco: AutoCloseable? = null
            var retryAt = 0L
            var timeWithoutRoute = 0L
            var lastRouteId: Int? = null
            var confirmed = false
            var receivedAt = SystemClock.elapsedRealtime()
            var reportedInitial = false
            val voice = NativeVoiceProcessor(sampleRate, bytesPerFrame / 2)
            val voicePriority = projection?.let { VoicePriorityMixer(sampleRate, bytesPerFrame / 2) }
            var effectConfig = false to false
            var echo: AcousticEchoCanceler? = null
            var noise: NoiseSuppressor? = null
            var meterAt = 0L
            var meterPeak = 0

            fun releaseEffects() {
                runCatching { echo?.release() }
                runCatching { noise?.release() }
                echo = null
                noise = null
                inputs.effects(owner, echo = false, noise = false)
            }
            fun enable(effect: AudioEffect?): Boolean = effect != null && runCatching {
                effect.setEnabled(true) == AudioEffect.SUCCESS && effect.enabled
            }.getOrDefault(false)

            try {
                if (projection != null && Build.VERSION.SDK_INT >= 29) {
                    val record = buildPlayback(projection, format, buffer)
                    playback = record
                    record.startRecording()
                    check(record.recordingState == AudioRecord.RECORDSTATE_RECORDING)
                }
                while (token === owner) {
                    val started = SystemClock.elapsedRealtime()
                    val selection = inputs.selected(wiredLegacy)
                    val settings = inputs.voice
                    val requestedEffects = settings.echoCancellation to settings.noiseSuppression
                    if (target?.id != selection?.id || effectConfig != requestedEffects) {
                        effectConfig = requestedEffects
                        releaseEffects()
                        voice.reset()
                        close(mic); mic = null
                        runCatching { sco?.close() }; sco = null
                        target = selection
                        adapter = null
                        nextPlan = 0
                        lastRouteId = null
                        confirmed = false
                        retryAt = 0L
                        receivedAt = started
                        timeWithoutRoute = started
                        inputs.capture(owner, "waiting")
                    }
                    if (!reportedInitial) {
                        Log.i(AudioInputManager.TAG, "$purpose start preferredDevice.id=${selection?.id}")
                        reportedInitial = true
                    }
                    if (selection != null && mic == null && started >= retryAt) {
                        try {
                            sco = inputs.openSco(selection)
                            val attempt = openMic(selection, effectConfig.first || effectConfig.second, nextPlan)
                            val opened = attempt.record
                            nextPlan = attempt.next
                            adapter = if (!attempt.plan.stereo && (isStereo || attempt.plan.rate != sampleRate))
                                MicPcmAdapter(attempt.plan.rate, sampleRate, isStereo) else null
                            mic = opened
                            if (effectConfig.first) echo = runCatching { AcousticEchoCanceler.create(opened.audioSessionId) }.getOrNull()
                            if (effectConfig.second) noise = runCatching { NoiseSuppressor.create(opened.audioSessionId) }.getOrNull()
                            inputs.effects(owner, enable(echo), enable(noise))
                            val actual = opened.routedDevice
                            Log.i(AudioInputManager.TAG, "$purpose preferredDevice.id=${selection.id} routedDevice.id=${actual?.id} type=${actual?.type}")
                            timeWithoutRoute = started
                            receivedAt = started
                        } catch (e: RuntimeException) {
                            Log.w(AudioInputManager.TAG, "$purpose não abriu preferredDevice.id=${selection.id}", e)
                            runCatching { sco?.close() }; sco = null
                            retryAt = started + 1500L
                            inputs.capture(owner, "unavailable")
                        }
                    }
                    val current = mic
                    val before = current?.routedDevice
                    // Do not pull PCM from a route that Android already switched away from.
                    val selectedRoute = selection != null && before?.id == selection.id && before.type == selection.type
                    val stamp = TimeUtils.getCurrentTimeMicro()
                    val conversion = adapter
                    val count = if (!selectedRoute) 0 else if (conversion == null) {
                        current.read(pcm, 0, pcm.size, AudioRecord.READ_NON_BLOCKING)
                    } else {
                        val read = current.read(micPcm, 0, conversion.maxInputBytes(pcm.size), AudioRecord.READ_NON_BLOCKING)
                        if (read > 0) conversion.convert(micPcm, read, pcm) else read
                    }
                    val actual = current?.routedDevice
                    if (actual?.id != lastRouteId) {
                        Log.i(AudioInputManager.TAG, "$purpose preferredDevice.id=${selection?.id} routedDevice.id=${actual?.id} type=${actual?.type}")
                        lastRouteId = actual?.id
                    }
                    val matches = selectedRoute && actual?.type == selection.type &&
                        AudioInputPolicy.routeMatches(selection.id, before.id, actual.id, inputs.selected(wiredLegacy)?.id)
                    if (!matches) conversion?.reset()
                    if (count >= bytesPerFrame) receivedAt = started
                    if (matches) timeWithoutRoute = started
                    if (current != null && (count < 0 || started - receivedAt > 1500L || started - timeWithoutRoute > 2600L)) {
                        Log.w(AudioInputManager.TAG, "$purpose capture retry preferredDevice.id=${selection?.id} routedDevice.id=${actual?.id} readBytes=$count nextFormat=$nextPlan")
                        releaseEffects()
                        voice.reset()
                        adapter = null
                        close(current); mic = null
                        runCatching { sco?.close() }; sco = null
                        retryAt = started + 1500L
                        confirmed = false
                        inputs.capture(owner, "unavailable")
                    }
                    // Never pass the first block buffered while a route was being established.
                    val trusted = matches && confirmed && count >= bytesPerFrame && mic != null
                    if (!trusted) conversion?.reset()
                    confirmed = matches && mic != null
                    if (confirmed) inputs.capture(owner, "routed", actual)
                    else if (mic != null || selection == null) inputs.capture(owner, "waiting")
                    if (confirmed && count in 0 until bytesPerFrame) {
                        Thread.sleep(4)
                        continue
                    }
                    val length = if (trusted) count - (count % bytesPerFrame) else chunkBytes
                    val frame = if (trusted && !micMuted) pcm.copyOf(length) else ByteArray(length)
                    // Game sound is a distinct recorder and only enters the final stream mix when requested.
                    val gameCount = playback?.read(gamePcm, 0, length, AudioRecord.READ_NON_BLOCKING) ?: 0
                    if (gameCount < 0) error("O Android interrompeu a captura do som do jogo.")
                    // DSP never sees game audio. Recheck the microphone route after processing.
                    val processedPeak = if (trusted && !micMuted) voice.process(frame, settings) else 0
                    if (trusted && (inputs.selected(wiredLegacy)?.id != selection.id ||
                            current.routedDevice?.let { it.id == selection.id && it.type == selection.type } != true)) {
                        frame.fill(0)
                        conversion?.reset()
                        confirmed = false
                        inputs.capture(owner, "waiting")
                    }
                    if (confirmed && trusted && !micMuted) meterPeak = maxOf(meterPeak, processedPeak)
                    else { voice.reset(); meterPeak = 0 }
                    if (started >= meterAt) {
                        inputs.meter(owner, meterPeak)
                        meterAt = started + 125L
                        meterPeak = 0
                    }
                    if (token !== owner) break
                    val multi=destinationAudio?.invoke()
                    if (multi!=null && !multi.pcmAllowed) { Thread.sleep(4); continue }
                    val clean = multi?.consume(frame,
                        gamePcm.takeIf { playback!=null },gameCount,trusted && confirmed && selection.priority==0,stamp,isStereo)
                    if (clean == null) voicePriority?.mixInto(frame, gamePcm, gameCount)
                    val output=clean ?: frame
                    getMicrophoneData.inputPCMData(Frame(output, 0, output.size, stamp))
                    if (!trusted) {
                        val sleep = (length / bytesPerFrame * 1000L / sampleRate) -
                            (SystemClock.elapsedRealtime() - started)
                        if (sleep > 0) Thread.sleep(sleep)
                    }
                }
            } catch (e: Exception) {
                if (token === owner) onFault(e.message ?: "A captura de áudio foi interrompida.")
            } finally {
                releaseEffects()
                close(mic); close(playback)
                runCatching { sco?.close() }
                inputs.capture(owner, "idle")
            }
        }, "Studio-routed-audio").also { it.start() }
    }

    @androidx.annotation.RequiresApi(Build.VERSION_CODES.Q)
    @SuppressLint("MissingPermission")
    private fun buildPlayback(token: MediaProjection, format: AudioFormat, buffer: Int): AudioRecord {
        val config = AudioPlaybackCaptureConfiguration.Builder(token)
            .addMatchingUsage(AudioAttributes.USAGE_GAME)
            .apply {
                if (!gameOnly) {
                    addMatchingUsage(AudioAttributes.USAGE_MEDIA)
                    addMatchingUsage(AudioAttributes.USAGE_UNKNOWN)
                }
            }.build()
        return AudioRecord.Builder().setAudioPlaybackCaptureConfig(config).setAudioFormat(format)
            .setBufferSizeInBytes(buffer).build()
    }

    override fun stop() {
        token = null
        val old = worker
        worker = null
        old?.interrupt()
        if (old != null && old !== Thread.currentThread()) runCatching { old.join(400L) }
    }

    override fun release() = stop()
    override fun isRunning(): Boolean = token != null
}
