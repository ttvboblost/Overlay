package com.boblost.studio

import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.audio.DefaultGainProvider
import androidx.media3.common.audio.GainProcessor
import androidx.media3.common.audio.SpeedProvider
import androidx.media3.common.util.UnstableApi
import androidx.media3.effect.OverlayEffect
import androidx.media3.transformer.Composition
import androidx.media3.transformer.EditedMediaItem
import androidx.media3.transformer.EditedMediaItemSequence
import androidx.media3.transformer.Effects

@UnstableApi
internal object NleComposition {
    fun media(c:NleClip):MediaItem = MediaItem.Builder().setUri(c.uri)
        .setClippingConfiguration(MediaItem.ClippingConfiguration.Builder()
            .setStartPositionMs(c.start).setEndPositionMs(c.end).build()).build()

    private fun edited(c:NleClip, p:NleProject):EditedMediaItem {
        val audio=c.lane==NleLane.AUDIO
        val gain=if(c.volume==100||p.output.silent||!c.hasAudio) emptyList()
            else listOf(GainProcessor(DefaultGainProvider.Builder(c.volume/100f).build()))
        val b=EditedMediaItem.Builder(media(c))
            .setDurationUs(c.duration*1000L)
            .setRemoveVideo(audio)
            .setRemoveAudio(!audio&&(p.output.silent||!c.hasAudio))
            .setEffects(Effects(gain,if(audio)emptyList() else p.output.effects()))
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
        val main=EditedMediaItemSequence.Builder(tracks).addItems(p.clips.map{edited(it,p)}).build()
        val seq=mutableListOf(main)
        if(!p.output.silent && p.audio.isNotEmpty()){
            val b=EditedMediaItemSequence.Builder(setOf(C.TRACK_TYPE_AUDIO))
            var at=0L
            for(c in p.audio.sortedBy{it.at}){
                if(c.at>at)b.addGap((c.at-at)*1000L)
                b.addItem(edited(c,p))
                at=c.at+c.length
            }
            seq+=b.build()
        }
        val composition=Composition.Builder(seq)
        val captions=p.segments().filter{it.clip.lane==NleLane.VIDEO}.flatMap { s ->
            val c=s.clip
            if(!c.showText||c.srt.isBlank())emptyList() else
                SubtitleTrack.window(SubtitleTrack.read(c.srt,c.origin),c.start,c.end,0)
                    .map{Subtitle(s.from+NleTime.timelineAt(it.from,c.speed),
                        s.from+NleTime.timelineAt(it.until,c.speed),it.text)}
                    .filter{it.until>it.from}
        }
        val titles=p.titles.map{Subtitle(it.at,it.at+it.length,it.text)}
        val overlays=buildList {
            if(captions.isNotEmpty())add(SubtitleOverlay(captions, -0.62f))
            if(titles.isNotEmpty())add(SubtitleOverlay(titles, 0.62f))
        }
        if(overlays.isNotEmpty())composition.setEffects(Effects(emptyList(),listOf(OverlayEffect(overlays))))
        return composition.build()
    }
}
