package com.boblost.studio;

import android.content.res.Configuration;
import android.os.Bundle;
import android.view.View;
import androidx.core.content.ContextCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.boblost.studio.live.BobLivePlugin;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    private int immersiveRevision;
    private StudioTwitchPopupChromeClient twitchPopupClient;

    @Override
    public void onResume() {
        super.onResume();
        refreshImmersiveMode();
    }

    private void refreshImmersiveMode() {
        final View decor = getWindow().getDecorView();
        final int revision = ++immersiveRevision;
        applyImmersiveMode();
        // Android recreates its inset control targets asynchronously on rotation/resume.
        // Only retry during that transition; never poll or re-hide transient swipe bars.
        for (long delay : new long[] { 80L, 240L, 700L }) {
            decor.postDelayed(() -> {
                if (revision == immersiveRevision && hasWindowFocus()) applyImmersiveMode();
            }, delay);
        }
    }

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(VideoEditorPlugin.class);
        registerPlugin(BobLivePlugin.class); // BOB LIVE
        registerPlugin(StudioGoogleSignInPlugin.class);
        registerPlugin(StudioAndroidUpdatePlugin.class);
        super.onCreate(savedInstanceState);
        if (getBridge() != null && getBridge().getWebView() != null) {
            getBridge().getWebView().setBackgroundColor(ContextCompat.getColor(this, R.color.studio_launch_background));
            // Capacitor normally has no onCreateWindow implementation. Twitch's
            // official viewer login needs an actual popup and shared WebView cookies.
            twitchPopupClient = new StudioTwitchPopupChromeClient(getBridge(), this);
            getBridge().getWebView().getSettings().setSupportMultipleWindows(true);
            android.webkit.CookieManager.getInstance().setAcceptThirdPartyCookies(getBridge().getWebView(), true);
            getBridge().getWebView().setWebChromeClient(twitchPopupClient);
        }
        applyImmersiveMode();
    }

    @Override
    public void onDestroy() {
        if (twitchPopupClient != null) twitchPopupClient.closePopup();
        super.onDestroy();
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) refreshImmersiveMode();
        else immersiveRevision++;
    }

    @Override
    public void onConfigurationChanged(Configuration configuration) {
        super.onConfigurationChanged(configuration);
        // Capacitor keeps this Activity instance across rotations.
        refreshImmersiveMode();
    }

    private void applyImmersiveMode() {
        // Only our window. Leave Android permission dialogs, keyboards, and system gestures alone.
        // Do not fight the desktop/freeform window's own title bar and controls.
        if (isInMultiWindowMode()) return;
        WindowInsetsControllerCompat controller =
            WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        controller.setSystemBarsBehavior(
            WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
        controller.hide(WindowInsetsCompat.Type.statusBars() | WindowInsetsCompat.Type.navigationBars());
    }
}
