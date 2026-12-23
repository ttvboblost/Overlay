package com.boblost.studio.live

import android.content.ContentResolver
import android.content.ContentValues
import android.content.Context
import android.media.MediaCodec
import android.media.MediaMetadataRetriever
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.os.ParcelFileDescriptor
import android.os.SystemClock
import android.provider.MediaStore
import androidx.annotation.RequiresApi
import com.pedro.library.base.recording.RecordController
import com.pedro.library.util.AndroidMuxerRecordController
import java.io.IOException
import java.nio.ByteBuffer
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/** Streams the single encoded MP4 straight to MediaStore. No upload, second encoder or copy. */
@RequiresApi(Build.VERSION_CODES.Q)
internal class GalleryRecording private constructor(
    private val context: Context,
    private val output: Uri,
    private val descriptor: ParcelFileDescriptor,
    val name: String,
) {
    private val resolver: ContentResolver get() = context.contentResolver

    fun muxer(): RecordController {
        val muxer = AndroidMuxerRecordController()
        // StreamBase only exposes a path entry point; forward it to the library's FD overload.
        return object : RecordController by muxer {
            private val videoClock = RecordingTrackClock()
            private var firstVideoUs: Long? = null

            @Synchronized
            override fun recordVideo(videoBuffer: ByteBuffer, videoInfo: MediaCodec.BufferInfo) {
                if (!isMediaSample(videoInfo) || !muxer.isRunning()) return
                if (firstVideoUs == null) {
                    if (videoInfo.flags and MediaCodec.BUFFER_FLAG_KEY_FRAME == 0) return
                    // Open the local timeline at the first decodable video frame.
                    // Audio delivered first can otherwise set the origin ahead of
                    // queued video and RootEncoder will clamp that video to 0.
                    firstVideoUs = videoInfo.presentationTimeUs
                }
                val timeUs = videoClock.presentationTimeUs(videoInfo.presentationTimeUs, SystemClock.elapsedRealtimeNanos() / 1_000L)
                muxer.recordVideo(videoBuffer, withClockOrigin(videoInfo, timeUs))
            }

            @Synchronized
            override fun recordAudio(audioBuffer: ByteBuffer, audioInfo: MediaCodec.BufferInfo) {
                val startUs = firstVideoUs ?: return
                if (!isMediaSample(audioInfo) || audioInfo.presentationTimeUs < startUs) return
                // Discard pre-roll before the first picture. Spacing between AAC samples is unchanged.
                muxer.recordAudio(audioBuffer, withClockOrigin(audioInfo, audioInfo.presentationTimeUs))
            }

            private fun isMediaSample(info: MediaCodec.BufferInfo): Boolean =
                info.size > 0 && info.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG == 0

            private fun withClockOrigin(info: MediaCodec.BufferInfo, timeUs: Long): MediaCodec.BufferInfo {
                // RootEncoder 2.8.2 uses 0 as its unset recording origin. A first PTS
                // of 0 would cause the next packet to reset it and also land at 0.
                // Shift both tracks equally; the recorder removes this common offset.
                return MediaCodec.BufferInfo().apply { set(info.offset, info.size, timeUs + 1_000L, info.flags) }
            }

            override fun startRecord(path: String, listener: RecordController.Listener?, tracks: RecordController.RecordTracks) {
                muxer.startRecord(descriptor.fileDescriptor, listener, tracks)
            }
        }
    }

    fun openLiveMuxer() = android.media.MediaMuxer(descriptor.fileDescriptor, android.media.MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4)

    fun discard() {
        runCatching { descriptor.close() }
        runCatching { resolver.delete(output, null, null) }
    }

    /** Only expose a finalized, playable video. An incomplete start never leaves an empty gallery item. */
    fun finish(): Boolean {
        runCatching { descriptor.close() }
        val usable = runCatching {
            val retriever = MediaMetadataRetriever()
            try {
                retriever.setDataSource(context, output)
                retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_HAS_VIDEO) == "yes" &&
                    (retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)?.toLongOrNull() ?: 0L) > 0L
            } finally {
                retriever.release()
            }
        }.getOrDefault(false)
        if (!usable) {
            runCatching { resolver.delete(output, null, null) }
            return false
        }
        return runCatching {
            resolver.update(output, ContentValues().apply { put(MediaStore.Video.Media.IS_PENDING, 0) }, null, null) == 1
        }.getOrDefault(false)
    }

    companion object {
        fun open(context: Context): GalleryRecording {
            val app = context.applicationContext
            val resolver = app.contentResolver
            val name = "Bob-Lost-" + SimpleDateFormat("yyyyMMdd-HHmmss-SSS", Locale.ROOT).format(Date()) + ".mp4"
            val collection = MediaStore.Video.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)
            val output = resolver.insert(collection, ContentValues().apply {
                put(MediaStore.Video.Media.DISPLAY_NAME, name)
                put(MediaStore.Video.Media.MIME_TYPE, "video/mp4")
                put(MediaStore.Video.Media.RELATIVE_PATH, Environment.DIRECTORY_MOVIES + "/Bob Lost Studio")
                put(MediaStore.Video.Media.IS_PENDING, 1)
            }) ?: throw IOException("Não foi possível criar o vídeo na galeria.")
            try {
                val descriptor = resolver.openFileDescriptor(output, "rw") ?: throw IOException("Arquivo indisponível.")
                return GalleryRecording(app, output, descriptor, name)
            } catch (e: Exception) {
                runCatching { resolver.delete(output, null, null) }
                throw e
            }
        }
    }
}
