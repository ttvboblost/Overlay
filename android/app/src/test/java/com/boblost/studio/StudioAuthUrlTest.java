package com.boblost.studio;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import org.junit.Test;

public class StudioAuthUrlTest {
    private static final String URL = "https://bob-lost-studio.onrender.com/auth/native/open?id="
        + "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";

    @Test public void onlyCanonicalStudioAuthStartCanOpen() {
        assertTrue(StudioAuthUrl.accepts(URL));
        assertFalse(StudioAuthUrl.accepts(null));
        assertFalse(StudioAuthUrl.accepts(URL.replace("https:", "http:")));
        assertFalse(StudioAuthUrl.accepts(URL.replace(".com/", ".com:443/")));
        assertFalse(StudioAuthUrl.accepts(URL.replace(".com/", ".com@other.example/")));
        assertFalse(StudioAuthUrl.accepts(URL.replace("/open?", "/exchange?")));
        assertFalse(StudioAuthUrl.accepts(URL + "#extra"));
        assertFalse(StudioAuthUrl.accepts(URL + "&extra=1"));
    }
}
