package com.boblost.studio.live

import java.io.DataInputStream
import java.io.IOException
import java.io.InputStream

/** Local PCM only. Never interprets a URL or plays media into the system audio mix. */
internal class StudioWavPcm private constructor(
    private val input: DataInputStream,
    private val inChannels: Int,
    private val outChannels: Int,
    private var remaining: Int,
) {
    private val scratch = ByteArray(4096)
    private fun sample(data: ByteArray, at: Int) = (data[at].toInt() and 255) or (data[at+1].toInt() shl 8)
    private fun put(data: ByteArray, at: Int, value: Int) { data[at]=value.toByte(); data[at+1]=(value shr 8).toByte() }
    fun read(target: ByteArray): Int {
        val frames = minOf(remaining / (inChannels*2), target.size / (outChannels*2), scratch.size / (inChannels*2))
        if (frames == 0) return 0
        val bytes = frames*inChannels*2
        if (inChannels == outChannels) input.readFully(target,0,bytes)
        else {
            input.readFully(scratch,0,bytes)
            for (frame in 0 until frames) {
                val first = sample(scratch,frame*inChannels*2)
                if (outChannels == 2) {
                    put(target,frame*4,first)
                    put(target,frame*4+2,first)
                } else put(target,frame*2,(first+sample(scratch,frame*4+2))/2)
            }
        }
        remaining -= bytes
        return frames*outChannels*2
    }
    companion object {
        private const val DATA_LIMIT=64*1024*1024
        private const val HEADER_LIMIT=1024*1024
        private fun DataInputStream.u32() = Integer.reverseBytes(readInt())
        private fun DataInputStream.u16() = java.lang.Short.reverseBytes(readShort()).toInt() and 65535
        fun open(raw: InputStream, channels: Int): StudioWavPcm {
            require(channels in 1..2)
            val input = DataInputStream(raw)
            fun invalid(): Nothing = throw IOException("Expected PCM16 WAV at 48000 Hz")
            if (input.readInt()!=0x52494646) invalid()
            var left=input.u32()
            if (left !in 4..DATA_LIMIT+HEADER_LIMIT || input.readInt()!=0x57415645) invalid()
            left-=4
            var scanned=12
            var availableChannels=0
            while (left>=8 && scanned+8<=HEADER_LIMIT) {
                val tag=input.readInt()
                val size=input.u32()
                if (size<0 || size>left-8) invalid()
                val padded=size+(size and 1)
                if (padded>left-8) invalid()
                if (tag==0x64617461) {
                    if (availableChannels==0 || size !in 1..DATA_LIMIT || size%(availableChannels*2)!=0) invalid()
                    return StudioWavPcm(input,availableChannels,channels,size)
                }
                if (padded>HEADER_LIMIT-scanned-8) invalid()
                var consumed=0
                if (tag==0x666d7420) {
                    if (availableChannels!=0 || size<16 || input.u16()!=1) invalid()
                    availableChannels=input.u16()
                    if (availableChannels !in 1..2 || input.u32()!=48_000 ||
                        input.u32()!=96_000*availableChannels || input.u16()!=2*availableChannels || input.u16()!=16) invalid()
                    consumed=16
                }
                var skip=padded-consumed
                while (skip>0) { val n=input.skipBytes(skip); if(n>0) skip-=n else { input.readByte();skip-- } }
                scanned+=padded+8;left-=padded+8
            }
            invalid()
        }
    }
}
