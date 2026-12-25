package com.boblost.studio.live

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class ScreenPlacementTest {
    @Test fun legacyFullscreenDoesNotMoveOrInvertTheTexture() {
        val p = ScreenPlacement.FULLSCREEN
        val uv = checkNotNull(p.inputUv(.25f, .75f))
        assertEquals(.25f, uv.first, .0001f)
        assertEquals(.75f, uv.second, .0001f)
    }

    @Test fun asymmetricEditorCoordinatesMapToTheCorrectGlRegion() {
        val p = checkNotNull(ScreenPlacement.normalized(25f, 75f, 40f, 20f))
        assertEquals(.05f, p.left, .0001f)
        assertEquals(.65f, p.top, .0001f)
        val center = checkNotNull(p.inputUv(.25f, .25f))
        assertEquals(.5f, center.first, .0001f)
        assertEquals(.5f, center.second, .0001f)
        assertNull(p.inputUv(.25f, .75f))
        assertNull(ScreenPlacement.BLACK.inputUv(.5f, .5f))
    }

    @Test fun geometryRejectsInvalidDimensionsBeforeTheRenderer() {
        assertNull(ScreenPlacement.normalized(Float.NaN, 50f, 40f, 20f))
        assertNull(ScreenPlacement.normalized(50f, 50f, 0f, 20f))
        assertNull(ScreenPlacement.normalized(50f, 50f, 40f, Float.POSITIVE_INFINITY))
    }
}
