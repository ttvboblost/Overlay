package com.boblost.studio

/** Offline selection based on subtitle density, lexical variety and pauses. */
object LocalCuts {
    data class Pick(val start: Long, val end: Long, val score: Int)
    private val word = Regex("""[\p{L}\p{N}]+""")

    fun find(lines: List<Subtitle>, first: Long, last: Long, short: Boolean): List<Pick> {
        val low = if (short) 30000L else 300000L
        val high = if (short) 60000L else 900000L
        if (last - first < low) return emptyList()
        val visible = SubtitleTrack.window(lines, first, last, first)
        val candidates = mutableListOf<Pick>()
        var next = first
        for (i in visible.indices) {
            val start = visible[i].from
            if (start < next || last - start < low) continue
            next = start + low / 6
            val terms = HashSet<String>()
            var count = 0
            var spoken = 0L
            var best: Pick? = null
            var previousEnd = start
            for (j in i until visible.size) {
                val line = visible[j]
                if (line.until - start > high) break
                if (line.from - previousEnd > low / 3) break
                spoken += maxOf(0L, line.until - maxOf(previousEnd, line.from))
                previousEnd = maxOf(previousEnd, line.until)
                word.findAll(line.text.lowercase()).forEach { terms.add(it.value); count++ }
                val length = line.until - start
                if (length < low || count == 0) continue
                val density = (spoken * 55 / length).toInt()
                val diversity = 30 * terms.size / count
                val ending = if (line.text.lastOrNull() in listOf('.', '!', '?')) 15 else 0
                val score = (density + diversity + ending).coerceIn(0, 100)
                if (best == null || score > best.score) best = Pick(start, line.until, score)
            }
            best?.let { candidates.add(it) }
        }
        val result = mutableListOf<Pick>()
        for (pick in candidates.sortedByDescending { it.score }) {
            if (result.none { it.start < pick.end && it.end > pick.start }) result.add(pick)
            if (result.size == 5) break
        }
        return result.sortedBy { it.start }
    }
}
