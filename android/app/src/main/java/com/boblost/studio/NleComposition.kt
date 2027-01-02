package com.boblost.studio

import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.OverlaySettings
import androidx.media3.common.VideoCompositorSettings
import androidx.media3.common.util.Size
import android.util.Pair
import androidx.media3.common.audio.DefaultGainProvider
import androidx.media3.common.audio.GainProcessor
import androidx.media3.common.audio.SpeedProvider
import androidx.media3.common.util.UnstableApi
import androidx.media3.effect.OverlayEffect
import androidx.media3.effect.ScaleAndRotateTransformation
import androidx.media3.effect.Brightness
import androidx.media3.effect.Contrast
import androidx.media3.effect.HslAdjustment
import androidx.media3.transformer.Composition
import androidx.media3.transformer.EditedMediaItem
import androidx.media3.transformer.EditedMediaItemSequence
import androidx.media3.transformer.Effects

@UnstableApi
internal object NleComposition {
    fun media(c:NleClip):MediaItem = MediaItem.Builder().setUri(c.uri).apply{
        if(c.isImage)setMimeType(c.imageMime).setImageDurationMs(c.length)
        else setClippingConfiguration(MediaItem.ClippingConfiguration.Builder()
            .setStartPositionMs(c.start).setEndPositionMs(c.end).build())
    }.build()

    private fun visual(c:NleClip,p:NleProject):List<androidx.media3.common.Effect> = buildList{
        val v=c.visual
        if(v.rotation!=0||v.flipX||v.flipY)add(ScaleAndRotateTransformation.Builder()
            .setScale(if(v.flipX)-1f else 1f,if(v.flipY)-1f else 1f)
            .setRotationDegrees(v.rotation.toFloat()).build())
        if(v.brightness!=0)add(Brightness(v.brightness/100f))
        if(v.contrast!=0)add(Contrast(v.contrast/100f))
        if(v.saturation!=0)add(HslAdjustment.Builder().adjustSaturation(v.saturation.toFloat()).build())
        addAll(p.output.effects())
    }

    private fun edited(c:NleClip, p:NleProject, fadeIn:Long=0, fadeOut:Long=0):EditedMediaItem {
        val audio=c.lane==NleLane.AUDIO
        val head=maxOf(c.fadeIn,fadeIn);val tail=maxOf(c.fadeOut,fadeOut)
        val gain=if((c.volume==100&&head==0L&&tail==0L)||p.output.silent||!c.hasAudio) emptyList()
            else {
                val volume=c.volume/100f
                val automation=DefaultGainProvider.Builder(volume)
                if(head>0)automation.addFadeAt(0,head*1000){i,n -> volume*i.toFloat()/n}
                if(tail>0)automation.addFadeAt((c.length-tail)*1000,tail*1000){i,n -> volume*(n-i).toFloat()/n}
                listOf(GainProcessor(automation.build()))
            }
        val b=EditedMediaItem.Builder(media(c))
            .setDurationUs((if(c.isImage)c.length else c.duration)*1000L)
            .setRemoveVideo(audio)
            .setRemoveAudio(!audio&&(p.output.silent||!c.hasAudio))
            .setEffects(Effects(gain,if(audio)emptyList() else visual(c,p)))
        if(!audio)b.setFrameRate(if(p.output.fps>0)p.output.fps.coerceAtMost(60)else if(c.isImage)30 else 60)
        if(c.speed!=100)b.setSpeed(object:SpeedProvider{
            override fun getSpeed(timeUs:Long)=c.speed/100f
            override fun getNextSpeedChangeTimeUs(timeUs:Long)=C.TIME_UNSET
        })
        return b.build()
    }

    /** Preview and export share this exact composition, including audio gaps,
     * volume, trims, speed, and text. Build fresh effects for each consumer. */
    fun build(p:NleProject):Composition {
        require(p.clips.isNotEmpty())
        val tracks=if(p.output.silent||p.clips.none{it.hasAudio})setOf(C.TRACK_TYPE_VIDEO)
            else setOf(C.TRACK_TYPE_VIDEO,C.TRACK_TYPE_AUDIO)
        val windows=TransitionTimeline.windows(p)
        val seq=mutableListOf<EditedMediaItemSequence>()
        if(windows.isEmpty()){
            seq+=EditedMediaItemSequence.Builder(tracks).addItems(p.clips.map{edited(it,p)}).build()
        }else{
            // Alternate clips between two full-duration sequences. Each gap is
            // transparent in the compositor but supplies timing when idle.
            for(lane in 0..1){
                val b=EditedMediaItemSequence.Builder(tracks)
                var at=0L
                for((i,s) in p.videoSegments.withIndex()){
                    if(i%2!=lane)continue
                    if(s.from>at)b.addGap((s.from-at)*1000)
                    val fadeIn=windows.firstOrNull{it.transition.rightId==s.clip.id}?.transition?.duration?:0
                    val fadeOut=windows.firstOrNull{it.transition.leftId==s.clip.id}?.transition?.duration?:0
                    b.addItem(edited(s.clip,p,fadeIn,fadeOut))
                    at=s.until
                }
                if(at<p.total)b.addGap((p.total-at)*1000)
                seq+=b.build()
            }
        }
        if(!p.output.silent && p.audio.isNotEmpty()){
            for(items in p.audio.groupBy{it.audioTrack}.toSortedMap().values){
                val b=EditedMediaItemSequence.Builder(setOf(C.TRACK_TYPE_AUDIO))
                var at=0L
                for(c in items.sortedBy{it.at}){
                    if(c.at>at)b.addGap((c.at-at)*1000L)
                    b.addItem(edited(c,p));at=c.at+c.length
                }
                seq+=b.build()
            }
        }
        val composition=Composition.Builder(seq)
        if(windows.isNotEmpty())composition.setVideoCompositorSettings(TransitionCompositor(p,windows))
        val captions=SubtitleTrack.project(p)
        val titles=p.titles.map{Subtitle(it.at,it.at+it.length,it.text)}
        val overlays=buildList {
            if(captions.isNotEmpty())add(SubtitleOverlay(captions, -0.62f))
            if(titles.isNotEmpty())add(SubtitleOverlay(titles, 0.62f))
        }
        if(overlays.isNotEmpty())composition.setEffects(Effects(emptyList(),listOf(OverlayEffect(overlays))))
        return composition.build()
    }
}

/** Same compositor settings for preview and export. Media3 draws input 0 on
 * top of input 1. Gaps are hidden instead of painting over real footage. */
@UnstableApi
private class TransitionCompositor(p:NleProject,
    private val windows:List<NleTransitionWindow>):VideoCompositorSettings{
    private val segments=p.videoSegments
    private val fixed=p.output.dimensions()?.let{Size(it.first,it.second)}
    private var output:Size?=fixed
    private var currentSizes:List<Size> = emptyList()
    override fun getOutputSize(inputSizes:List<Size>):Size {
        currentSizes=inputSizes
        // Keep one output size for the entire composition. Change of size
        // between decoder sources must not reconfigure the encoder.
        return output?:inputSizes.firstOrNull{it.width>2&&it.height>2}?.let {
            val (w,h)=limitEditorDimensions(it.width,it.height)
            Size(w,h).also{size->output=size}
        } ?: Size(1920,1080)
    }
    override fun getOverlaySettings(inputId:Int,presentationTimeUs:Long):OverlaySettings {
        val layer=TransitionTimeline.layer(segments,windows,inputId,presentationTimeUs/1000)
        return object:OverlaySettings{
            override fun getAlphaScale()=layer.alpha
            override fun getBackgroundFrameAnchor()=Pair.create(layer.x,0f)
            override fun getScale():Pair<Float,Float>{
                val source=currentSizes.getOrNull(inputId)
                val target=output
                val fit=if(source!=null&&target!=null)minOf(
                    target.width.toFloat()/source.width.coerceAtLeast(1),
                    target.height.toFloat()/source.height.coerceAtLeast(1))else 1f
                return Pair.create(layer.scale*fit,layer.scale*fit)
            }
        }
    }
}
