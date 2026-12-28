package com.boblost.studio;

import java.net.URI;
import java.util.Locale;

/** The viewer's login is Twitch-owned, not another Studio OAuth grant. */
final class StudioTwitchPopupPolicy {
    private StudioTwitchPopupPolicy() {}

    static String httpsHost(String address) {
        try {
            URI uri = new URI(address);
            String host = uri.getHost();
            if (!"https".equalsIgnoreCase(uri.getScheme()) || host == null ||
                uri.getRawUserInfo() != null || (uri.getPort() != -1 && uri.getPort() != 443)) return "";
            return host.toLowerCase(Locale.ROOT);
        } catch (Exception ignored) {
            return "";
        }
    }

    static boolean studioOrigin(String address) {
        return "bob-lost-studio.onrender.com".equals(httpsHost(address));
    }

    static boolean twitchOrigin(String address) {
        String host = httpsHost(address);
        return host.equals("twitch.tv") || host.endsWith(".twitch.tv");
    }

    static boolean canOpen(String parent, boolean userGesture, boolean existing) {
        return userGesture && !existing && studioOrigin(parent);
    }
}
