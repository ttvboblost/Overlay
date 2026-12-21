package com.boblost.studio;

import android.os.Bundle;
import com.boblost.studio.live.BobLivePlugin;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(BobLivePlugin.class); // BOB LIVE
        registerPlugin(StudioGoogleSignInPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
