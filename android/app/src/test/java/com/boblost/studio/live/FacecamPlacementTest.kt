package com.boblost.studio.live

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class FacecamPlacementTest {
    @Test fun pinnedDefaultIsVisible() {
        val p = FacecamPlacement.DEFAULT
        assertEquals(70f, p.left, 0.01f)
        assertEquals(65f, p.top, 0.01f)
    }
    @Test fun invalidGeometryCannotReachRenderer() {
        assertNull(FacecamPlacement.normalized(Float.NaN, 0f, 20f, 20f))
        assertNull(FacecamPlacement.normalized(50f, 50f, 0f, 20f))
        assertNull(FacecamPlacement.normalized(50f, 50f, 101f, 20f))
    }
    @Test fun placementKeepsTheWholePanelInFrame() {
        val p = checkNotNull(FacecamPlacement.normalized(100f, 0f, 24f, 30f))
        assertEquals(76f, p.left, 0.01f)
        assertEquals(0f, p.top, 0.01f)
    }
}
