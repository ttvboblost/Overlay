package com.boblost.studio;
import java.net.URI;
import java.net.URISyntaxException;

final class StudioAuthUrl {
    private StudioAuthUrl() {}

    static boolean accepts(String value) {
        if (value == null || value.length() > 200) return false;
        try {
            URI uri = new URI(value);
            String query = uri.getRawQuery();
            return "https".equals(uri.getScheme())
                && "bob-lost-studio.onrender.com".equals(uri.getRawAuthority())
                && "/auth/native/open".equals(uri.getRawPath())
                && uri.getRawFragment() == null
                && query != null && query.matches("id=[A-Za-z0-9_-]{43}");
        } catch (URISyntaxException ignored) { return false; }
    }
}
