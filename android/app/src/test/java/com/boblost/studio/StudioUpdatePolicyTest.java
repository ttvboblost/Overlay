package com.boblost.studio;

import static org.junit.Assert.*;
import java.net.URI;
import org.junit.Test;

public final class StudioUpdatePolicyTest {
    private final String pkg = StudioUpdatePolicy.PACKAGE_ID;
    private final String version = "1.2.3";
    private final String apk = StudioUpdatePolicy.RELEASE_BASE + version + "/BOB-LOST-STUDIO.apk";
    private final String sha = StudioUpdatePolicy.TRUSTED_SIGNER;

    @Test public void validatesAndRejectsNonCanonicalRelease() {
        assertTrue(StudioUpdatePolicy.validRelease(pkg, 42, version, apk, sha, 40));
        assertFalse(StudioUpdatePolicy.validRelease(pkg, 40, version, apk, sha, 40));
        assertFalse(StudioUpdatePolicy.validRelease(pkg, 42, version, apk + "?x=1", sha, 40));
        assertFalse(StudioUpdatePolicy.validRelease(pkg, 42, version, apk, "x", 40));
        assertFalse(StudioUpdatePolicy.validRelease("another.app", 42, version, apk, sha, 40));
    }
    @Test public void redirectsAreLimitedToGithubHttpsAssets() {
        assertTrue(StudioUpdatePolicy.allowedRedirect(URI.create("https://release-assets.githubusercontent.com/object?token=x")));
        for (String bad : new String[]{
                "http://release-assets.githubusercontent.com/a", "https://release-assets.githubusercontent.com:90/a",
                "https://release-assets.githubusercontent.com.evil.test/a", "https://someone@release-assets.githubusercontent.com/a",
                "https://evil.test/a", "https://objects.githubusercontent.com/a#x" }) {
            assertFalse(StudioUpdatePolicy.allowedRedirect(URI.create(bad)));
        }
    }
    @Test public void verifiesPackageBuildNameAndBothCurrentOfficialSigners() {
        assertTrue(StudioUpdatePolicy.acceptableArchive(pkg, 42, version, sha, sha, 42, version));
        assertFalse(StudioUpdatePolicy.acceptableArchive(pkg, 41, version, sha, sha, 42, version));
        assertFalse(StudioUpdatePolicy.acceptableArchive(pkg, 42, "1.2.4", sha, sha, 42, version));
        assertFalse(StudioUpdatePolicy.acceptableArchive(pkg, 42, version, "debug", sha, 42, version));
        assertFalse(StudioUpdatePolicy.acceptableArchive(pkg, 42, version, sha, "debug", 42, version));
    }
}
