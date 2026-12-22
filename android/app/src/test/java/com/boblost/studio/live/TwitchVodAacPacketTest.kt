package com.boblost.studio.live

import com.pedro.rtmp.flv.audio.packet.TwitchVodAacPacket
import org.junit.Assert.assertArrayEquals
import org.junit.Test

class TwitchVodAacPacketTest {
    @Test fun secondarySequenceHeaderHasAacFourCcAndTrackOne() {
        assertArrayEquals(
            byteArrayOf(-107,0,109,112,52,97,1,0x11,0x90.toByte()),
            TwitchVodAacPacket.sequenceStart(byteArrayOf(0x11,0x90.toByte())),
        )
    }
    @Test fun accessUnitUsesCodedFramesAndLeavesOutputIndependentOfTheInput() {
        val data = byteArrayOf(0x21,0x10,0x04)
        val out = TwitchVodAacPacket.accessUnit(data)
        data.fill(0)
        assertArrayEquals(byteArrayOf(-107,1,109,112,52,97,1,0x21,0x10,0x04),out)
    }
    @Test(expected = IllegalArgumentException::class)
    fun emptyAudioAccessUnitCannotBeEnqueued() { TwitchVodAacPacket.accessUnit(ByteArray(0)) }
}
