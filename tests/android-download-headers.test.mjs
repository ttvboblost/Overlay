import test from "node:test";
import assert from "node:assert/strict";
import { verifyApkDownload } from "../scripts/android/check-download-headers.mjs";

const bytes = Buffer.from([0x50, 0x4b, 0x03, 0x04]);
test("verifica o GET final após redirecionamento sem confundir o Content-Type intermediário", () => {
  const response = "HTTP/2 302\r\nContent-Type: text/html\r\n\r\nHTTP/2 200\r\nContent-Type: application/octet-stream\r\nContent-Disposition: attachment; filename=BOB-LOST-STUDIO.apk\r\n\r\n";
  assert.equal(verifyApkDownload(response, bytes), "application/octet-stream");
  assert.equal(verifyApkDownload("HTTP/2 200\nContent-Type: application/vnd.android.package-archive", bytes), "application/vnd.android.package-archive");
});
test("rejeita download privado, HTML, ZIP, nome errado ou bytes sem APK", () => {
  const ok = "HTTP/2 200\nContent-Type: application/octet-stream\nContent-Disposition: attachment; filename*=UTF-8''BOB-LOST-STUDIO.apk";
  assert.doesNotThrow(() => verifyApkDownload(ok, bytes));
  for (const response of [
    ok.replace("200", "404"), ok.replace("octet-stream", "zip"), ok.replace("application/octet-stream", "text/html"),
    ok.replace(".apk", ".zip"), ok.replace("attachment", "inline"), ok.split("\nContent-Disposition")[0],
    ok + "\nContent-Disposition: attachment; filename=unknown.apk",
  ]) assert.throws(() => verifyApkDownload(response, bytes));
  assert.throws(() => verifyApkDownload(ok, Buffer.from("<html>sorry</html>")));
});
