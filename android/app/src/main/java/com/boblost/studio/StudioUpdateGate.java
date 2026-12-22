package com.boblost.studio;

public final class StudioUpdateGate {
    private static boolean capture;
    private static boolean installer;
    private static long pendingUntil;

    public static synchronized boolean captureBusy() {
        return capture || android.os.SystemClock.elapsedRealtime() < pendingUntil;
    }
    public static synchronized boolean reserveCapture() {
        if (installer) return false;
        pendingUntil = android.os.SystemClock.elapsedRealtime() + 180_000L;
        return true;
    }
    public static synchronized void releaseCaptureReservation() { pendingUntil = 0; }
    public static synchronized boolean installerBusy() { return installer; }
    public static synchronized void setCapture(boolean active) { capture = active; pendingUntil = 0; }

    static synchronized boolean openInstaller() {
        if (captureBusy() || installer) return false;
        installer = true;
        return true;
    }
    static synchronized void closeInstaller() { installer = false; }
    private StudioUpdateGate() {}
}
