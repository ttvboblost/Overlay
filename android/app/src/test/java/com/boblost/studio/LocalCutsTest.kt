package com.boblost.studio

import org.junit.Assert.*
import org.junit.Test

class LocalCutsTest {
    private val cues = List(600) { i -> Subtitle(i * 1000L, i * 1000L + 900, "Frase $i!") }

    @Test fun shortClipsStayDisjointAndInBounds() {
        val picks = LocalCuts.find(cues, 12300, 200000, true)
        assertTrue(picks.size in 2..5)
        assertTrue(picks.all { it.start >= 12300 && it.end <= 200000 && it.end - it.start in 30000L..60000L })
        assertTrue(picks.zipWithNext().all { (a, b) -> a.end <= b.start })
    }
    @Test fun longClip() {
        val picks = LocalCuts.find(cues, 0, 600000, false)
        assertTrue(picks.isNotEmpty())
        assertTrue(picks.all { it.end - it.start in 300000L..900000L })
    }
    @Test fun sparseAndShortInputs() {
        assertTrue(LocalCuts.find(cues, 0, 10000, true).isEmpty())
        assertTrue(LocalCuts.find(listOf(cues[0], cues[40]), 0, 60000, true).isEmpty())
    }
}
