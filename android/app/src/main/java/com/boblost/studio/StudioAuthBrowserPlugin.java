package com.boblost.studio;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "StudioAuthBrowser")
public class StudioAuthBrowserPlugin extends Plugin {
    @PluginMethod
    public void open(PluginCall call) {
        String url = call.getString("url");
        if (!StudioAuthUrl.accepts(url)) { call.reject("invalid_auth_url"); return; }
        getActivity().runOnUiThread(() -> {
            try {
                Intent browser = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
                browser.addCategory(Intent.CATEGORY_BROWSABLE);
                getActivity().startActivity(browser);
                call.resolve();
            } catch (ActivityNotFoundException | SecurityException ignored) {
                call.reject("browser_unavailable");
            }
        });
    }
}
