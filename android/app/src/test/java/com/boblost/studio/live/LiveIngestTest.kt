package com.boblost.studio.live

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class LiveIngestTest {
    @Test fun allowsSecureDestinationsFromDifferentProviders() {
        assertTrue(isValidLiveIngest("rtmps://live.restream.io:443/live/fixture"))
        assertTrue(isValidLiveIngest("rtmps://broadcast.example.invalid/app/fixture"))
    }

    @Test fun acceptsPlainRtmpOnlyWhenExplicitlyAllowed() {
        assertTrue(isValidLiveIngest("rtmp://broadcast.example.invalid:1935/app/fixture", true))
        assertFalse(isValidLiveIngest("rtmp://broadcast.example.invalid/app/fixture"))
        assertFalse(isValidLiveIngest("rtmp://user@broadcast.example.invalid/app/fixture", true))
        assertFalse(isValidLiveIngest("rtmp://broadcast.example.invalid/app/fixture?secret=fixture", true))
        assertFalse(isValidLiveIngest("https://broadcast.example.invalid/app/fixture", true))
    }

    @Test fun rejectsIncompleteDestinationWithoutNetworking() {
        assertFalse(isValidLiveIngest("rtmp://broadcast.example.invalid/app/fixture"))
        assertFalse(isValidLiveIngest("rtmps:///app/fixture"))
        assertFalse(isValidLiveIngest("rtmps://broadcast.example.invalid:0/app/fixture"))
        assertFalse(isValidLiveIngest("rtmps://broadcast.example.invalid/"))
        assertFalse(isValidLiveIngest("rtmps://user@broadcast.example.invalid/app/fixture"))
        assertFalse(isValidLiveIngest("rtmps://broadcast.example.invalid/app/fixture#fragment"))
    }
}
