package com.boblost.studio;

import java.net.URI;
import java.util.Locale;
import java.util.Set;

final class StudioUpdatePolicy {
    static final String PACKAGE_ID = "com.boblost.studio";
    static final String TRUSTED_SIGNER = "98a23f3e472615204e72bc5d08c0132189a2534a1cd922a2564a3d1692affc60";
    static final long MAX_BYTES = 100L * 1024L * 1024L;
    static final String RELEASE_BASE = "https://github.com/ttvboblost/Overlay/releases/download/studio-v";
    private static final Set<String> ASSET_HOSTS = new java.util.HashSet<>(java.util.Arrays.asList(
        "release-assets.githubusercontent.com", "objects.githubusercontent.com"));

    static boolean validRelease(String packageId, long build, String version, String url, String sha256, long installed) {
        return PACKAGE_ID.equals(packageId) && build > installed && build <= 2_100_000_000L &&
            version != null && version.length() <= 24 && version.matches("[0-9]+\\.[0-9]+\\.[0-9]+") &&
            (RELEASE_BASE + version + "/BOB-LOST-STUDIO.apk").equals(url) && sha256 != null &&
            sha256.matches("[0-9a-fA-F]{64}");
    }

    static boolean allowedRedirect(URI uri) {
        if (uri == null || !"https".equals(uri.getScheme()) || uri.getHost() == null ||
            uri.getRawUserInfo() != null || uri.getRawFragment() != null ||
            (uri.getPort() != -1 && uri.getPort() != 443)) return false;
        return ASSET_HOSTS.contains(uri.getHost().toLowerCase(Locale.ROOT));
    }

    static boolean acceptableArchive(String actualPackage, long actualBuild, String actualVersion,
                                     String installedSigner, String archiveSigner, long build, String version) {
        return PACKAGE_ID.equals(actualPackage) && actualBuild == build && version.equals(actualVersion) &&
            TRUSTED_SIGNER.equals(installedSigner) && TRUSTED_SIGNER.equals(archiveSigner);
    }
}
