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
}
