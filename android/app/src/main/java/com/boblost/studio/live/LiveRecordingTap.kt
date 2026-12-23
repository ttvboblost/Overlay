package com.boblost.studio.live

import android.content.Context
import android.media.MediaCodec
import android.media.MediaFormat
import android.os.Build
import androidx.annotation.RequiresApi
import com.pedro.library.base.recording.RecordController
import com.pedro.library.util.AndroidMuxerRecordController
import java.nio.ByteBuffer

/**
 * Receives the existing encoder's output without changing its recording/streaming flags.
 * The codec never waits for the filesystem. If the bounded queue saturates, the writer
 * finalizes the already queued prefix and the transmission keeps its own transport.
 */
@RequiresApi(Build.VERSION_CODES.Q)
internal class LiveRecordingTap(
    private val app: Context,
    private val changed: () -> Unit,
) : RecordController by AndroidMuxerRecordController() {
    private data class Sample(val video: Boolean, val bytes: ByteArray, val pts: Long, val flags: Int)
    private val lock = java.lang.Object()
    private val queue = ArrayDeque<Sample>()
    private var queuedBytes = 0
    private var video: MediaFormat? = null
    private var audio: MediaFormat? = null
    private var accepting = false
    private var keyframeQueued = false
    @Volatile var state = "unavailable"
        private set

    private fun idleFormatState() {
        if (state == "unavailable" && video != null && audio != null) {
            state = "idle"; changed()
        }
    }
    override fun setVideoFormat(videoFormat: MediaFormat) = synchronized(lock) {
        if (accepting && video != null) finishLocked()
        video = videoFormat
        idleFormatState()
    }
    override fun setAudioFormat(audioFormat: MediaFormat) = synchronized(lock) {
        if (accepting && audio != null) finishLocked()
        audio = audioFormat
        idleFormatState()
    }
    override fun resetFormats() {
        synchronized(lock) {
            finishLocked()
            video = null; audio = null
            if (state != "saving") { state = "unavailable"; changed() }
        }
    }

    fun start(): Boolean = synchronized(lock) {
        val vf = video ?: return false
        val af = audio ?: return false
        if (state !in setOf("idle", "saved", "failed")) return false
        state = "starting"
        accepting = true
        keyframeQueued = false
        try {
            Thread({ write(vf, af) }, "BobLive-MP4").apply { isDaemon = true }.start()
        } catch (_: Exception) {
            accepting = false
            state = "failed"
            changed()
            return false
        }
        changed()
        true
    }
    fun finish(): Boolean = synchronized(lock) { finishLocked() }
    private fun finishLocked(): Boolean {
        if (!accepting) return false
        accepting = false
        state = "saving"
        lock.notifyAll()
        changed()
        return true
    }

    override fun recordVideo(videoBuffer: ByteBuffer, videoInfo: MediaCodec.BufferInfo) =
        submit(true, videoBuffer, videoInfo)
    override fun recordAudio(audioBuffer: ByteBuffer, audioInfo: MediaCodec.BufferInfo) =
        submit(false, audioBuffer, audioInfo)

    private fun submit(isVideo: Boolean, buffer: ByteBuffer, info: MediaCodec.BufferInfo) {
        synchronized(lock) {
            if (!accepting || info.size <= 0 || info.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG != 0) return
            val keyframe = isVideo && info.flags and MediaCodec.BUFFER_FLAG_KEY_FRAME != 0
            if (!keyframeQueued && !keyframe) return
            if (queue.size >= 120 || info.size > MAX_QUEUE_BYTES - queuedBytes ||
                info.offset < 0 || info.offset > buffer.capacity() - info.size) {
                finishLocked()
                return
            }
            // Copy only while recording; never retain the codec-owned buffer after this callback.
            val data = try {
                ByteArray(info.size).also { bytes ->
                    buffer.duplicate().apply { clear(); position(info.offset); limit(info.offset + info.size); get(bytes) }
                }
            } catch (_: OutOfMemoryError) {
                finishLocked()
                return
            } catch (_: Exception) {
                finishLocked()
                return
            }
            keyframeQueued = true
            queue.addLast(Sample(isVideo, data, info.presentationTimeUs,
                info.flags and MediaCodec.BUFFER_FLAG_KEY_FRAME))
            queuedBytes += data.size
            lock.notifyAll()
        }
    }

    private fun next(): Sample? = synchronized(lock) {
        while (queue.isEmpty() && accepting) lock.wait()
        queue.removeFirstOrNull()?.also { queuedBytes -= it.bytes.size }
    }

    private fun write(vf: MediaFormat, af: MediaFormat) {
        var file: GalleryRecording? = null
        var muxer: android.media.MediaMuxer? = null
        var started = false
        var count = 0
        var healthy = true
        try {
            file = GalleryRecording.open(app)
            val target = file.openLiveMuxer().also { muxer = it }
            val v = target.addTrack(vf)
            val a = target.addTrack(af)
            val info = MediaCodec.BufferInfo()
            var origin = 0L
            var lastVideo = -1L
            var lastAudio = -1L
            while (true) {
                val sample = next() ?: break
                if (!started) {
                    origin = sample.pts
                    target.start()
                    started = true
                }
                val ts = sample.pts - origin
                if (ts < 0 || ts <= (if (sample.video) lastVideo else lastAudio)) continue
                info.set(0, sample.bytes.size, ts, sample.flags)
                target.writeSampleData(if (sample.video) v else a, ByteBuffer.wrap(sample.bytes), info)
                if (sample.video) {
                    lastVideo = ts
                    count++
                    synchronized(lock) {
                        if (state == "starting") { state = "recording"; changed() }
                    }
                } else lastAudio = ts
            }
        } catch (_: Exception) {
            healthy = false
        } finally {
            if (started && runCatching { muxer?.stop() }.isFailure) healthy = false
            runCatching { muxer?.release() }
            val saved = if (healthy && count > 0) file?.finish() == true else { file?.discard(); false }
            synchronized(lock) {
                accepting = false
                queue.clear()
                queuedBytes = 0
                state = if (video == null || audio == null) "unavailable" else if (saved) "saved" else "failed"
                changed()
            }
        }
    }

    private companion object { const val MAX_QUEUE_BYTES = 4 * 1024 * 1024 }
}
