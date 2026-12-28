package com.boblost.studio

import org.junit.Assert.*
import org.junit.Test

class SubtitleTrackTest {
    private val input = "1\r\n00:00:00,500 --> 00:00:02,000\r\nUma\r\nfrase\r\n\r\n2\r\n00:00:03,000 --> 00:00:04,000\r\nFim"
    @Test fun roundTrip() {
        val cues = SubtitleTrack.read(input, 0)
        assertEquals(2, cues.size)
        assertEquals("Uma frase", cues.first().text)
        assertEquals(cues, SubtitleTrack.read(SubtitleTrack.write(cues), 0))
    }

    @Test fun trimmedAndReordered() {
        val cues = SubtitleTrack.read(input, 10000)
        val out = SubtitleTrack.window(cues, 11000, 13500, 2500)
        assertEquals(listOf(Subtitle(2500, 3500, "Uma frase"), Subtitle(4500, 5000, "Fim")), out)
        assertNull(SubtitleTrack.at(out, 2499))
        assertEquals("Uma frase", SubtitleTrack.at(out, 2500)?.text)
        assertNull(SubtitleTrack.at(out, 3500))
        assertEquals("Fim", SubtitleTrack.at(out, 4999)?.text)
        assertNull(SubtitleTrack.at(out, 5000))
    }

    @Test fun invalidLines() {
        assertTrue(SubtitleTrack.read("not an SRT", 0).isEmpty())
        assertTrue(SubtitleTrack.read("00:00:02,000 --> 00:00:01,000\nX", 0).isEmpty())
    }
}
