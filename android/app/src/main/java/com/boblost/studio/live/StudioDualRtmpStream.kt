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
    init { require(ingests.keys == setOf("youtube", "twitch") || ingests.keys == setOf("twitch")) }
    @Volatile var destinationAudio: ParallelTwitchAudio? = null
        private set
    @Volatile private var twitchAcceptsAudio = true

    fun configureDestinationAudio(secondary: ParallelTwitchAudio, stereo: Boolean) {
        check(!isStreaming && destinationAudio == null)
        check(ingests.getValue("twitch").startsWith("rtmps://",ignoreCase=true))
        // MPEG-4 AAC-LC at 48 kHz; same sample rate/layout used by StreamBase.
        sockets.getValue("twitch").configureSecondaryAac(byteArrayOf(0x11,if (stereo) 0x90.toByte() else 0x88.toByte()))
        destinationAudio=secondary
    }

    fun clearDestinationAudio() {
        check(!isStreaming)
        destinationAudio?.close()
        destinationAudio=null
    }

    fun canIncludeTwitchMusic(): Boolean = twitchAcceptsAudio &&
        sockets.getValue("twitch").let { it.hasRecentSecondaryAac() && !it.hasCongestion(20f) }

    fun sendTwitchLiveAac(buffer: ByteBuffer, info: MediaCodec.BufferInfo) {
        if(destinationAudio!=null && twitchAcceptsAudio && info.size>0) sockets.getValue("twitch").sendAudio(buffer.duplicate(),info)
    }

    private val sockets = ingests.keys.associateWith { RtmpClient(checkerFor(it)) }
    private val listener = object : StreamClientListener {
        override fun onRequestKeyframe() { requestKeyframe() }
    }
    private val stopped = mutableSetOf<String>() // UI thread; each client is closed once.
    val outputs = sockets.mapValues { (_, socket) -> RtmpStreamClient(socket, listener) }

    override fun getStreamClient(): RtmpStreamClient =
        error("Multistream clients are selected by destination")

    override fun startStreamImp(endPoint: String) {
        // Only the RTMPS URLs explicitly resolved for this authenticated live are used.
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
        if (name == "twitch") twitchAcceptsAudio=false
        if (stopped.add(name)) socket.disconnect()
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
        sockets["youtube"]?.sendAudio(audioBuffer.duplicate(), info)
        if (twitchAcceptsAudio) sockets.getValue("twitch").sendSecondaryAac(audioBuffer.duplicate(), info)
    }
}
