package com.boblost.studio.live

import org.junit.Test
import org.junit.Assert.assertThrows

class LiveStudioOriginTest {
    @Test
    fun admitsOnlyTheStudioHttpsApiOrigin() {
        LiveApi.requireAllowed("https://bob-lost-studio.onrender.com")
        LiveApi.requireAllowed("https://bob-lost-studio.onrender.com:443/")
        for (url in listOf(
            "http://bob-lost-studio.onrender.com",
            "https://bob-lost-live-qa.onrender.com",
            "https://unrelated.example",
            "https://bob-lost-studio.onrender.com:444",
            "https://bob-lost-studio.onrender.com/studio/room",
            "https://bob-lost-studio.onrender.com/?query=1"
        )) assertThrows(IllegalArgumentException::class.java) { LiveApi.requireAllowed(url) }
    }
}
