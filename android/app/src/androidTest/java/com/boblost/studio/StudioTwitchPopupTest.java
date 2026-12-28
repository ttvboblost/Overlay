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
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.filters.SdkSuppress;
import java.io.ByteArrayInputStream;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.Test;
import org.junit.runner.RunWith;

@SdkSuppress(minSdkVersion = 26)
@RunWith(AndroidJUnit4.class)
public class StudioTwitchPopupTest {
    private static final String STUDIO = "https://bob-lost-studio.onrender.com/__popup_fixture";
    private static final String EMBED = "https://embed.twitch.tv/__popup_fixture";

    @Test public void realTouchOpensChildWithoutReplacingStudio() {
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            // Intercept every request: no real Studio or Twitch data leaves this
            // emulator. Use loadUrl rather than loadDataWithBaseURL so Android's
            // actual visible top-level URL is the canonical Studio origin.
            scenario.onActivity(a -> {
                WebView main = a.getBridge().getWebView();
                assertTrue(main.getSettings().supportMultipleWindows());
                assertTrue(CookieManager.getInstance().acceptThirdPartyCookies(main));
                main.setWebViewClient(new WebViewClient() {
                    @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest req) {
                        String url = req.getUrl().toString();
                        String body = "";
                        if (STUDIO.equals(url)) body = "<!doctype html><meta name='viewport' content='width=device-width,initial-scale=1'>"
                            + "<script>window.fixtureReady=false;window.fixtureClicked=false;"
                            + "addEventListener('message',function(e){if(e.origin==='https://embed.twitch.tv'){"
                            + "if(e.data==='ready')window.fixtureReady=true;if(e.data==='clicked')window.fixtureClicked=true;}});</script>"
                            + "<iframe style='position:fixed;inset:0;border:0;width:100%;height:100%' src='" + EMBED + "'></iframe>";
                        if (EMBED.equals(url)) body = "<!doctype html><meta name='viewport' content='width=device-width,initial-scale=1'>"
                            + "<button style='position:fixed;inset:0;width:100%;height:100%' "
                            + "onclick=\"parent.postMessage('clicked','https://bob-lost-studio.onrender.com');"
                            + "window.open('about:blank','twitchfixture','popup')\">Entrar</button>"
                            + "<script>parent.postMessage('ready','https://bob-lost-studio.onrender.com')</script>";
                        return new WebResourceResponse("text/html", "utf-8",
                            new ByteArrayInputStream(body.getBytes(StandardCharsets.UTF_8)));
                    }
                });
                main.loadUrl(STUDIO);
            });
            AtomicBoolean ready = new AtomicBoolean(false);
            AtomicReference<String> observed = new AtomicReference<>("");
            long deadline = SystemClock.elapsedRealtime() + 10000;
            while (SystemClock.elapsedRealtime() < deadline && !ready.get()) {
                scenario.onActivity(a -> {
                    WebView main = a.getBridge().getWebView();
                    observed.set(main.getUrl());
                    main.evaluateJavascript("window.fixtureReady === true", r -> ready.set("true".equals(r)));
                });
                SystemClock.sleep(150);
            }
            assertTrue("Cross-origin fixture loaded, URL " + observed.get(), ready.get());
            assertEquals(STUDIO, observed.get());
            onView(isAssignableFrom(WebView.class)).perform(click());

            AtomicBoolean opened = new AtomicBoolean(false);
            AtomicReference<String> clicked = new AtomicReference<>("");
            deadline = SystemClock.elapsedRealtime() + 10000;
            while (SystemClock.elapsedRealtime() < deadline && !opened.get()) {
                scenario.onActivity(a -> {
                    WebView main = a.getBridge().getWebView();
                    StudioTwitchPopupChromeClient client = (StudioTwitchPopupChromeClient) main.getWebChromeClient();
                    opened.set(client.popupWebView() != null);
                    main.evaluateJavascript("window.fixtureClicked === true", clicked::set);
                });
                SystemClock.sleep(150);
            }
            assertTrue("Real child window opens (iframe click observed: " + clicked.get() + ")", opened.get());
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
                assertEquals(STUDIO, main.getUrl());
            });
            onView(withText("Voltar ao Studio")).perform(click());
            scenario.onActivity(a -> {
                WebView main = a.getBridge().getWebView();
                StudioTwitchPopupChromeClient client = (StudioTwitchPopupChromeClient) main.getWebChromeClient();
                assertNull(client.popupWebView());
                assertEquals(STUDIO, main.getUrl());
            });
        }
    }
}
