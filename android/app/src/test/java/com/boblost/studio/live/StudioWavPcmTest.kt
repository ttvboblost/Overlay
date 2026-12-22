package com.boblost.studio.live

import java.io.ByteArrayInputStream
import java.io.IOException
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test

class StudioWavPcmTest {
    private fun le(value:Int,size:Int) = ByteArray(size) { (value ushr (8*it)).toByte() }
    private fun ascii(value:String) = value.toByteArray(Charsets.US_ASCII)
    private fun pcm(vararg values:Int)=values.flatMap { le(it,2).toList() }.toByteArray()
    private fun chunk(tag:String,bytes:ByteArray)=ascii(tag)+le(bytes.size,4)+bytes+ByteArray(bytes.size%2)
    private fun wav(bytes:ByteArray,channels:Int=1,rate:Int=48_000):ByteArray {
        val fmt=le(1,2)+le(channels,2)+le(rate,4)+le(rate*channels*2,4)+le(channels*2,2)+le(16,2)
        val body=ascii("WAVE")+chunk("JUNK",byteArrayOf(1))+chunk("fmt ",fmt)+chunk("data",bytes)
        return ascii("RIFF")+le(body.size,4)+body
    }
    @Test fun monoToStereoAndEndsOnFrame() {
        val reader=StudioWavPcm.open(ByteArrayInputStream(wav(pcm(-1500,1800))),2)
        val buffer=ByteArray(9)
        assertEquals(8,reader.read(buffer))
        assertArrayEquals(pcm(-1500,-1500,1800,1800)+byteArrayOf(0),buffer)
        assertEquals(0,reader.read(buffer))
    }
    @Test fun stereoToMonoCannotOverflow() {
        val reader=StudioWavPcm.open(ByteArrayInputStream(wav(pcm(32767,32767,-32768,-32768),channels=2)),1)
        val buffer=ByteArray(4)
        assertEquals(4,reader.read(buffer))
        assertArrayEquals(pcm(32767,-32768),buffer)
    }
    @Test fun rejectsUnsupportedRate() {
        assertThrows(IOException::class.java) { StudioWavPcm.open(ByteArrayInputStream(wav(pcm(1000),rate=44_100)),1) }
    }
    @Test fun truncatedPcmIsRejected() {
        val reader=StudioWavPcm.open(ByteArrayInputStream(wav(pcm(1200)).dropLast(1).toByteArray()),1)
        assertThrows(IOException::class.java) { reader.read(ByteArray(2)) }
    }
}
