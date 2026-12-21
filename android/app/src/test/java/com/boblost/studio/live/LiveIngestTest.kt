package com.boblost.studio.live

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class LiveIngestTest {
    @Test fun allowsSecureDestinationsFromDifferentProviders() {
        assertTrue(isSecureLiveIngest("rtmps://live.restream.io:443/live/fixture"))
        assertTrue(isSecureLiveIngest("rtmps://broadcast.example.invalid/app/fixture"))
    }

    @Test fun rejectsCleartextAndIncompleteDestinationWithoutNetworking() {
        assertFalse(isSecureLiveIngest("rtmp://broadcast.example.invalid/app/fixture"))
        assertFalse(isSecureLiveIngest("rtmps:///app/fixture"))
        assertFalse(isSecureLiveIngest("rtmps://broadcast.example.invalid:0/app/fixture"))
        assertFalse(isSecureLiveIngest("rtmps://broadcast.example.invalid/"))
        assertFalse(isSecureLiveIngest("rtmps://user@broadcast.example.invalid/app/fixture"))
        assertFalse(isSecureLiveIngest("rtmps://broadcast.example.invalid/app/fixture#fragment"))
    }
}
