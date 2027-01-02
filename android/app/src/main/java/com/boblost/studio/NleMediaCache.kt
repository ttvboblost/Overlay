package com.boblost.studio

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.ImageDecoder
import android.media.AudioFormat
import android.media.MediaCodec
import android.media.MediaExtractor
import android.media.MediaFormat
import android.media.MediaMetadataRetriever
import androidx.core.net.toUri
import androidx.core.graphics.scale
import android.os.Build
import android.os.SystemClock
import android.util.LruCache
import java.nio.ByteOrder
import kotlin.math.abs
import kotlinx.coroutines.*
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlin.coroutines.coroutineContext

/** Bounded local decode. A canceled request can finish the native call, but
 * cannot replace a newer frame or retain an unbounded number of bitmaps. */
internal class NleMediaCache(private val context:Context) {
    private val frameGate=Mutex()
    private val waveGate=Mutex()
    private val frames=object:LruCache<String,Bitmap>(16*1024*1024){
        override fun sizeOf(key:String,value:Bitmap)=value.allocationByteCount
    }
    private val waves=object:LruCache<String,FloatArray>(24) {}
    suspend fun frame(clip:NleClip,time:Long,monitor:Boolean=false):Bitmap?=withContext(Dispatchers.IO){
        frameGate.withLock{
            coroutineContext.ensureActive()
            val quant=if(monitor)40L else 250L
            val ms=if(clip.isImage)0L else ((time/quant)*quant).coerceIn(0,clip.duration-1)
            val key="${clip.uri}|$ms|$monitor"
            frames.get(key)?.let{return@withLock it}
            if(clip.isImage){
                val bitmap=try{
                    val uri=clip.uri.toUri()
                    val w=if(monitor)640 else 180
                    val h=if(monitor)480 else 102
                    if(Build.VERSION.SDK_INT>=28){
                        ImageDecoder.decodeBitmap(ImageDecoder.createSource(context.contentResolver,uri)){decoder,info,_->
                            val k=minOf(w.toFloat()/info.size.width,h.toFloat()/info.size.height,1f)
                            decoder.setTargetSize((info.size.width*k).toInt().coerceAtLeast(1),(info.size.height*k).toInt().coerceAtLeast(1))
                            decoder.allocator=ImageDecoder.ALLOCATOR_SOFTWARE
                        }
                    }else{
                        val options=BitmapFactory.Options().apply{inJustDecodeBounds=true}
                        context.contentResolver.openInputStream(uri)?.use{BitmapFactory.decodeStream(it,null,options)}
                        if(options.outWidth<=0||options.outHeight<=0)null else{
                            var sample=1
                            while(options.outWidth/sample>w*2||options.outHeight/sample>h*2)sample*=2
                            options.inJustDecodeBounds=false;options.inSampleSize=sample
                            context.contentResolver.openInputStream(uri)?.use{BitmapFactory.decodeStream(it,null,options)}
                        }
                    }
                }catch(e:Exception){if(e is CancellationException)throw e;null}
                coroutineContext.ensureActive()
                return@withLock bitmap?.also{frames.put(key,it)}
            }
            val r=MediaMetadataRetriever()
            val result=try{
                val u=clip.uri.toUri()
                if(u.scheme=="file")r.setDataSource(requireNotNull(u.path))else r.setDataSource(context,u)
                val w=if(monitor)640 else 180
                val h=if(monitor)480 else 102
                val option=if(monitor)MediaMetadataRetriever.OPTION_CLOSEST else MediaMetadataRetriever.OPTION_CLOSEST_SYNC
                if(Build.VERSION.SDK_INT>=27)r.getScaledFrameAtTime(ms*1000,option,w,h)
                else r.getFrameAtTime(ms*1000,option)?.let{b->
                    val factor=minOf(w.toFloat()/b.width,h.toFloat()/b.height,1f)
                    val small=b.scale((b.width*factor).toInt().coerceAtLeast(1),(b.height*factor).toInt().coerceAtLeast(1),true)
                    if(small!==b)b.recycle();small
                }
            }catch(e:Exception){if(e is CancellationException)throw e;null}finally{runCatching{r.release()}}
            coroutineContext.ensureActive()
            result?.also{frames.put(key,it)}
        }
    }

    /** Real PCM peak envelope. Unknown bins are -1; long sources are sampled in
     * bounded windows across the whole clip, never invented waveforms. */
    suspend fun waveform(clip:NleClip):FloatArray?=withContext(Dispatchers.IO){
        if(!clip.hasAudio||clip.lane==NleLane.TEXT)return@withContext null
        waveGate.withLock{
            coroutineContext.ensureActive()
            val key=clip.uri
            waves.get(key)?.let{return@withLock it}
            val result=decodeEnvelope(clip)
            coroutineContext.ensureActive()
            result?.also{waves.put(key,it)}
        }
    }
    private suspend fun decodeEnvelope(clip:NleClip):FloatArray? {
        val extractor=MediaExtractor()
        var codec:MediaCodec?=null
        try {
            val uri=clip.uri.toUri()
            if(uri.scheme=="file")extractor.setDataSource(requireNotNull(uri.path)) else extractor.setDataSource(context,uri,null)
            val track=(0 until extractor.trackCount).firstOrNull{extractor.getTrackFormat(it).getString(MediaFormat.KEY_MIME)?.startsWith("audio/")==true}?:return null
            val format=extractor.getTrackFormat(track)
            extractor.selectTrack(track)
            val decoder=MediaCodec.createDecoderByType(requireNotNull(format.getString(MediaFormat.KEY_MIME)))
            codec=decoder;decoder.configure(format,null,null,0);decoder.start()
            val bins=FloatArray(160){-1f};val totalUs=clip.duration*1000L
            var channels=format.getInteger(MediaFormat.KEY_CHANNEL_COUNT).coerceAtLeast(1)
            var rate=format.getInteger(MediaFormat.KEY_SAMPLE_RATE).coerceAtLeast(1)
            var pcm=AudioFormat.ENCODING_PCM_16BIT
            val info=MediaCodec.BufferInfo()
            val deadline=SystemClock.elapsedRealtime()+9000
            // Decode the complete short clip. For long recordings sample real
            // PCM near each region, with a strict CPU budget and cancellation.
            val windows=if(totalUs<=45_000_000L)listOf(0L to totalUs) else
                (0 until 40).map{i->val start=totalUs*i/40; start to minOf(totalUs,start+minOf(800_000L,totalUs/40))}
            for((index,w) in windows.withIndex()){
                coroutineContext.ensureActive()
                if(SystemClock.elapsedRealtime()>deadline)break
                if(index!=0)decoder.flush()
                extractor.seekTo(w.first,MediaExtractor.SEEK_TO_PREVIOUS_SYNC)
                var inputEnd=false;var outputEnd=false
                while(!outputEnd&&SystemClock.elapsedRealtime()<deadline){
                    coroutineContext.ensureActive()
                    if(!inputEnd){
                        val ii=decoder.dequeueInputBuffer(2_000)
                        if(ii>=0){
                            val t=extractor.sampleTime
                            val buf=requireNotNull(decoder.getInputBuffer(ii));buf.clear()
                            val count=if(t<0||t>w.second+100_000L)-1 else extractor.readSampleData(buf,0)
                            if(count<0){decoder.queueInputBuffer(ii,0,0,0,MediaCodec.BUFFER_FLAG_END_OF_STREAM);inputEnd=true}
                            else {decoder.queueInputBuffer(ii,0,count,t,0);extractor.advance()}
                        }
                    }
                    val oi=decoder.dequeueOutputBuffer(info,2_000)
                    if(oi==MediaCodec.INFO_OUTPUT_FORMAT_CHANGED){
                        val f=decoder.outputFormat
                        channels=f.getInteger(MediaFormat.KEY_CHANNEL_COUNT).coerceAtLeast(1)
                        rate=f.getInteger(MediaFormat.KEY_SAMPLE_RATE).coerceAtLeast(1)
                        pcm=if(f.containsKey(MediaFormat.KEY_PCM_ENCODING))f.getInteger(MediaFormat.KEY_PCM_ENCODING) else AudioFormat.ENCODING_PCM_16BIT
                    }else if(oi>=0){
                        val b=decoder.getOutputBuffer(oi)
                        if(b!=null&&info.size>0&&(pcm==AudioFormat.ENCODING_PCM_16BIT||pcm==AudioFormat.ENCODING_PCM_FLOAT)){
                            val sampleBytes=if(pcm==AudioFormat.ENCODING_PCM_FLOAT)4 else 2
                            val stride=channels*sampleBytes
                            val data=b.duplicate().order(ByteOrder.LITTLE_ENDIAN)
                            var k=0
                            // Downsample within each block; the waveform is a
                            // peak estimate, not a recreated audio signal.
                            while(k*stride+stride<=info.size){
                                val us=info.presentationTimeUs+k*1_000_000L/rate
                                if(us in w.first until w.second){
                                    val bin=(us*bins.size/totalUs).toInt().coerceIn(0,bins.lastIndex)
                                    var peak=0f
                                    for(ch in 0 until channels){
                                        val pos=info.offset+k*stride+ch*sampleBytes
                                        if(pos+sampleBytes>data.limit())break
                                        val v=if(sampleBytes==4)abs(data.getFloat(pos)).coerceIn(0f,1f)
                                            else abs(data.getShort(pos).toInt())/32768f
                                        peak=maxOf(peak,v)
                                    }
                                    bins[bin]=maxOf(bins[bin],peak)
                                }
                                k+=4
                            }
                        }
                        outputEnd=info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0
                        decoder.releaseOutputBuffer(oi,false)
                    }
                }
            }
            return bins.takeIf{it.any { p->p>=0f }}
        }catch(e:Exception){if(e is CancellationException)throw e;return null}
        finally{runCatching{codec?.stop()};runCatching{codec?.release()};runCatching{extractor.release()}}
    }
}
