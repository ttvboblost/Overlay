package com.boblost.studio

data class Subtitle(val from: Long, val until: Long, val text: String)

object SubtitleTrack {
    private val timing = Regex("""(\d{2,}):(\d{2}):(\d{2})[,.](\d{3})\s+-->\s+(\d{2,}):(\d{2}):(\d{2})[,.](\d{3})""")

    fun read(srt: String, origin: Long): List<Subtitle> =
        srt.replace("\r", "").trim().split(Regex("\n[ \t]*\n")).mapNotNull { block ->
            val rows = block.lines()
            val line = rows.indexOfFirst { it.contains("-->") }
            if (line < 0) return@mapNotNull null
            val parts = timing.matchEntire(rows[line].trim())?.groupValues ?: return@mapNotNull null
            fun ms(i: Int) = origin + parts[i].toLong() * 3600000L +
                parts[i + 1].toLong() * 60000 + parts[i + 2].toLong() * 1000 + parts[i + 3].toLong()
            val text = rows.drop(line + 1).joinToString(" ").trim()
            val start = ms(1)
            val end = ms(5)
            if (text.isBlank() || end <= start) null else Subtitle(start, end, text)
        }.sortedBy { it.from }

    fun window(cues: List<Subtitle>, start: Long, end: Long, offset: Long): List<Subtitle> =
        cues.mapNotNull {
            val a = maxOf(start, it.from)
            val b = minOf(end, it.until)
            if (a >= b) null else Subtitle(a - start + offset, b - start + offset, it.text)
        }

    /** One source of truth for burned captions and project SRT, including
     * trims, speed changes, visibility, and transition overlap. */
    fun project(p:NleProject):List<Subtitle>{
        val cues=p.videoSegments.flatMap { seg->
            val c=seg.clip
            if(!c.showText||c.srt.isBlank())emptyList()else
                window(read(c.srt,c.origin),c.start,c.end,0).map{
                    Subtitle(seg.from+NleTime.timelineAt(it.from,c.speed),
                        minOf(seg.until,seg.from+NleTime.timelineAt(it.until,c.speed)),it.text)
                }.filter{it.until>it.from}
        }.sortedBy{it.from}
        // A transition can create overlapping captions. Match a single
        // displayed caption at every instant, preferring the newest start.
        val boundaries=cues.flatMap{listOf(it.from,it.until)}.distinct().sorted()
        val result=mutableListOf<Subtitle>()
        val active=java.util.PriorityQueue<Int>(compareByDescending<Int>{cues[it].from}.thenByDescending{it})
        var i=0
        for((start,end) in boundaries.zipWithNext()){
            while(i<cues.size&&cues[i].from<=start)active.add(i++)
            while(active.isNotEmpty()&&cues[active.peek()].until<=start)active.poll()
            val cue=active.peek()?.let{cues[it]}?:continue
            val last=result.lastOrNull()
            if(last!=null&&last.until==start&&last.text==cue.text)
                result[result.lastIndex]=last.copy(until=end)
            else result+=Subtitle(start,end,cue.text)
        }
        return result
    }

    fun write(cues: List<Subtitle>): String {
        fun stamp(ms: Long) = String.format(java.util.Locale.ROOT, "%02d:%02d:%02d,%03d",
            ms / 3600000, ms / 60000 % 60, ms / 1000 % 60, ms % 1000)
        return cues.mapIndexed { index, cue ->
            "${index + 1}\n${stamp(cue.from)} --> ${stamp(cue.until)}\n${cue.text}\n"
        }.joinToString("\n")
    }

    fun at(cues: List<Subtitle>, time: Long): Subtitle? {
        val i = cues.binarySearchBy(time) { it.from }
        return cues.getOrNull(if (i >= 0) i else -i - 2)?.takeIf { time < it.until }
    }
}
