package com.boblost.studio.live

import android.content.ContentResolver
import android.content.Context
import android.net.Uri
import android.os.CancellationSignal
import java.io.Closeable
import java.io.IOException
import java.util.concurrent.ArrayBlockingQueue
import java.util.concurrent.atomic.AtomicBoolean

/** Audio from a user-picked local WAV. No speaker, Bluetooth or system media playback. */
internal class NativeMusicPcm(context: Context, uri: Uri, channels: Int) : Closeable {
    init { require(uri.scheme == ContentResolver.SCHEME_CONTENT && !uri.authority.isNullOrBlank()); require(channels in 1..2) }
    private class Block(frameBytes:Int) { val bytes=ByteArray(960*frameBytes); var length=0 }
    private val stop=AtomicBoolean()
    private val cancel=CancellationSignal()
    private val frameBytes=channels*2
    private val free=ArrayBlockingQueue<Block>(8).apply { repeat(8){ add(Block(frameBytes)) } }
    private val ready=ArrayBlockingQueue<Block>(8)
    @Volatile private var failed=false
    private var current:Block?=null
    private var offset=0
    private val worker=Thread({
        try {
            val fd=context.applicationContext.contentResolver.openAssetFileDescriptor(uri,"r",cancel)
                ?: throw IOException("Music source unavailable")
            val raw=try { fd.createInputStream() } catch(e:Exception) { fd.close(); throw e }
            raw.use {
                val reader=StudioWavPcm.open(it,channels)
                while (!stop.get()) {
                    val block=free.take()
                    block.length=reader.read(block.bytes)
                    if (block.length==0) break
                    if (!stop.get()) check(ready.offer(block))
                }
            }
        } catch (_:Exception) { failed=true; ready.clear() }
    },"Studio-music-wav").apply { isDaemon=true;start() }

    fun read(target:ByteArray, count:Int):Int {
        if (failed || stop.get()) return 0
        val limit=(minOf(count,target.size).coerceAtLeast(0)/frameBytes)*frameBytes
        var done=0
        while(done<limit) {
            val block=current ?: ready.poll()?.also { current=it;offset=0 } ?: break
            val size=minOf(limit-done,block.length-offset)
            block.bytes.copyInto(target,done,offset,offset+size)
            offset+=size;done+=size
            if(offset==block.length) { current=null; free.offer(block) }
        }
        return if (failed || stop.get()) 0 else done
    }
    override fun close() {
        if (!stop.compareAndSet(false,true)) return
        worker.interrupt()
        Thread({runCatching { cancel.cancel() }},"Studio-music-close").apply { isDaemon=true;start() }
    }
}
