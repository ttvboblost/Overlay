package com.boblost.studio;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.net.Uri;
import android.os.Build;
import android.os.SystemClock;
import android.provider.Settings;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import javax.net.ssl.HttpsURLConnection;

@CapacitorPlugin(name = "StudioAndroidUpdate")
public final class StudioAndroidUpdatePlugin extends Plugin {
    private static final String APK = "application/vnd.android.package-archive";
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private volatile boolean downloading;
    private volatile boolean cancelled;
    private volatile Release staged;
    private static final class Release {
        final long build;
        final String version, url, digest;
        Release(long build, String version, String url, String digest) {
            this.build = build; this.version = version; this.url = url; this.digest = digest;
        }
    }

    private boolean focused() {
        Activity a = getActivity();
        return a != null && !a.isFinishing() && !a.isDestroyed() && a.hasWindowFocus();
    }
    private void onActivity(PluginCall call, Runnable action) {
        Activity a = getActivity();
        if (a == null || a.isFinishing() || a.isDestroyed()) {
            call.reject("Abra o Studio para continuar.", "NOT_FOREGROUND");
            return;
        }
        a.runOnUiThread(action);
    }
    private boolean canInstall() {
        return Build.VERSION.SDK_INT < 26 || getContext().getPackageManager().canRequestPackageInstalls();
    }
    private File directory() { return new File(getContext().getCacheDir(), "studio-updates"); }
    private File stagedApk() { return new File(directory(), "BOB-LOST-STUDIO.apk"); }
    private File temporaryApk() { return new File(directory(), "pending.apk"); }
    private void discard() { staged = null; stagedApk().delete(); temporaryApk().delete(); }

    @PluginMethod
    public void status(PluginCall call) {
        JSObject data = new JSObject();
        Release prepared = staged;
        data.put("state", downloading ? "downloading" : prepared == null ? "idle" : "ready");
        data.put("canInstall", canInstall());
        data.put("busy", StudioUpdateGate.captureBusy() || StudioUpdateGate.installerBusy());
        if (prepared != null) {
            data.put("versionCode", prepared.build);
            data.put("versionName", prepared.version);
        }
        call.resolve(data);
    }

    @PluginMethod
    public void prepare(PluginCall call) {
        onActivity(call, () -> {
            if (!focused()) { call.reject("Abra o Studio para baixar a atualização.", "NOT_FOREGROUND"); return; }
            if (StudioUpdateGate.captureBusy() || StudioUpdateGate.installerBusy() || downloading) {
                call.reject("Aguarde até terminar sua captura ou instalação.", "BUSY"); return;
            }
            try {
                String pkg = call.getString("applicationId", StudioUpdatePolicy.PACKAGE_ID);
                String ver = call.getString("versionName", call.getString("version"));
                String url = call.getString("apkUrl", call.getString("url"));
                String sha = call.getString("sha256");
                Object build = call.getData().opt(call.getData().has("versionCode") ? "versionCode" : "build");
                if (!(build instanceof Number) || ((Number) build).doubleValue() != ((Number) build).longValue() ||
                    !StudioUpdatePolicy.validRelease(pkg, ((Number) build).longValue(), ver, url, sha, installedBuild())) {
                    call.reject("Dados da atualização inválidos.", "INVALID_RELEASE"); return;
                }
                Release release = new Release(((Number) build).longValue(), ver, url, sha.toLowerCase(Locale.ROOT));
                downloading = true;
                cancelled = false;
                worker.execute(() -> {
                    try {
                        discard();
                        if (!directory().mkdirs() && !directory().isDirectory()) throw new Exception();
                        download(release);
                        validateApk(temporaryApk(), release);
                        assertDownloadingAllowed();
                        if (!temporaryApk().renameTo(stagedApk())) throw new Exception();
                        staged = release;
                        JSObject result = new JSObject();
                        result.put("state", "ready");
                        result.put("versionCode", release.build);
                        result.put("versionName", release.version);
                        result.put("canInstall", canInstall());
                        call.resolve(result);
                    } catch (Exception e) {
                        discard();
                        boolean capture = StudioUpdateGate.captureBusy();
                        call.reject(cancelled ? "Download cancelado." : capture ?
                            "O download foi interrompido porque uma captura começou." : "Não consegui baixar ou validar o APK. Tente novamente.",
                            cancelled ? "CANCELLED" : capture ? "BUSY" : "UPDATE_FAILED");
                    } finally { downloading = false; }
                });
            } catch (Exception e) {
                downloading = false;
                call.reject("Não consegui preparar o download.", "UPDATE_FAILED");
            }
        });
    }

    @PluginMethod
    public void cancel(PluginCall call) {
        onActivity(call, () -> {
            if (StudioUpdateGate.installerBusy()) { call.reject("Cancele no instalador do Android.", "BUSY"); return; }
            cancelled = true;
            worker.execute(() -> { discard(); call.resolve(); });
        });
    }

    @PluginMethod
    public void requestInstallPermission(PluginCall call) {
        onActivity(call, () -> {
            if (StudioUpdateGate.captureBusy() || StudioUpdateGate.installerBusy()) {
                call.reject("Termine a captura primeiro.", "BUSY"); return;
            }
            if (!focused()) { call.reject("Abra o Studio para continuar.", "NOT_FOREGROUND"); return; }
            if (canInstall()) { call.resolve(new JSObject().put("granted", true)); return; }
            if (staged == null) { call.reject("Baixe a atualização primeiro.", "INVALID_RELEASE"); return; }
            new AlertDialog.Builder(getActivity())
                .setMessage("O Android pede sua autorização para o Studio abrir o instalador. Isso não desativa o Play Protect.")
                .setNegativeButton("Cancelar", (d, w) -> call.resolve(new JSObject().put("granted", false)))
                .setOnCancelListener(d -> call.resolve(new JSObject().put("granted", false)))
                .setPositiveButton("Abrir configurações", (d, w) -> {
                    if (StudioUpdateGate.captureBusy() || StudioUpdateGate.installerBusy()) {
                        call.reject("Termine a captura primeiro.", "BUSY"); return;
                    }
                    try {
                        Intent settings = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                            Uri.parse("package:" + StudioUpdatePolicy.PACKAGE_ID));
                        startActivityForResult(call, settings, "permissionResult");
                    } catch (Exception e) { call.reject("O Android não abriu a configuração.", "INSTALL_PERMISSION"); }
                }).show();
        });
    }

    @ActivityCallback
    private void permissionResult(PluginCall call, ActivityResult result) {
        if (call != null) call.resolve(new JSObject().put("granted", canInstall()));
    }

    @PluginMethod
    public void install(PluginCall call) {
        onActivity(call, () -> {
            Release target = staged;
            if (!focused()) { call.reject("Abra o Studio para continuar.", "NOT_FOREGROUND"); return; }
            if (StudioUpdateGate.captureBusy() || StudioUpdateGate.installerBusy() || downloading) {
                call.reject("Termine a captura ou instalação primeiro.", "BUSY"); return;
            }
            if (target == null || !stagedApk().isFile()) {
                call.reject("Baixe o APK oficial antes de instalar.", "INVALID_RELEASE"); return;
            }
            if (!canInstall()) { call.reject("O Android precisa liberar a instalação por esta fonte.", "INSTALL_PERMISSION"); return; }
            new AlertDialog.Builder(getActivity())
                .setMessage("Abrir o instalador do Android para atualizar o Studio para " + target.version + "?")
                .setNegativeButton("Cancelar", (d, w) -> call.resolve(new JSObject().put("state", "cancelled")))
                .setOnCancelListener(d -> call.resolve(new JSObject().put("state", "cancelled")))
                .setPositiveButton("Continuar", (d, w) -> worker.execute(() -> {
                    try {
                        validateApk(stagedApk(), target);
                        onActivity(call, () -> launchInstaller(call, target));
                    } catch (Exception e) { call.reject("Não consegui validar o APK. Baixe novamente.", "UPDATE_FAILED"); }
                })).show();
        });
    }

    private void launchInstaller(PluginCall call, Release target) {
        // Dismissing the confirmation dialog restores the Activity focus asynchronously.
        getActivity().getWindow().getDecorView().postDelayed(() -> {
            if (!focused()) { call.reject("Abra o Studio para continuar.", "NOT_FOREGROUND"); return; }
            if (staged != target || cancelled || !stagedApk().isFile()) {
                call.reject("A atualização foi cancelada.", "CANCELLED"); return;
            }
            if (!canInstall()) { call.reject("O Android voltou a bloquear esta fonte.", "INSTALL_PERMISSION"); return; }
            if (!StudioUpdateGate.openInstaller()) { call.reject("Termine a captura primeiro.", "BUSY"); return; }
            try {
                Uri file = StudioUpdateFileProvider.getUriForFile(getContext(),
                    StudioUpdatePolicy.PACKAGE_ID + ".studio-update", stagedApk());
                Intent installer = new Intent(Intent.ACTION_INSTALL_PACKAGE).setDataAndType(file, APK)
                    .putExtra(Intent.EXTRA_RETURN_RESULT, true)
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                startActivityForResult(call, installer, "installerResult");
            } catch (Exception e) {
                StudioUpdateGate.closeInstaller();
                call.reject("O instalador do Android não abriu.", "UPDATE_FAILED");
            }
        }, 180L);
    }

    @ActivityCallback
    private void installerResult(PluginCall call, ActivityResult result) {
        StudioUpdateGate.closeInstaller();
        if (call != null) call.resolve(new JSObject().put("state",
            result.getResultCode() == Activity.RESULT_CANCELED ? "cancelled" : "installer_closed"));
    }

    private void assertDownloadingAllowed() throws Exception {
        if (cancelled || StudioUpdateGate.captureBusy()) throw new Exception();
    }

    private void download(Release release) throws Exception {
        long deadline = SystemClock.elapsedRealtime() + 120_000L;
        URI uri = URI.create(release.url);
        for (int count = 0; count < 4; count++) {
            assertDownloadingAllowed();
            if (SystemClock.elapsedRealtime() > deadline) throw new Exception();
            HttpsURLConnection con = (HttpsURLConnection) uri.toURL().openConnection();
            try {
                con.setInstanceFollowRedirects(false);
                con.setConnectTimeout(12_000);
                con.setReadTimeout(15_000);
                con.setUseCaches(false);
                con.setRequestProperty("Accept", APK + ",application/octet-stream");
                con.setRequestProperty("Accept-Encoding", "identity");
                int response = con.getResponseCode();
                if (response == 301 || response == 302 || response == 303 || response == 307 || response == 308) {
                    String location = con.getHeaderField("Location");
                    if (location == null) throw new Exception();
                    URI next = uri.resolve(location);
                    if (!StudioUpdatePolicy.allowedRedirect(next)) throw new Exception();
                    uri = next;
                    continue;
                }
                if (response != 200) throw new Exception();
                String contentType = con.getContentType();
                if (contentType == null) throw new Exception();
                String mime = contentType.split(";", 2)[0].trim().toLowerCase(Locale.ROOT);
                if (!mime.equals(APK) && !mime.equals("application/octet-stream")) throw new Exception();
                String lengthHeader = con.getHeaderField("Content-Length");
                long expected = lengthHeader == null ? -1 : Long.parseLong(lengthHeader);
                if (expected > StudioUpdatePolicy.MAX_BYTES || (lengthHeader != null && expected < 1)) throw new Exception();
                try (InputStream in = con.getInputStream(); FileOutputStream out = new FileOutputStream(temporaryApk())) {
                    byte[] buffer = new byte[64 * 1024];
                    long total = 0;
                    for (int bytes; (bytes = in.read(buffer)) != -1;) {
                        assertDownloadingAllowed();
                        total += bytes;
                        if (total > StudioUpdatePolicy.MAX_BYTES || SystemClock.elapsedRealtime() > deadline) throw new Exception();
                        out.write(buffer, 0, bytes);
                    }
                    if (total < 1 || (expected >= 0 && expected != total)) throw new Exception();
                }
                return;
            } finally { con.disconnect(); }
        }
        throw new Exception();
    }

    private static long build(PackageInfo info) {
        return Build.VERSION.SDK_INT >= 28 ? info.getLongVersionCode() : info.versionCode;
    }
    private long installedBuild() throws Exception {
        return build(getContext().getPackageManager().getPackageInfo(StudioUpdatePolicy.PACKAGE_ID, 0));
    }
    private static int signingFlags() {
        return Build.VERSION.SDK_INT >= 28 ? PackageManager.GET_SIGNING_CERTIFICATES : PackageManager.GET_SIGNATURES;
    }
    private static String hex(byte[] bytes) {
        StringBuilder result = new StringBuilder(bytes.length * 2);
        for (byte b : bytes) {
            int n = b & 255;
            result.append(Character.forDigit(n >>> 4, 16)).append(Character.forDigit(n & 15, 16));
        }
        return result.toString();
    }
    private static String signer(PackageInfo info) throws Exception {
        Signature[] entries = Build.VERSION.SDK_INT >= 28
            ? info.signingInfo == null ? null : info.signingInfo.getApkContentsSigners() : info.signatures;
        return entries == null || entries.length != 1 ? "" :
            hex(MessageDigest.getInstance("SHA-256").digest(entries[0].toByteArray()));
    }
    private void validateApk(File apk, Release expected) throws Exception {
        if (!apk.isFile() || apk.length() < 1 || apk.length() > StudioUpdatePolicy.MAX_BYTES) throw new Exception();
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        try (InputStream in = new java.io.FileInputStream(apk)) {
            byte[] buffer = new byte[64 * 1024];
            for (int n; (n = in.read(buffer)) != -1;) {
                if (cancelled || StudioUpdateGate.captureBusy()) throw new Exception();
                digest.update(buffer, 0, n);
            }
        }
        if (!MessageDigest.isEqual(hex(digest.digest()).getBytes(StandardCharsets.US_ASCII),
            expected.digest.getBytes(StandardCharsets.US_ASCII))) throw new Exception();
        PackageManager pm = getContext().getPackageManager();
        PackageInfo installed = pm.getPackageInfo(StudioUpdatePolicy.PACKAGE_ID, signingFlags());
        PackageInfo archive = pm.getPackageArchiveInfo(apk.getAbsolutePath(), signingFlags());
        if (archive == null || expected.build <= build(installed) || !StudioUpdatePolicy.acceptableArchive(
            archive.packageName, build(archive), archive.versionName, signer(installed), signer(archive),
            expected.build, expected.version)) throw new Exception();
    }

    @Override
    protected void handleOnDestroy() {
        cancelled = true;
        worker.shutdownNow();
        super.handleOnDestroy();
    }
}
