package com.boblost.studio

/** A transition belongs to an adjacent pair, not an index. It never mutates
 * original media. In/Out and speed remain in source time. */
enum class NleTransitionKind(val label: String) {
    NONE("Corte"), DISSOLVE("Dissolução"), DIP("Fade preto"),
    SLIDE("Deslize"), ZOOM("Zoom")
}
data class NleTransition(val leftId:String,val rightId:String,
                         val kind:NleTransitionKind,val duration:Long)
data class NleTransitionWindow(val transition:NleTransition,val from:Long,val until:Long,
                               val outgoingLane:Int) {
    fun progress(time:Long) = ((time-from).toDouble()/(until-from)).coerceIn(0.0,1.0).toFloat()
}
object TransitionTimeline {
    const val MIN_MS=100L
    const val MAX_MS=2000L
    fun normalize(clips:List<NleClip>,requested:List<NleTransition>):List<NleTransition> =
        clips.zipWithNext().mapNotNull { (a,b) ->
            val t=requested.lastOrNull{it.leftId==a.id&&it.rightId==b.id}
                ?.takeIf{it.kind!=NleTransitionKind.NONE}?:return@mapNotNull null
            // At most half of each clip; never require three video decoders.
            val max=minOf(MAX_MS,a.length/2,b.length/2)
            if(max<MIN_MS)null else t.copy(duration=t.duration.coerceIn(MIN_MS,max))
        }
    fun segments(clips:List<NleClip>,requested:List<NleTransition>):List<NleSegment>{
        val transitions=normalize(clips,requested).associateBy{it.leftId}
        var pos=0L
        return clips.map { c -> NleSegment(c,pos).also {
            pos+=c.length-(transitions[c.id]?.duration?:0)
        }}
    }
    fun windows(project:NleProject):List<NleTransitionWindow>{
        val segs=project.videoSegments
        val transitions=normalize(project.clips,project.transitions).associateBy{it.leftId}
        return segs.zipWithNext().mapIndexedNotNull { i,(a,b)->
            val t=transitions[a.clip.id]?:return@mapIndexedNotNull null
            NleTransitionWindow(t,b.from,a.until,i%2)
        }
    }
    /** Linear complementary gain, avoids doubling signal during overlap. */
    fun gain(timeMs:Long,lengthMs:Long,fadeIn:Long,fadeOut:Long):Float {
        val head=if(fadeIn>0) (timeMs.toFloat()/fadeIn).coerceIn(0f,1f) else 1f
        val tail=if(fadeOut>0) ((lengthMs-timeMs).toFloat()/fadeOut).coerceIn(0f,1f) else 1f
        return minOf(head,tail)
    }
    data class Layer(val alpha:Float,val x:Float=0f,val scale:Float=1f)
    /** Input 0 is the upper layer in Media3. Background gaps must be hidden. */
    fun layer(project:NleProject,input:Int,time:Long):Layer = layer(project.videoSegments,windows(project),input,time)
    fun layer(segments:List<NleSegment>,windows:List<NleTransitionWindow>,input:Int,time:Long):Layer {
        if(segments.withIndex().none{(i,s)-> i%2==input && time in s.from until s.until})return Layer(0f)
        val w=windows.firstOrNull{time in it.from until it.until}?:return Layer(1f)
        val t=w.progress(time)
        val outgoing=input==w.outgoingLane
        val visibility=if(outgoing)1f-t else t
        return when(w.transition.kind){
            NleTransitionKind.DIP -> Layer(if(outgoing)(1f-2f*t).coerceAtLeast(0f) else (2f*t-1f).coerceAtLeast(0f))
            // Only top texture needs alpha blending; opaque bottom supplies the inverse weight.
            NleTransitionKind.DISSOLVE -> Layer(if(input==0)visibility else 1f)
            NleTransitionKind.SLIDE -> Layer(1f,if(input==0){if(outgoing)-2f*t else 2f*(1f-t)}else 0f)
            NleTransitionKind.ZOOM -> Layer(if(input==0)visibility else 1f,scale=if(input==0)1f+.18f*(1f-visibility)else 1f)
            NleTransitionKind.NONE -> Layer(1f)
        }
    }
}
