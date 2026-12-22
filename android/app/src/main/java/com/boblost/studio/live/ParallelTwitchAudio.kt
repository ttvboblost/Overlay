package com.boblost.studio.live

import android.content.Context
import android.media.MediaCodec
import android.media.MediaFormat
import android.net.Uri
import android.util.Log
import com.pedro.common.TimeUtils
import com.pedro.encoder.Frame
import com.pedro.encoder.CodecErrorCallback
import com.pedro.encoder.utils.CodecUtil
import com.pedro.encoder.audio.AudioEncoder
import com.pedro.encoder.audio.GetAudioData
import java.nio.ByteBuffer
import java.util.concurrent.atomic.AtomicLong

/** Sends only the dedicated Twitch primary AAC. The stock encoder always receives clean PCM. */
internal class ParallelTwitchAudio(
    private val context:Context,
    private val musicUri:Uri?,
    channels:Int,
    private val readyForMusic:()->Boolean,
    private val send:(ByteBuffer,MediaCodec.BufferInfo)->Unit,
    private val onFailure:()->Unit,
) {
    private val firstClean=AtomicLong(-1)
    private val firstLive=AtomicLong(-1)
    private val mixer=DestinationAudioMixer(48_000,channels)
    private val musicBytes=ByteArray(4096)
    @Volatile private var file:NativeMusicPcm?=null
    @Volatile private var running=false
    @Volatile var pcmAllowed=false
    @Volatile private var everConfirmedUsb=false
    @Volatile private var lastUsb=false
    @Volatile var musicCut=false
        private set
    @Volatile var musicOnWire=false
        private set
    val voiceViaUsb: Boolean get()=lastUsb

    private val encoder=AudioEncoder(object:GetAudioData {
        override fun onAudioFormat(mediaFormat:MediaFormat) = Unit
        override fun getAudioData(audioBuffer:ByteBuffer, info:MediaCodec.BufferInfo) {
            if (!running || info.size<=0) return
            firstLive.compareAndSet(-1,info.presentationTimeUs)
            val clean=firstClean.get()
            if(clean<0) return
            val first=firstLive.get()
            val ts=clean+(info.presentationTimeUs-first)
            if(ts<0) return
            val fixed=MediaCodec.BufferInfo().apply { set(info.offset,info.size,ts,info.flags) }
            send(audioBuffer,fixed)
        }
    }).apply {
        // Do not silently switch AAC state mid-publish. Twitch can fail separately.
        setEncoderErrorCallback(object:CodecErrorCallback {
            override fun onCodecError(type:CodecUtil.CodecTypeError, e:MediaCodec.CodecException) {
                if(running) onFailure()
            }
            override fun onEncodeError(type:CodecUtil.CodecTypeError,e:IllegalStateException):Boolean {
                if(running) onFailure()
                return false
            }
        })
    }
    fun prepare(bitrate:Int, stereo:Boolean):Boolean = encoder.prepareAudioEncoder(bitrate,48_000,stereo)
    fun start() {
        if(running)return
        running=true
        try {
            firstClean.set(-1);firstLive.set(-1)
            encoder.start(TimeUtils.getCurrentTimeMicro())
        } catch (e:RuntimeException) {
            close()
            throw e
        }
    }
    fun noteCleanAac(stamp:Long) { if(running) firstClean.compareAndSet(-1,stamp) }
    fun cut() { musicCut=true;musicOnWire=false }
    // Captured PCM has already passed the external route and microphone DSP checks.
    fun consume(voice:ByteArray,game:ByteArray?,gameLen:Int,usb:Boolean,stamp:Long,stereo:Boolean):ByteArray? {
        if(!running) return null
        if(lastUsb!=usb) {
            Log.i(AudioInputManager.TAG,"destinationAudio usbVoiceConfirmed=$usb callViaV8=unverified_analog")
        }
        lastUsb=usb
        if(usb) everConfirmedUsb=true
        else if(everConfirmedUsb) cut() // Do not re-add music after a route was lost.
        val allowed=usb && !musicCut && musicUri!=null && readyForMusic()
        if(allowed && file==null) file=runCatching { NativeMusicPcm(context,requireNotNull(musicUri),if(stereo)2 else 1) }.getOrNull()
        if(!allowed && file!=null) { file?.close();file=null }
        val size=if(allowed) file?.read(musicBytes,voice.size) ?: 0 else 0
        val sound=mixer.mix(voice,game,gameLen,music=musicBytes,musicBytes=size,musicEnabled=allowed)
        musicOnWire=allowed && size>0
        encoder.inputPCMData(Frame(sound.live,0,sound.live.size,stamp))
        return sound.clean
    }
    fun close() {
        running=false;pcmAllowed=false;musicOnWire=false
        file?.close();file=null
        runCatching { encoder.stop() }
    }
}
