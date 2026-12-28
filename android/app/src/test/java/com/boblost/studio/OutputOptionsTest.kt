package com.boblost.studio

import org.junit.Assert.*
import org.junit.Test

class OutputOptionsTest {
    @Test fun keepOriginal() {
        assertNull(OutputOptions().dimensions())
        assertFalse(OutputOptions().silent)
    }
    @Test fun landscape() {
        assertEquals(1920 to 1080, OutputOptions("16:9").dimensions())
        assertEquals(1280 to 720, OutputOptions("16:9", 720).dimensions())
    }
    @Test fun portrait() {
        assertEquals(1080 to 1920, OutputOptions("9:16").dimensions())
        assertEquals(720 to 1280, OutputOptions("9:16", 720).dimensions())
    }
    @Test fun square() {
        assertEquals(1080 to 1080, OutputOptions("1:1").dimensions())
    }
}
