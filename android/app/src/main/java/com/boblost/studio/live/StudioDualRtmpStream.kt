package com.boblost.studio.live

import android.content.Context
import android.media.MediaCodec
import com.pedro.common.AudioCodec
import com.pedro.common.ConnectChecker
import com.pedro.common.VideoCodec
import com.pedro.encoder.input.sources.audio.AudioSource
import com.pedro.encoder.input.sources.video.VideoSource
import com.pedro.library.base.StreamBase
import com.pedro.library.util.streamclient.RtmpStreamClient
import com.pedro.library.util.streamclient.StreamClientListener
import com.pedro.rtmp.rtmp.RtmpClient
import java.nio.ByteBuffer

/**
 * RootEncoder 2.8.2 StreamBase owns one GL compositor, one video encoder and one audio encoder.
 * Each RtmpClient only has its own transport, bounded queue and reconnect lifecycle.
 * No independent camera, MediaProjection or encoder is created for the second destination.
 */
internal class StudioDualRtmpStream(
    context: Context,
    video: VideoSource,
    audio: AudioSource,
    private val ingests: Map<String, String>,
    checkerFor: (String) -> ConnectChecker,
) : StreamBase(context, video, audio) {
    init { require(ingests.size in 1..MAX_LIVE_OUTPUTS) }
    private val twitchTargets = ingests.filterValues(::isDirectTwitchVodIngest).keys
    private val disconnected = java.util.concurrent.ConcurrentHashMap.newKeySet<String>()
    @Volatile var destinationAudio: ParallelTwitchAudio? = null
        private set


    fun configureDestinationAudio(secondary: ParallelTwitchAudio, stereo: Boolean) {
        check(!isStreaming && destinationAudio == null)
        check(twitchTargets.isNotEmpty())
        // MPEG-4 AAC-LC at 48 kHz; same sample rate/layout used by StreamBase.
        twitchTargets.forEach { sockets.getValue(it).configureSecondaryAac(byteArrayOf(0x11,if (stereo) 0x90.toByte() else 0x88.toByte())) }
        destinationAudio=secondary
    }

    fun clearDestinationAudio() {
        check(!isStreaming)
        destinationAudio?.close()
        destinationAudio=null
    }

    fun canIncludeTwitchMusic(): Boolean = (twitchTargets - disconnected).let { active ->
        active.isNotEmpty() && active.all { sockets.getValue(it).let { socket ->
            socket.hasRecentSecondaryAac() && !socket.hasCongestion(20f)
        } }
    }

    fun sendTwitchLiveAac(buffer: ByteBuffer, info: MediaCodec.BufferInfo) {
        if (destinationAudio != null && info.size > 0)
            twitchTargets.forEach { if (it !in disconnected) sockets.getValue(it).sendAudio(buffer.duplicate(),info) }
    }

    private val sockets = ingests.keys.associateWith { RtmpClient(checkerFor(it)) }
    private val listener = object : StreamClientListener {
        override fun onRequestKeyframe() { requestKeyframe() }
    }
    val outputs = sockets.mapValues { (_, socket) -> RtmpStreamClient(socket, listener) }

    override fun getStreamClient(): RtmpStreamClient =
        error("Multistream clients are selected by destination")

    override fun startStreamImp(endPoint: String) {
        // Only URLs explicitly resolved for this authenticated live are used.
        val size = getVideoResolution()
        sockets.forEach { (name, socket) ->
            socket.setVideoResolution(size.width, size.height)
            socket.setFps(getVideoFps())
            socket.connect(ingests.getValue(name))
        }
    }

    override fun stopStreamImp() {
        sockets.keys.forEach { name -> runCatching { disconnectOutput(name) } }
        destinationAudio?.close()
    }

    fun disconnectOutput(name: String) {
        val socket = sockets[name] ?: return
        if (disconnected.add(name)) socket.disconnect()
    }

    override fun onAudioInfoImp(sampleRate: Int, isStereo: Boolean) {
        sockets.values.forEach { it.setAudioInfo(sampleRate, isStereo) }
    }

    override fun setVideoCodecImp(codec: VideoCodec) {
        sockets.values.forEach { it.setVideoCodec(codec) }
    }

    override fun setAudioCodecImp(codec: AudioCodec) {
        sockets.values.forEach { it.setAudioCodec(codec) }
    }

    override fun onVideoInfoImp(sps: ByteBuffer, pps: ByteBuffer?, vps: ByteBuffer?) {
        sockets.values.forEach { it.setVideoInfo(sps.duplicate(), pps?.duplicate(), vps?.duplicate()) }
    }

    override fun getVideoDataImp(videoBuffer: ByteBuffer, info: MediaCodec.BufferInfo) {
        sockets.values.forEach { it.sendVideo(videoBuffer.duplicate(), info) }
    }

    override fun getAudioDataImp(audioBuffer: ByteBuffer, info: MediaCodec.BufferInfo) {
        val advanced = destinationAudio
        if (advanced == null) {
            sockets.values.forEach { it.sendAudio(audioBuffer.duplicate(), info) }
            return
        }
        advanced.noteCleanAac(info.presentationTimeUs)
        sockets.forEach { (name,socket) ->
            if (name !in disconnected) {
                if (name in twitchTargets) socket.sendSecondaryAac(audioBuffer.duplicate(), info)
                else socket.sendAudio(audioBuffer.duplicate(), info)
            }
        }
    }
}
