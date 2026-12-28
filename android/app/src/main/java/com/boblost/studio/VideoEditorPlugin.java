package com.boblost.studio;

import android.content.Intent;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "VideoEditor")
public class VideoEditorPlugin extends Plugin {
    @PluginMethod
    public void open(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            try {
                getActivity().startActivity(new Intent(getActivity(), VideoEditorActivity.class));
                call.resolve();
            } catch (RuntimeException error) {
                call.reject("Falha ao abrir o editor", error);
            }
        });
    }
}
