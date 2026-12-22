package com.boblost.studio.live

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class LiveOutputTargetsTest {
    private val relay = "rtmp:aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee"
    private val targets = listOf("youtube", "twitch", relay)
    private val ingests = mapOf(
        "youtube" to "rtmps://a.rtmps.youtube.com/live2/test-video",
        "twitch" to "rtmps://ingest.global-contribute.live-video.net/app/test-twitch",
        relay to "rtmp://relay.example/live/test-relay",
    )

    @Test fun validatedSelectionRequiresAllAndOnlyTheRequestedOutputs() {
        assertTrue(isValidSelectedIngests(targets, ingests, true))
        assertFalse(isValidSelectedIngests(targets, ingests, false))
        assertFalse(isValidSelectedIngests(targets, ingests - relay, true))
        assertFalse(isValidSelectedIngests(targets, ingests + ("kick" to "rtmps://kick.example/live/key"), true))
        assertFalse(isValidSelectedIngests(targets, ingests + ("youtube" to "rtmp://youtube.example/live/key"), true))
        assertFalse(isValidSelectedIngests(targets, ingests + (relay to ingests.getValue("twitch")), true))
        assertFalse(validOutputTargets(listOf("twitch", "twitch")))
        assertFalse(validOutputTargets(listOf("youtube", "rtmps://example.test/live/key")))
    }

    @Test fun onlyKnownDirectTwitchEndpointsCanReceiveSeparateMusic() {
        assertTrue(isDirectTwitchVodIngest(ingests.getValue("twitch")))
        assertTrue(isDirectTwitchVodIngest("rtmps://live.twitch.tv:443/app/key"))
        for (other in listOf("rtmp://live.twitch.tv/app/key", "rtmps://live.twitch.tv.example.com/app/key",
                "rtmps://live.twitch.tv:444/app/key", "rtmps://live.twitch.tv/other/key", ingests.getValue("youtube"),
                "rtmps://relay.example/live/key")) {
            assertFalse(isDirectTwitchVodIngest(other))
        }
    }
}
