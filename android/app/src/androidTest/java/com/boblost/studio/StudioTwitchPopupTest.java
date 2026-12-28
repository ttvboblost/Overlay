package com.boblost.studio;

import static androidx.test.espresso.Espresso.onView;
import static androidx.test.espresso.action.ViewActions.click;
import static androidx.test.espresso.assertion.ViewAssertions.matches;
import static androidx.test.espresso.matcher.ViewMatchers.isDisplayed;
import static androidx.test.espresso.matcher.ViewMatchers.withText;
import static org.junit.Assert.*;
import android.os.SystemClock;
import android.view.View;
import android.view.InputDevice;
import android.view.MotionEvent;
import android.util.Log;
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
                            + "window.fixturePointer=false;addEventListener('message',function(e){if(e.origin==='https://embed.twitch.tv'){"
                            + "if(e.data==='ready')window.fixtureReady=true;if(e.data==='pointer')window.fixturePointer=true;if(e.data==='clicked')window.fixtureClicked=true;}});</script>"
                            + "<body style='margin:0'><iframe style='position:absolute;top:0;left:0;border:0;width:100vw;height:100vh' src='" + EMBED + "'></iframe>";
                        if (EMBED.equals(url)) body = "<!doctype html><meta name='viewport' content='width=device-width,initial-scale=1'>"
                            + "<body style='margin:0'><button style='position:absolute;top:0;left:0;width:100vw;height:100vh' "
                            + "onclick=\"parent.postMessage('clicked','https://bob-lost-studio.onrender.com');"
                            + "window.open('about:blank','twitchfixture','popup')\">Entrar</button>"
                            + "<script>document.addEventListener('pointerdown',()=>parent.postMessage('pointer','https://bob-lost-studio.onrender.com'));requestAnimationFrame(()=>requestAnimationFrame(()=>parent.postMessage('ready','https://bob-lost-studio.onrender.com')))</script>";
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
            AtomicBoolean painted = new AtomicBoolean(false);
            scenario.onActivity(a -> {
                WebView main = a.getBridge().getWebView();
                main.postVisualStateCallback(1, new WebView.VisualStateCallback() {
                    @Override public void onComplete(long id) { painted.set(true); }
                });
                main.evaluateJavascript("JSON.stringify({w:innerWidth,h:innerHeight,frame:document.querySelector('iframe').getBoundingClientRect().toJSON()})",
                    r -> Log.i("TwitchPopupQA", "Viewport: " + r));
            });
            deadline = SystemClock.elapsedRealtime() + 10000;
            while (!painted.get() && SystemClock.elapsedRealtime() < deadline) SystemClock.sleep(100);
            assertTrue("Fixture painted", painted.get());
            SystemClock.sleep(500);
            // Real Android MotionEvents targeted at the WebView, not a DOM click.
            // Espresso's generic centre click can land outside the iframe's rendered
            // area on a software-rendered, immersive emulator.
            long down = SystemClock.uptimeMillis();
            scenario.onActivity(a -> {
                WebView main = a.getBridge().getWebView();
                float x = main.getWidth() * 0.25f, y = main.getHeight() * 0.25f;
                MotionEvent event = MotionEvent.obtain(down, down, MotionEvent.ACTION_DOWN, x, y, 0);
                event.setSource(InputDevice.SOURCE_TOUCHSCREEN);
                main.dispatchTouchEvent(event);
                event.recycle();
            });
            SystemClock.sleep(100);
            scenario.onActivity(a -> {
                WebView main = a.getBridge().getWebView();
                float x = main.getWidth() * 0.25f, y = main.getHeight() * 0.25f;
                MotionEvent event = MotionEvent.obtain(down, SystemClock.uptimeMillis(), MotionEvent.ACTION_UP, x, y, 0);
                event.setSource(InputDevice.SOURCE_TOUCHSCREEN);
                main.dispatchTouchEvent(event);
                event.recycle();
            });

            AtomicBoolean opened = new AtomicBoolean(false);
            AtomicReference<String> clicked = new AtomicReference<>("");
            deadline = SystemClock.elapsedRealtime() + 10000;
            while (SystemClock.elapsedRealtime() < deadline && !opened.get()) {
                scenario.onActivity(a -> {
                    WebView main = a.getBridge().getWebView();
                    StudioTwitchPopupChromeClient client = (StudioTwitchPopupChromeClient) main.getWebChromeClient();
                    opened.set(client.popupWebView() != null);
                    main.evaluateJavascript("JSON.stringify({pointer:window.fixturePointer,clicked:window.fixtureClicked})", clicked::set);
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
