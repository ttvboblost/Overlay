package com.boblost.studio;

import android.annotation.SuppressLint;
import android.app.Dialog;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.graphics.Bitmap;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.os.Message;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeWebChromeClient;

import java.io.ByteArrayInputStream;

/**
 * Honor the official embed's user-initiated window.open in a real child WebView.
 * An external Custom Tab has a different cookie store and cannot complete the
 * popup/opener protocol inside the embedded player.
 */
final class StudioTwitchPopupChromeClient extends BridgeWebChromeClient {
    private final MainActivity activity;
    private Dialog popup;
    private WebView child;
    private boolean twitchPageSeen;

    StudioTwitchPopupChromeClient(Bridge bridge, MainActivity activity) {
        super(bridge);
        this.activity = activity;
    }

    @SuppressLint("SetJavaScriptEnabled") // Official HTTPS Twitch pages only; no native bridge.
    @Override
    public boolean onCreateWindow(WebView view, boolean isDialog, boolean userGesture, Message resultMsg) {
        if (!StudioTwitchPopupPolicy.canOpen(view.getUrl(), userGesture, popup != null) ||
                activity.isFinishing() || !(resultMsg.obj instanceof WebView.WebViewTransport)) return false;
        final WebView web = new WebView(activity);
        final Dialog dialog = new Dialog(activity);
        final TextView address = new TextView(activity);
        final LinearLayout layout = new LinearLayout(activity);
        final Button close = new Button(activity);
        layout.setOrientation(LinearLayout.VERTICAL);
        float density = activity.getResources().getDisplayMetrics().density;
        address.setPadding(Math.round(12*density), Math.round(8*density), Math.round(12*density), Math.round(4*density));
        address.setText(R.string.twitch_popup_opening);
        close.setText(R.string.twitch_popup_close);
        close.setOnClickListener(v -> dialog.dismiss());
        layout.addView(address);
        layout.addView(close);
        layout.addView(web, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1));
        dialog.setContentView(layout);
        popup = dialog;
        child = web;
        twitchPageSeen = false;

        // This child has no Capacitor bridge or Studio JavaScript interfaces.
        // Keep its first-party cookies in Android's normal app WebView store.
        web.setVisibility(View.INVISIBLE); // Do not expose a script-written about:blank.
        web.getSettings().setJavaScriptEnabled(true);
        web.getSettings().setDomStorageEnabled(true);
        web.getSettings().setAllowFileAccess(false);
        web.getSettings().setAllowContentAccess(false);
        web.getSettings().setSupportMultipleWindows(false);
        web.getSettings().setJavaScriptCanOpenWindowsAutomatically(false);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, false);

        web.setWebViewClient(new WebViewClient() {
            private boolean route(String url, boolean initialUserLink) {
                if ("about:blank".equals(url) && !twitchPageSeen) return false;
                if (StudioTwitchPopupPolicy.twitchOrigin(url)) {
                    twitchPageSeen = true;
                    address.setText(activity.getString(R.string.twitch_popup_address, StudioTwitchPopupPolicy.httpsHost(url)));
                    return false;
                }
                // Preserve an ordinary user-initiated target=_blank link without
                // loading arbitrary websites, redirects or app URLs in this popup.
                if (!twitchPageSeen && initialUserLink && !StudioTwitchPopupPolicy.httpsHost(url).isEmpty()) {
                    if (StudioTwitchPopupPolicy.studioOrigin(url)) view.loadUrl(url);
                    else {
                        try { activity.startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url))); }
                        catch (ActivityNotFoundException ignored) {
                            Toast.makeText(activity, R.string.twitch_popup_link_error, Toast.LENGTH_SHORT).show();
                        }
                    }
                } else {
                    Toast.makeText(activity, R.string.twitch_popup_blocked, Toast.LENGTH_SHORT).show();
                }
                dialog.dismiss();
                return true;
            }
            @Override
            public boolean shouldOverrideUrlLoading(WebView w, WebResourceRequest request) {
                return request.isForMainFrame() && route(request.getUrl().toString(), request.hasGesture());
            }
            @Override
            public void onPageStarted(WebView w, String url, Bitmap icon) {
                w.setVisibility(View.INVISIBLE);
                if (route(url, false)) w.stopLoading();
            }
            @Override
            public void onPageCommitVisible(WebView w, String url) {
                if (StudioTwitchPopupPolicy.twitchOrigin(url)) w.setVisibility(View.VISIBLE);
            }
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView w, WebResourceRequest request) {
                // Some main-frame requests (for example, POST) don't call
                // shouldOverrideUrlLoading. Never load a non-Twitch document.
                if (request.isForMainFrame() &&
                    !StudioTwitchPopupPolicy.twitchOrigin(request.getUrl().toString())) {
                    return new WebResourceResponse("text/plain", "utf-8",
                        new ByteArrayInputStream(new byte[0]));
                }
                return null;
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public void onCloseWindow(WebView window) {
                if (window == web) dialog.dismiss();
            }
        });
        dialog.setOnDismissListener(d -> {
            if (popup != dialog) return;
            popup = null;
            child = null;
            CookieManager.getInstance().flush();
            // onPageStarted can itself dismiss a dialog. Dispose after its callback.
            new Handler(Looper.getMainLooper()).post(() -> {
                web.stopLoading();
                layout.removeView(web);
                web.destroy();
            });
        });
        dialog.show();
        if (dialog.getWindow() != null) dialog.getWindow().setLayout(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT);
        ((WebView.WebViewTransport) resultMsg.obj).setWebView(web);
        resultMsg.sendToTarget();
        return true;
    }

    void closePopup() {
        if (popup != null) popup.dismiss();
    }

    WebView popupWebView() { return child; }
}
