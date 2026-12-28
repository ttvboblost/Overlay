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
