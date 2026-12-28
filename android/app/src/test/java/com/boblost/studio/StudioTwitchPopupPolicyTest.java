package com.boblost.studio;

import org.junit.Test;
import static org.junit.Assert.*;

public class StudioTwitchPopupPolicyTest {
    @Test public void acceptsOnlyUserGestureOnCanonicalStudio() {
        assertTrue(StudioTwitchPopupPolicy.canOpen("https://bob-lost-studio.onrender.com/?bls_native=1", true, false));
        assertFalse(StudioTwitchPopupPolicy.canOpen("https://bob-lost-studio.onrender.com/", false, false));
        assertFalse(StudioTwitchPopupPolicy.canOpen("https://bob-lost-studio.onrender.com/", true, true));
        assertFalse(StudioTwitchPopupPolicy.canOpen("https://bob-lost-studio.onrender.com.evil.example/", true, false));
        assertFalse(StudioTwitchPopupPolicy.canOpen("http://bob-lost-studio.onrender.com/", true, false));
    }

    @Test public void onlyOfficialHttpsTwitchDocuments() {
        for (String ok : new String[]{"https://twitch.tv", "https://id.twitch.tv/oauth2/authorize",
            "https://passport.twitch.tv", "https://www.twitch.tv/login", "https://embed.twitch.tv:443/"}) {
            assertTrue(ok, StudioTwitchPopupPolicy.twitchOrigin(ok));
        }
        for (String bad : new String[]{"http://twitch.tv", "https://twitch.tv.evil.test", "https://eviltwitch.tv",
            "https://id.twitch.tv@evil.test", "https://evil.test@id.twitch.tv", "https://id.twitch.tv:80",
            "https://twitch.tv./", "javascript:alert(1)", "intent://twitch.tv", "file:///tmp", "about:blank"}) {
            assertFalse(bad, StudioTwitchPopupPolicy.twitchOrigin(bad));
        }
    }
}
