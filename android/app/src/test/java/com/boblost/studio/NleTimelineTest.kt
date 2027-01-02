package com.boblost.studio

import org.junit.Test
import org.junit.Assert.*

class NleTimelineTest {
    private fun video(id:String="v",duration:Long=918360)=NleClip(id=id,uri="file:///source-$id.mp4",duration=duration)
    @Test fun longRecordingTrimAndCursorNeverResetToZero(){
        val p=NleProject(listOf(video()))
        val history=NleHistory(EditState(p,"v",600_000))
        val trimmed=NleEdit.trim(p,"v",195870,918360)
        history.commit(trimmed,"v",600_000)
        assertEquals(722490L,history.state.total)
        assertEquals(600000L,history.state.playhead)
        assertEquals(795870L,history.state.project.videoAt(600000)?.clip?.sourceAt(600000))
        history.undo()
        assertEquals(918360L,history.state.total)
        assertEquals(600000L,history.state.playhead)
        history.redo()
        assertEquals(722490L,history.state.total)
    }
    @Test fun splitAtBoundariesRejectsAndValidSplitIsUndoable(){
        val p=NleProject(listOf(video(duration=5000)))
        assertEquals(p,NleEdit.split(p,"v",0,"new").first)
        assertEquals(p,NleEdit.split(p,"v",5000,"new").first)
        val (next,id)=NleEdit.split(p,"v",1500,"new")
        assertEquals("new",id)
        assertEquals(listOf(1500L,3500L),next.clips.map{it.length})
        assertEquals(5000L,next.total)
        assertEquals(1500L,next.segment("new")?.from)
    }
    @Test fun separateAudioAndTextUseAbsoluteTime(){
        val p=NleProject(listOf(video(duration=10_000)))
        val a=NleClip(id="a",lane=NleLane.AUDIO,uri="file:///audio.m4a",duration=4000,at=2000)
        val t=NleClip(id="t",lane=NleLane.TEXT,text="Título",duration=3000,at=500,hasAudio=false)
        val next=NleEdit.add(NleEdit.add(p,a),t)
        assertEquals(2000L,next.segment("a")?.from)
        assertEquals(500L,next.segment("t")?.from)
        assertEquals(10_000L,next.total)
        val moved=NleEdit.move(next,"a",3500,0)
        assertEquals(3500L,moved.segment("a")?.from)
        assertEquals(500L,moved.segment("t")?.from)
        val shorter=NleEdit.trim(moved,"v",0,5000)
        assertEquals(1500L,shorter.audio[0].length)
        assertEquals(3000L,shorter.titles[0].length)
    }
    @Test fun speedAndVolumeApplyOnlySelectedClip(){
        val p=NleProject(listOf(video("a",4000),video("b",2000)))
        val n=NleEdit.volume(NleEdit.speed(p,"a",200),"a",35)
        assertEquals(4000L,n.total)
        assertEquals(2000L,n.segment("b")?.from)
        assertEquals(35,n.clips[0].volume)
        assertEquals(100,n.clips[1].volume)
        assertEquals(100,n.clips[1].speed)
        assertEquals(2000L,n.clips[0].sourceAt(1000))
    }
    @Test fun invalidTrimsAndOverlapAreRejected(){
        val p=NleProject(listOf(video(duration=5000)))
        assertEquals(p,NleEdit.trim(p,"v",0,0))
        assertEquals(p,NleEdit.trim(p,"v",-1,5000))
        assertEquals(p,NleEdit.trim(p,"v",100,6000))
        val a=NleClip(id="a",lane=NleLane.AUDIO,uri="file:///a",duration=1000,at=1000)
        val b=a.copy(id="b",at=3000)
        val next=NleEdit.add(NleEdit.add(p,a),b)
        assertEquals(next,NleEdit.move(next,"a",3500,0))
        assertEquals(next,NleEdit.add(next,a.copy(id="c",at=1500)))
        assertEquals(next,NleEdit.volume(next,"a",200))
    }
    @Test fun seekDoesNotCreateHistoryOrInvalidateComposition(){
        val p=NleProject(listOf(video(duration=5000)))
        val h=NleHistory(EditState(p,"v",0))
        for(i in 1..200)h.transient{it.copy(playhead=i*10L,seekRevision=it.seekRevision+1)}
        assertEquals(0L,h.state.revision)
        assertFalse(h.state.canUndo)
        assertEquals(2000L,h.state.playhead)
        h.commit(NleEdit.trim(p,"v",0,1000),"v")
        assertEquals(1000L,h.state.playhead)
        h.undo()
        assertEquals(2000L,h.state.playhead)
        assertTrue(h.state.canRedo)
    }
    @Test fun timecodeAndSnapRespectFrameGrid(){
        assertEquals("00:15:18:10",NleTime.timecode(918360,30))
        assertEquals(34L,NleTime.frameTime(1,30))
        assertEquals("00:00:00:01",NleTime.timecode(NleTime.frameTime(1,30),30))
        assertEquals(1000L,NleTime.snap(1011,listOf(1000,2000),20))
        assertEquals(1200L,NleTime.snap(1200,listOf(1000),20))
        assertEquals(1000L,NleTime.magnetic(1024,listOf(1000),30,30))
        assertEquals(1034L,NleTime.magnetic(1024,listOf(1000),10,30))
    }

    @Test fun transitionsOverlapOnlyAdjacentClipsAndKeepThreeDecodersUnnecessary(){
        val p=NleProject(listOf(video("a",4000),video("b",1000),video("c",3000)))
        val n=NleEdit.transition(p,"a",NleTransitionKind.DISSOLVE,1000,all=true)
        assertEquals(listOf(500L,500L),n.transitions.map{it.duration})
        assertEquals(listOf(0L,3500L,4000L),n.videoSegments.map{it.from})
        assertEquals(7000L,n.total)
        assertEquals(2,n.videoSegments.count{3750L in it.from until it.until})
        assertEquals(2,n.videoSegments.count{4250L in it.from until it.until})
        assertEquals(.5f,TransitionTimeline.layer(n,0,3750).alpha,.01f)
        assertEquals(.5f,TransitionTimeline.layer(n,0,4250).alpha,.01f)
        assertEquals(0f,TransitionTimeline.layer(n,1,1000).alpha,.01f)
        assertEquals(0f,TransitionTimeline.layer(n,1,6000).alpha,.01f)
        assertEquals(.5f,TransitionTimeline.gain(3750,4000,0,500),.01f)
        assertEquals(.5f,TransitionTimeline.gain(250,1000,500,500),.01f)
        val h=NleHistory(EditState(p,"a"))
        h.commit(n)
        assertEquals(7000L,h.state.total)
        h.undo()
        assertEquals(8000L,h.state.total)
        h.redo()
        assertEquals(7000L,h.state.total)
        val removed=NleEdit.remove(n,"b")
        assertTrue(removed.transitions.isEmpty())
        assertEquals(7000L,removed.total)
    }
    @Test fun transitionKindsAndOutputCapRespectBounds(){
        val p=NleProject(listOf(video("a",1000),video("b",1000)))
        val dip=NleEdit.transition(p,"a",NleTransitionKind.DIP,400)
        assertEquals(0f,TransitionTimeline.layer(dip,0,800).alpha,.01f)
        assertEquals(0f,TransitionTimeline.layer(dip,1,800).alpha,.01f)
        val slide=NleEdit.transition(p,"a",NleTransitionKind.SLIDE,400)
        assertEquals(-1f,TransitionTimeline.layer(slide,0,800).x,.01f)
        val zoom=NleEdit.transition(p,"a",NleTransitionKind.ZOOM,400)
        assertTrue(TransitionTimeline.layer(zoom,0,800).scale>1f)
        assertEquals(p,NleEdit.transition(zoom,"a",NleTransitionKind.NONE,400))
        assertEquals(1920 to 1080, limitEditorDimensions(3840,2160))
        assertEquals(1080 to 1920, limitEditorDimensions(2160,3840))
        assertEquals(640 to 360, limitEditorDimensions(640,360))
        assertEquals(1080 to 1080, limitEditorDimensions(2160,2160))
        assertEquals(1920 to 1080,OutputOptions(shape="16:9",size=2160).dimensions())
        assertEquals(852 to 480,OutputOptions(shape="16:9",size=480).dimensions())
        assertEquals(1080 to 1350,OutputOptions(shape="4:5",size=1080).dimensions())
    }

    @Test fun stillImageHasEditableDurationAndVisualSettings(){
        val photo=NleClip(id="photo",uri="file:///photo.png",duration=3000,hasAudio=false,imageMime="image/png")
        val p=NleProject(listOf(photo,video("video",2000)))
        assertFalse(p.fastPreview())
        val longer=NleEdit.imageDuration(p,"photo",5000)
        assertEquals(7000L,longer.total)
        assertEquals(5000L,longer.segment("video")?.from)
        assertEquals(longer,NleEdit.speed(longer,"photo",200))
        val edited=NleEdit.update(longer,longer.clips.first().copy(visual=NleVisual(rotation=90,flipX=true,brightness=10)))
        assertEquals(90,edited.clips.first().visual.rotation)
        assertEquals(NleVisual(),edited.clips.last().visual)
        val h=NleHistory(EditState(longer,"photo"))
        h.commit(edited);h.undo()
        assertEquals(NleVisual(),h.state.project.clips.first().visual)
    }
    @Test fun projectSrtUsesFinalTrimSpeedTransitionAndVisibility(){
        val a=video("a",10000).copy(start=2000,end=10000,speed=200,
            srt=SubtitleTrack.write(listOf(Subtitle(1000,4000,"Primeira"),Subtitle(6000,8000,"Oculta depois"))),origin=2000)
        val b=video("b",5000).copy(srt=SubtitleTrack.write(listOf(Subtitle(0,1000,"Segunda"))))
        val p=NleEdit.transition(NleProject(listOf(a,b)),"a",NleTransitionKind.DISSOLVE,500)
        val cues=SubtitleTrack.project(p)
        assertEquals(listOf(Subtitle(500,2000,"Primeira"),Subtitle(3000,3500,"Oculta depois"),Subtitle(3500,4500,"Segunda")),cues)
        assertEquals(cues,SubtitleTrack.read(SubtitleTrack.write(cues),0))
        assertEquals(listOf(Subtitle(3500,4500,"Segunda")),SubtitleTrack.project(p.copy(clips=listOf(a.copy(showText=false),b))))
    }

    @Test fun extractAudioPreservesSourceAndUsesFreeTrack(){
        val v=video("v",6000).copy(start=1000,end=5000,speed=200,volume=80)
        val p=NleProject(listOf(v))
        val (extracted,id)=NleEdit.extractAudio(p,"v","voice")
        val a=extracted.audio.single()
        assertEquals("voice",id)
        assertEquals(0,extracted.clips.single().volume)
        assertEquals(v.uri,a.uri);assertEquals(v.start,a.start);assertEquals(v.end,a.end)
        assertEquals(200,a.speed);assertEquals(80,a.volume);assertEquals(0,a.audioTrack)
        assertEquals(p.total,extracted.total)
        assertEquals(extracted,NleEdit.extractAudio(extracted,"v","duplicate-extract").first)
        val music=a.copy(id="music",audioTrack=1)
        val mixed=NleEdit.add(extracted,music)
        assertEquals(2,mixed.audioTrackCount)
        assertEquals(mixed,NleEdit.audioTrack(mixed,"music",0))
        val moved=NleEdit.audioTrack(mixed,"music",2)
        assertEquals(3,moved.audioTrackCount)
        assertEquals(2,moved.audio.first{it.id=="music"}.audioTrack)
        val faded=NleEdit.fades(moved,"voice",2000,500)
        val f=faded.audio.first{it.id=="voice"}
        assertEquals(1000L,f.fadeIn);assertEquals(500L,f.fadeOut)
        val h=NleHistory(EditState(p,"v"));h.commit(extracted);h.undo()
        assertEquals(p,h.state.project)
    }
}
