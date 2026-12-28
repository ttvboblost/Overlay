package com.boblost.studio;

import static androidx.test.espresso.Espresso.onView;
import static androidx.test.espresso.action.ViewActions.click;
import static androidx.test.espresso.assertion.ViewAssertions.matches;
import static androidx.test.espresso.matcher.ViewMatchers.isAssignableFrom;
import static androidx.test.espresso.matcher.ViewMatchers.isDisplayed;
import static androidx.test.espresso.matcher.ViewMatchers.withText;
import static org.junit.Assert.*;
import android.os.SystemClock;
import android.view.View;
import android.webkit.CookieManager;
import android.webkit.WebView;
import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import java.util.concurrent.atomic.AtomicBoolean;
import org.junit.Test;
import org.junit.runner.RunWith;

@androidx.annotation.RequiresApi(26)
@RunWith(AndroidJUnit4.class)
public class StudioTwitchPopupTest {
    @Test public void realTouchOpensChildWithoutReplacingStudio() {
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            // No actual Twitch/Studio requests or credentials. This synthetic page
            // uses the production origin to exercise the same native popup gate.
            String origin = "https://bob-lost-studio.onrender.com/";
            scenario.onActivity(a -> {
                WebView main = a.getBridge().getWebView();
                assertTrue(main.getSettings().supportMultipleWindows());
                assertTrue(CookieManager.getInstance().acceptThirdPartyCookies(main));
                main.loadDataWithBaseURL(origin,
                    "<html><meta name='viewport' content='width=device-width,initial-scale=1'>"
                    + "<button style='position:fixed;inset:0;width:100%;height:100%' "
                    + "onclick=\"window.open('about:blank','twitchfixture','popup')\">Entrar</button>",
                    "text/html", "utf-8", null);
            });
            AtomicBoolean ready = new AtomicBoolean(false);
            long deadline = SystemClock.elapsedRealtime() + 10000;
            while (SystemClock.elapsedRealtime() < deadline && !ready.get()) {
                scenario.onActivity(a -> a.getBridge().getWebView().evaluateJavascript(
                    "document.querySelector('button')?.textContent", r -> ready.set("\"Entrar\"".equals(r))));
                SystemClock.sleep(150);
            }
            assertTrue("Fixture loaded", ready.get());
            onView(isAssignableFrom(WebView.class)).perform(click());
            onView(withText("Voltar ao Studio")).check(matches(isDisplayed()));
            scenario.onActivity(a -> {
                WebView main = a.getBridge().getWebView();
                StudioTwitchPopupChromeClient client = (StudioTwitchPopupChromeClient) main.getWebChromeClient();
                WebView popup = client.popupWebView();
                assertNotNull(popup);
                assertNotSame(main, popup);
                assertEquals(View.INVISIBLE, popup.getVisibility());
                assertFalse(popup.getSettings().getAllowFileAccess());
                assertFalse(popup.getSettings().getAllowContentAccess());
                assertEquals(origin, main.getUrl());
            });
            onView(withText("Voltar ao Studio")).perform(click());
            scenario.onActivity(a -> {
                WebView main = a.getBridge().getWebView();
                StudioTwitchPopupChromeClient client = (StudioTwitchPopupChromeClient) main.getWebChromeClient();
                assertNull(client.popupWebView());
                assertEquals(origin, main.getUrl());
            });
        }
    }
}
