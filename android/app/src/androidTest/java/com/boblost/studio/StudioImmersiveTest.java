package com.boblost.studio;

import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import android.content.pm.ActivityInfo;
import android.content.res.Configuration;
import android.os.SystemClock;

import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import androidx.lifecycle.Lifecycle;
import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import org.junit.Test;
import org.junit.runner.RunWith;

import java.util.concurrent.atomic.AtomicBoolean;

@RunWith(AndroidJUnit4.class)
public class StudioImmersiveTest {
    @Test
    public void studioHidesSystemBarsAcrossRotationAndResume() {
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            scenario.onActivity(a -> a.setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_PORTRAIT));
            awaitImmersive(scenario, Configuration.ORIENTATION_PORTRAIT);

            scenario.onActivity(a -> a.setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE));
            awaitImmersive(scenario, Configuration.ORIENTATION_LANDSCAPE);

            scenario.moveToState(Lifecycle.State.CREATED);
            scenario.moveToState(Lifecycle.State.RESUMED);
            awaitImmersive(scenario, Configuration.ORIENTATION_LANDSCAPE);
        }
    }

    private void awaitImmersive(ActivityScenario<MainActivity> scenario, int orientation) {
        AtomicBoolean ready = new AtomicBoolean();
        long deadline = SystemClock.elapsedRealtime() + 10_000;
        do {
            scenario.onActivity(a -> {
                if (a.getResources().getConfiguration().orientation != orientation ||
                    !a.hasWindowFocus()) return;
                WindowInsetsCompat insets = ViewCompat.getRootWindowInsets(a.getWindow().getDecorView());
                if (insets == null) return;
                int behavior = WindowCompat.getInsetsController(a.getWindow(), a.getWindow().getDecorView())
                    .getSystemBarsBehavior();
                ready.set(!insets.isVisible(WindowInsetsCompat.Type.statusBars()) &&
                    !insets.isVisible(WindowInsetsCompat.Type.navigationBars()));
                assertTrue("Android edge swipes must remain enabled",
                    behavior == WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
            });
            if (ready.get()) return;
            SystemClock.sleep(120);
        } while (SystemClock.elapsedRealtime() < deadline);
        fail("Studio system bars remained visible in orientation " + orientation);
    }
}
