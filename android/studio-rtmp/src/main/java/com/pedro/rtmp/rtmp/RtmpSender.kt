/*
 * Copyright (C) 2024 pedroSG94.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

package com.pedro.rtmp.rtmp

import android.util.Log
import android.os.SystemClock
import com.pedro.common.AudioCodec
import com.pedro.common.ConnectChecker
import com.pedro.common.VideoCodec
import com.pedro.common.base.BaseSender
import com.pedro.common.frame.MediaFrame
import com.pedro.common.onMainThread
import com.pedro.common.validMessage
import com.pedro.common.removeInfo
import com.pedro.rtmp.flv.audio.packet.TwitchVodAacPacket
import java.util.concurrent.atomic.AtomicLong
import com.pedro.rtmp.flv.BasePacket
import com.pedro.rtmp.flv.FlvPacket
import com.pedro.rtmp.flv.FlvType
import com.pedro.rtmp.flv.audio.packet.AacPacket
import com.pedro.rtmp.flv.audio.packet.G711Packet
import com.pedro.rtmp.flv.audio.packet.OpusPacket
import com.pedro.rtmp.flv.video.packet.Av1Packet
import com.pedro.rtmp.flv.video.packet.H264Packet
import com.pedro.rtmp.flv.video.packet.H265Packet
import com.pedro.rtmp.flv.video.packet.Vp8Packet
import com.pedro.rtmp.flv.video.packet.Vp9Packet
import com.pedro.rtmp.utils.socket.RtmpSocket
import kotlinx.coroutines.isActive
import java.nio.ByteBuffer

/**
 * Created by pedro on 8/04/21.
 */
class RtmpSender(
  connectChecker: ConnectChecker,
  private val commandsManager: CommandsManager
): BaseSender(connectChecker, "RtmpSender") {

  private var audioPacket: BasePacket = AacPacket()
  private var videoPacket: BasePacket = H264Packet()
  var socket: RtmpSocket? = null

  private companion object { const val SECONDARY_AAC = 1 shl 29 }
  @Volatile private var secondaryAacConfig: ByteArray? = null
  private var secondaryHeaderSent = false
  private data class SecondaryWrite(val epoch: Long, val millis: Long)
  private val publishEpoch = AtomicLong()
  @Volatile private var secondaryWrite: SecondaryWrite? = null

  internal fun configureSecondaryAac(config: ByteArray) {
    require(config.size in 2..64)
    secondaryAacConfig = config.copyOf()
  }

  internal fun sendSecondaryAac(buffer: ByteBuffer, timestampUs: Long) {
    if (secondaryAacConfig == null) return
    sendMediaFrame(buffer, MediaFrame.Info(0, buffer.remaining(), timestampUs, false, SECONDARY_AAC), MediaFrame.Type.AUDIO)
  }

  internal fun hasRecentSecondaryAac(): Boolean {
    val last = secondaryWrite ?: return false
    return running && last.epoch == publishEpoch.get() && SystemClock.elapsedRealtime() - last.millis in 0L..1_000L
  }

  override fun setVideoInfo(sps: ByteBuffer, pps: ByteBuffer?, vps: ByteBuffer?) {
    videoPacket = when (commandsManager.videoCodec) {
      VideoCodec.H265 -> {
        if (vps == null || pps == null) throw IllegalArgumentException("pps or vps can't be null with h265")
        H265Packet().apply { sendVideoInfo(sps, pps, vps) }
      }
      VideoCodec.AV1 -> {
        Av1Packet().apply { sendVideoInfo(sps) }
      }
      VideoCodec.H264 -> {
        if (pps == null) throw IllegalArgumentException("pps can't be null with h264")
        H264Packet().apply { sendVideoInfo(sps, pps) }
      }
      VideoCodec.VP8 -> Vp8Packet()
      VideoCodec.VP9 -> Vp9Packet().apply { sendVideoInfo(sps) }
    }
  }

  override fun setAudioInfo(sampleRate: Int, isStereo: Boolean) {
    audioPacket = when (commandsManager.audioCodec) {
      AudioCodec.G711 -> G711Packet().apply { sendAudioInfo() }
      AudioCodec.AAC, AudioCodec.HE_AAC -> AacPacket().apply { sendAudioInfo(sampleRate, isStereo, commandsManager.audioCodec) }
      AudioCodec.OPUS -> OpusPacket().apply { sendAudioInfo(sampleRate, isStereo) }
    }
  }

  override suspend fun onRun() {
    val epoch = publishEpoch.incrementAndGet()
    secondaryHeaderSent = false
    while (scope.isActive && running) {
      val error = runCatching {
        consumeFrame { mediaFrame ->
          getFlvPacket(mediaFrame) { flvPacket ->
            var size = 0L
            if (flvPacket.type == FlvType.VIDEO) {
              videoFramesSent.incrementAndGet()
              socket?.let { socket ->
                size = commandsManager.sendVideoPacket(flvPacket, socket).toLong()
                if (isEnableLogs) {
                  Log.i(TAG, "wrote Video packet, size $size")
                }
              }
            } else {
              audioFramesSent.incrementAndGet()
              socket?.let { socket ->
                size = commandsManager.sendAudioPacket(flvPacket, socket).toLong()
                if ((mediaFrame.info.flags and SECONDARY_AAC) != 0 && flvPacket.buffer[1] == 1.toByte()) {
                  secondaryWrite = SecondaryWrite(epoch, SystemClock.elapsedRealtime())
                }
                if (isEnableLogs) {
                  Log.i(TAG, "wrote Audio packet, size $size")
                }
              }
            }
            bytesSend.addAndGet(size)
            bytesSendPerSecond.addAndGet(size)
          }
        }
      }.exceptionOrNull()
      if (error != null) {
        onMainThread {
          connectChecker.onConnectionFailed("Error send packet, ${error.validMessage()}")
        }
        Log.e(TAG, "send error: ", error)
        running = false
        return
      }
    }
  }

  override suspend fun stopImp(clear: Boolean) {
    publishEpoch.incrementAndGet()
    audioPacket.reset(clear)
    videoPacket.reset(clear)
  }

  private suspend fun getFlvPacket(mediaFrame: MediaFrame?, callback: suspend (FlvPacket) -> Unit) {
    if (mediaFrame == null) return
    when (mediaFrame.type) {
      MediaFrame.Type.VIDEO -> videoPacket.createFlvPacket(mediaFrame) { callback(it) }
      MediaFrame.Type.AUDIO -> if ((mediaFrame.info.flags and SECONDARY_AAC) == 0) {
        audioPacket.createFlvPacket(mediaFrame) { callback(it) }
      } else {
        val config = secondaryAacConfig ?: return
        val ts = mediaFrame.info.timestamp / 1000L
        if (!secondaryHeaderSent) {
          val header = TwitchVodAacPacket.sequenceStart(config)
          callback(FlvPacket(header, ts, header.size, FlvType.AUDIO))
          secondaryHeaderSent = true
        }
        val view = mediaFrame.data.removeInfo(mediaFrame.info)
        if (view.hasRemaining()) {
          val raw = ByteArray(view.remaining()).also { view.get(it) }
          val body = TwitchVodAacPacket.accessUnit(raw)
          callback(FlvPacket(body, ts, body.size, FlvType.AUDIO))
        }
      }
    }
  }
}