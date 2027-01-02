package com.boblost.studio

import java.util.Locale
import java.util.UUID
import kotlin.math.abs
import kotlin.math.roundToLong

/** All editing positions are integer milliseconds. Speed is an integer percentage.
 * The primary video track ripples; A2 and T1 have absolute project starts. */
enum class NleLane { VIDEO, AUDIO, TEXT }

object NleTime {
    const val MAX = 86_400_000L
    fun duration(span: Long, speed: Int): Long {
        require(span in 1..MAX && speed in 25..400)
        return ((span * 100L + speed - 1) / speed).coerceAtLeast(1)
    }
    fun sourceAt(start: Long, end: Long, local: Long, speed: Int): Long =
        (start + local.coerceAtLeast(0) * speed / 100L).coerceIn(start, end)
    fun timelineAt(sourceOffset: Long, speed: Int): Long =
        (sourceOffset.coerceAtLeast(0) * 100L / speed)
    fun frameTime(frameIndex:Long,fps:Int):Long=(frameIndex*1000L+fps.coerceAtLeast(1)-1)/fps.coerceAtLeast(1)
    fun nearestFrame(ms:Long,fps:Int):Long=frameTime((ms.coerceAtLeast(0)*fps/1000.0).roundToLong(),fps)
    fun timecode(ms: Long, fps: Int): String {
        val f = fps.coerceIn(1, 120)
        val total = ms.coerceAtLeast(0) * f / 1000L
        return String.format(Locale.ROOT, "%02d:%02d:%02d:%02d",
            total / (3600*f), total / (60*f) % 60, total / f % 60, total % f)
    }
    fun snap(value: Long, candidates: Iterable<Long>, tolerance: Long): Long =
        candidates.minByOrNull { abs(it - value) }?.takeIf { abs(it-value) <= tolerance } ?: value
    fun magnetic(value:Long,candidates:Iterable<Long>,tolerance:Long,fps:Int):Long =
        candidates.minByOrNull{abs(it-value)}?.takeIf{abs(it-value)<=tolerance}?:nearestFrame(value,fps)
    fun stepFor(visibleMs: Double, width: Float, fps: Int): Long {
        val target = visibleMs * 62.0 / width.coerceAtLeast(1f)
        val frame = (1000.0/fps.coerceAtLeast(1)).roundToLong().coerceAtLeast(1)
        return listOf(frame, frame*2, frame*5, 250L, 500L, 1000L, 2000L, 5000L, 10000L,
            30000L, 60000L, 120000L, 300000L, 600000L, 1800000L, 3600000L)
            .distinct().sorted().firstOrNull { it >= target } ?: 7200000L
    }
}

data class NleVisual(
    val rotation:Int=0, val flipX:Boolean=false, val flipY:Boolean=false,
    val brightness:Int=0, val contrast:Int=0, val saturation:Int=0
) {
    init { require(rotation in listOf(0,90,180,270)); require(brightness in -100..100 && contrast in -100..100 && saturation in -100..100) }
}
data class NleClip(
    val id: String = UUID.randomUUID().toString(),
    val lane: NleLane = NleLane.VIDEO,
    val uri: String = "",
    val name: String = "",
    val duration: Long,
    val start: Long = 0,
    val end: Long = duration,
    val at: Long = 0,
    val speed: Int = 100,
    val volume: Int = 100,
    val hasAudio: Boolean = true,
    val srt: String = "",
    val origin: Long = 0,
    val showText: Boolean = true,
    val text: String = "",
    val imageMime: String = "",
    val visual: NleVisual = NleVisual(),
    val audioTrack:Int=0, val fadeIn:Long=0, val fadeOut:Long=0
) {
    init {
        require(id.isNotBlank() && duration in 1..NleTime.MAX)
        require(start in 0 until end && end <= duration)
        require(at in 0..NleTime.MAX && speed in 25..400 && volume in 0..100)
        require(lane != NleLane.TEXT || (speed == 100 && text.isNotBlank()))
        require(lane == NleLane.TEXT || uri.isNotBlank())
        require(audioTrack in 0..2 && (lane==NleLane.AUDIO||audioTrack==0))
        require(fadeIn in 0..30_000 && fadeOut in 0..30_000)
        require(imageMime.isEmpty() || (lane==NleLane.VIDEO && !hasAudio && speed==100 && imageMime in listOf("image/jpeg","image/png","image/webp")))
    }
    val isImage get()=imageMime.isNotEmpty()
    val length: Long get() = NleTime.duration(end-start, speed)
    fun sourceAt(local: Long) = NleTime.sourceAt(start,end,local,speed)
}

data class NleSegment(val clip: NleClip, val from: Long) {
    val until: Long get() = from + clip.length
}

data class NleProject(
    val clips: List<NleClip> = emptyList(),
    val audio: List<NleClip> = emptyList(),
    val titles: List<NleClip> = emptyList(),
    val output: OutputOptions = OutputOptions(),
    val transitions: List<NleTransition> = emptyList()
) {
    val videoSegments: List<NleSegment> get() = TransitionTimeline.segments(clips, transitions)
    val total: Long get() = videoSegments.lastOrNull()?.until ?: 0L
    val all: List<NleClip> get() = clips + audio + titles
    val audioTrackCount:Int get()=(audio.maxOfOrNull{it.audioTrack}?:0)+1
    fun segments(): List<NleSegment> {
        return videoSegments +
            audio.map { NleSegment(it,it.at) } + titles.map { NleSegment(it,it.at) }
    }
    fun segment(id: String?) = segments().find { it.clip.id == id }
    fun videoAt(ms: Long): NleSegment? {
        if (clips.isEmpty()) return null
        val t = ms.coerceIn(0,(total-1).coerceAtLeast(0))
        return videoSegments.lastOrNull { t in it.from until it.until }
    }
    fun boundaries(excluding: String? = null): List<Long> =
        (listOf(0L,total) + segments().filter { it.clip.id != excluding }.flatMap { listOf(it.from,it.until) }).distinct()
    fun hasTitles() = titles.isNotEmpty() || clips.any { it.showText && it.srt.isNotBlank() }
    fun fastPreview(): Boolean = transitions.isEmpty() && audio.isEmpty() && !hasTitles() &&
        clips.all { !it.isImage && it.visual==NleVisual() && it.speed==100 && it.volume==100 && it.fadeIn==0L && it.fadeOut==0L } &&
        output.brightness==0 && output.contrast==0 && output.saturation==0 &&
        output.dimensions()==null && output.fps==0
}

/** Pure normalization. A2/T1 may have gaps, never overlap; video ripple defines
 * the end of the project. Shortening video clamps secondary items, undo restores
 * the original snapshot. No media file is modified or deleted. */
object NleEdit {
    fun normalize(project: NleProject): NleProject {
        fun fadeBound(c:NleClip)=c.copy(fadeIn=minOf(c.fadeIn,c.length/2),fadeOut=minOf(c.fadeOut,c.length/2))
        val p = project.copy(clips=project.clips.map(::fadeBound),
            transitions = TransitionTimeline.normalize(project.clips, project.transitions))
        require(p.clips.all { it.lane==NleLane.VIDEO })
        require(p.audio.all { it.lane==NleLane.AUDIO })
        require(p.titles.all { it.lane==NleLane.TEXT })
        require(p.all.map { it.id }.distinct().size == p.all.size)
        require(p.total <= NleTime.MAX)
        fun bound(items: List<NleClip>): List<NleClip> {
            var occupied = 0L
            return items.sortedBy { it.at }.mapNotNull { c ->
                val at = maxOf(occupied,c.at)
                if (at >= p.total) return@mapNotNull null
                // Limit in source time, so speed and placement remain consistent.
                val available = p.total-at
                val span = ((available*c.speed)/100L).coerceAtMost(c.end-c.start)
                if (span < 1) return@mapNotNull null
                val next = fadeBound(c.copy(at=at,end=c.start+span))
                occupied = at+next.length
                next
            }
        }
        return p.copy(audio=p.audio.groupBy{it.audioTrack}.toSortedMap().values.flatMap(::bound),titles=bound(p.titles))
    }
    private fun overlaps(p:NleProject,c:NleClip):Boolean {
        if(c.lane==NleLane.VIDEO)return false
        val list=if(c.lane==NleLane.AUDIO)p.audio.filter{it.audioTrack==c.audioTrack} else p.titles
        return list.any{it.id!=c.id && c.at<it.at+it.length && c.at+c.length>it.at}
    }
    fun canDuplicate(p:NleProject,id:String):Boolean {
        val s=p.segment(id)?:return false;val c=s.clip
        return c.lane==NleLane.VIDEO || (s.until+c.length<=p.total&&!overlaps(p,c.copy(id="__duplicate__",at=s.until)))
    }
    private fun replace(p: NleProject, c: NleClip): NleProject = when(c.lane) {
        NleLane.VIDEO -> p.copy(clips=p.clips.map { if(it.id==c.id)c else it })
        NleLane.AUDIO -> p.copy(audio=p.audio.map { if(it.id==c.id)c else it })
        NleLane.TEXT -> p.copy(titles=p.titles.map { if(it.id==c.id)c else it })
    }
    fun trim(p: NleProject,id:String,a:Long,b:Long): NleProject {
        val c=p.segment(id)?.clip ?: return p
        if(a<0 || b<=a || b>c.duration)return p
        val at=if(c.lane==NleLane.VIDEO)0L else
            (c.at + (a-c.start)*100L/c.speed).coerceAtLeast(0)
        val next=c.copy(start=a,end=b,at=at)
        if(overlaps(p,next)|| (c.lane!=NleLane.VIDEO&&next.at+next.length>p.total))return p
        return safe(p) { replace(p,next) }
    }
    fun split(p:NleProject,id:String,ms:Long,newId:String): Pair<NleProject,String> {
        val seg=p.segment(id)?:return p to id
        if(ms<=seg.from || ms>=seg.until)return p to id
        val c=seg.clip
        val at=c.sourceAt(ms-seg.from)
        if(at<=c.start||at>=c.end)return p to id
        val first=c.copy(end=at,fadeOut=0L)
        val second=c.copy(id=newId,start=at,fadeIn=0L,at=if(c.lane==NleLane.VIDEO)0L else seg.from+first.length)
        val next=safe(p) {
            when(c.lane) {
                NleLane.VIDEO -> p.copy(clips=p.clips.flatMap { if(it.id==id)listOf(first,second) else listOf(it) })
                NleLane.AUDIO -> p.copy(audio=p.audio.flatMap { if(it.id==id)listOf(first,second) else listOf(it) })
                NleLane.TEXT -> p.copy(titles=p.titles.flatMap { if(it.id==id)listOf(first,second) else listOf(it) })
            }
        }
        return next to (if(next.segment(newId)!=null)newId else id)
    }
    fun duplicate(p:NleProject,id:String,newId:String):Pair<NleProject,String> {
        val s=p.segment(id)?:return p to id
        val c=s.clip
        if(!canDuplicate(p,id))return p to id
        val copy=c.copy(id=newId,at=if(c.lane==NleLane.VIDEO)0 else s.until)
        val next=safe(p) {
            when(c.lane) {
                NleLane.VIDEO -> p.copy(clips=p.clips.flatMap { if(it.id==id)listOf(it,copy) else listOf(it) })
                NleLane.AUDIO -> p.copy(audio=p.audio+copy)
                NleLane.TEXT -> p.copy(titles=p.titles+copy)
            }
        }
        return next to (if(next.segment(newId)!=null)newId else id)
    }
    fun remove(p:NleProject,id:String) = safe(p) {
        p.copy(clips=p.clips.filterNot{it.id==id},audio=p.audio.filterNot{it.id==id},titles=p.titles.filterNot{it.id==id})
    }
    fun speed(p:NleProject,id:String,percent:Int):NleProject {
        val c=p.segment(id)?.clip ?: return p
        if(percent !in 25..400 || c.lane==NleLane.TEXT || c.isImage)return p
        val next=c.copy(speed=percent)
        if(overlaps(p,next)||c.lane!=NleLane.VIDEO&&next.at+next.length>p.total)return p
        return safe(p) { replace(p,next) }
    }
    fun volume(p:NleProject,id:String,percent:Int):NleProject {
        val c=p.segment(id)?.clip ?: return p
        if(percent !in 0..100 || c.lane==NleLane.TEXT || !c.hasAudio)return p
        return safe(p) { replace(p,c.copy(volume=percent)) }
    }
    fun move(p:NleProject,id:String,target:Long,tolerance:Long):NleProject {
        val s=p.segment(id)?:return p
        val c=s.clip
        val snap=NleTime.snap(target,p.boundaries(id),tolerance)
        return safe(p) {
            if(c.lane==NleLane.VIDEO) {
                val remaining=p.clips.filterNot{it.id==id}.toMutableList()
                var pos=0L
                val index=remaining.indexOfFirst { v ->
                    val hit=snap < pos+v.length/2
                    pos+=v.length;hit
                }.let { if(it<0)remaining.size else it }
                remaining.add(index,c)
                p.copy(clips=remaining)
            } else {
                val max=(p.total-c.length).coerceAtLeast(0)
                val at=snap.coerceIn(0,max)
                val others=if(c.lane==NleLane.AUDIO)p.audio.filter{it.audioTrack==c.audioTrack} else p.titles
                // Reject an overlapping move instead of silently shifting other clips.
                if(others.any{it.id!=id && at<it.at+it.length && at+c.length>it.at})p
                else replace(p,c.copy(at=at))
            }
        }
    }
    fun fades(p:NleProject,id:String,fadeIn:Long,fadeOut:Long):NleProject {
        val c=p.segment(id)?.clip?:return p
        if(!c.hasAudio||c.lane==NleLane.TEXT)return p
        return safe(p){replace(p,c.copy(fadeIn=fadeIn.coerceIn(0,minOf(30_000L,c.length/2)),
            fadeOut=fadeOut.coerceIn(0,minOf(30_000L,c.length/2))))}
    }
    fun audioTrack(p:NleProject,id:String,track:Int):NleProject{
        val c=p.segment(id)?.clip?:return p
        if(c.lane!=NleLane.AUDIO||track !in 0..2)return p
        val next=c.copy(audioTrack=track)
        return if(overlaps(p,next))p else safe(p){replace(p,next)}
    }
    fun availableAudioTrack(p:NleProject,c:NleClip):Int?=(0..2).firstOrNull{!overlaps(p,c.copy(audioTrack=it))}
    fun extractAudio(p:NleProject,id:String,newId:String):Pair<NleProject,String>{
        val seg=p.segment(id)?:return p to id
        val c=seg.clip
        if(c.lane!=NleLane.VIDEO||!c.hasAudio||c.volume==0)return p to id
        val incoming=p.transitions.firstOrNull{it.rightId==id}?.duration?:0L
        val outgoing=p.transitions.firstOrNull{it.leftId==id}?.duration?:0L
        val a=NleClip(id=newId,lane=NleLane.AUDIO,uri=c.uri,name="Áudio • ${c.name}",duration=c.duration,
            start=c.start,end=c.end,at=seg.from,speed=c.speed,volume=c.volume,hasAudio=true,
            fadeIn=maxOf(c.fadeIn,incoming),fadeOut=maxOf(c.fadeOut,outgoing))
        val track=availableAudioTrack(p,a)?:return p to id
        val next=safe(p){p.copy(clips=p.clips.map{if(it.id==id)it.copy(volume=0)else it},
            audio=p.audio+a.copy(audioTrack=track))}
        return next to if(next.segment(newId)!=null)newId else id
    }
    fun transition(p:NleProject,leftId:String, kind:NleTransitionKind, duration:Long, all:Boolean=false):NleProject=safe(p){
        val pairs=p.clips.zipWithNext().filter { all || it.first.id==leftId }
        val updated=p.transitions.filterNot { t -> pairs.any{ it.first.id==t.leftId && it.second.id==t.rightId } } +
            pairs.map { (a,b) -> NleTransition(a.id,b.id,kind,duration) }
        p.copy(transitions=updated)
    }
    fun imageDuration(p:NleProject,id:String,duration:Long):NleProject{
        val c=p.segment(id)?.clip?:return p
        if(!c.isImage || duration !in 100L..60_000L)return p
        return safe(p){replace(p,c.copy(duration=duration,start=0,end=duration))}
    }
    fun update(p:NleProject,c:NleClip)=safe(p){replace(p,c)}
    fun add(p:NleProject,c:NleClip):NleProject=safe(p){
        if(overlaps(p,c))return@safe p
        when(c.lane){
            NleLane.VIDEO->p.copy(clips=p.clips+c)
            NleLane.AUDIO->p.copy(audio=p.audio+c)
            NleLane.TEXT->p.copy(titles=p.titles+c)
        }
    }
    private inline fun safe(previous:NleProject,block:()->NleProject):NleProject =
        runCatching { normalize(block()) }.getOrDefault(previous)
}

data class TrimFrame(val id:String,val sourceMs:Long)

data class EditState(
    val project:NleProject=NleProject(),
    val selectedId:String?=null,
    val playhead:Long=0,
    val revision:Long=0,
    val seekRevision:Long=0,
    val busy:Boolean=false,
    val note:String="",
    val playing:Boolean=false,
    val exporting:Boolean=false,
    val previewReady:Boolean=false,
    val trimFrame:TrimFrame?=null,
    val progress:Int?=null,
    val canUndo:Boolean=false,
    val canRedo:Boolean=false
) {
    val clips get()=project.clips
    val total get()=project.total
    val cut get()=project.segment(selectedId)?.clip
    val index get()=clips.indexOfFirst{it.id==selectedId}.coerceAtLeast(0)
}

/** Undo/redo includes selection and playhead, but never playback ticks or
 * intermediate pointer movement. One gesture = one history transaction. */
class NleHistory(initial:EditState) {
    private val past=ArrayDeque<EditState>()
    private val future=ArrayDeque<EditState>()
    var state=normalize(initial)
        private set
    private fun normalize(s:EditState):EditState {
        val p=NleEdit.normalize(s.project)
        val id=s.selectedId?.takeIf{p.segment(it)!=null}?:p.clips.firstOrNull()?.id
        return s.copy(project=p,selectedId=id,playhead=s.playhead.coerceIn(0,p.total),
            canUndo=past.isNotEmpty(),canRedo=future.isNotEmpty())
    }
    fun commit(project:NleProject,id:String?=state.selectedId,at:Long=state.playhead):EditState {
        if(state.busy)return state
        if(project==state.project){
            if(state.trimFrame!=null)state=state.copy(trimFrame=null,seekRevision=state.seekRevision+1)
            return state
        }
        if(past.size>=40)past.removeFirst()
        past.addLast(state.copy(playing=false,note=""));future.clear()
        state=normalize(state.copy(project=project,selectedId=id,playhead=at,playing=false,previewReady=false,trimFrame=null,
            revision=state.revision+1,seekRevision=state.seekRevision+1,note=""))
        return state
    }
    fun transient(update:(EditState)->EditState):EditState {
        val next=update(state)
        require(next.project==state.project)
        state=next.copy(playhead=next.playhead.coerceIn(0,state.total),
            selectedId=next.selectedId?.takeIf { id -> state.project.all.any { it.id==id } } ?: state.project.clips.firstOrNull()?.id,
            canUndo=past.isNotEmpty(),canRedo=future.isNotEmpty())
        return state
    }
    fun undo():EditState {
        if(state.busy||past.isEmpty())return state
        future.addLast(state.copy(playing=false,note=""))
        val old=past.removeLast()
        state=normalize(old.copy(revision=state.revision+1,seekRevision=state.seekRevision+1,playing=false,previewReady=false,trimFrame=null))
        return state
    }
    fun redo():EditState {
        if(state.busy||future.isEmpty())return state
        past.addLast(state.copy(playing=false,note=""))
        val next=future.removeLast()
        state=normalize(next.copy(revision=state.revision+1,seekRevision=state.seekRevision+1,playing=false,previewReady=false,trimFrame=null))
        return state
    }
}
