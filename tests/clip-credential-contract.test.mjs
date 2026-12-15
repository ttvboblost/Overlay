import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const root = new URL("../", import.meta.url);

test("CLIPS credentials are read from the per-account encrypted connection", async () => {
  const server = await readFile(new URL("server.js", root), "utf8");
  const start = server.indexOf("async function getClipApiCredential(user)");
  const end = server.indexOf("\nfunction safeClipEndpoint", start);
  assert.ok(start >= 0 && end > start);
  const helper = server.slice(start, end);
  assert.match(helper, /decryptConnectionSecret\(connection\.secret_ciphertext\)/);
  assert.match(helper, /endpointUrl\.searchParams\.get\("key"\)/);
  assert.match(helper, /endpointUrl\.searchParams\.delete\("key"\)/);
  assert.match(helper, /process\.env\.BOB_LOST_CLIPS_API_KEY/);
});

test("legacy CLIPS URL keys are masked and migrated to encrypted storage", async () => {
  const server = await readFile(new URL("server.js", root), "utf8");
  const getStart = server.indexOf('app.get("/api/connections"');
  const postStart = server.indexOf('app.post("/api/connections"');
  const revealStart = server.indexOf('app.post("/api/connections/:id/reveal"');
  assert.ok(getStart >= 0 && postStart > getStart && revealStart > postStart);
  const getRoute = server.slice(getStart, postStart);
  const postRoute = server.slice(postStart, revealStart);
  assert.match(getRoute, /parsed\.searchParams\.delete\("key"\)/);
  assert.match(getRoute, /secret_ciphertext/);
  assert.match(getRoute, /secretMasked/);
  assert.match(postRoute, /encryptConnectionSecret\(body\.secret\)/);
  assert.match(postRoute, /encryptConnectionSecret\(legacyKey\)/);
  assert.match(postRoute, /encryptConnectionSecret\(oldKey\)/);
});

test("Studio CLIPS settings send API keys only in the protected POST body", async () => {
  const app = await readFile(new URL("public/studio-app.js", root), "utf8");
  assert.match(app, /id="clipApiSecret" type="password"/);
  assert.match(app, /autocomplete="new-password"/);
  assert.match(app, /if\(secret\)payload\.secret=secret/);
  assert.match(app, /clipApiSecret/);
  assert.doesNotMatch(app, /kind:"clips"[^;]*clearSecret:true/);
});
