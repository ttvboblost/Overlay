package com.boblost.studio.live

import org.junit.Assert.assertEquals
import org.junit.Test

class FacecamOrientationTest {
    @Test fun frontLensCompensatesAllPhysicalOrientations() {
        assertEquals(listOf(270,180,90,0), listOf(0,90,180,270).map { relativeFacecamRotation(270,it,true) })
    }
    @Test fun rearLensCompensatesAllPhysicalOrientations() {
        assertEquals(listOf(90,180,270,0), listOf(0,90,180,270).map { relativeFacecamRotation(90,it,false) })
    }
}
