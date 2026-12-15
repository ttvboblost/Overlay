import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const root = new URL("../", import.meta.url);
const read = path => readFile(new URL(path, root), "utf8");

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
  assert.match(getRoute, /catch\{endpoint="";\}/);
  assert.match(postRoute, /encryptConnectionSecret\(body\.secret\)/);
  assert.match(postRoute, /encryptConnectionSecret\(legacyKey\)/);
  assert.match(postRoute, /encryptConnectionSecret\(oldKey\)/);
  assert.match(postRoute, /safeClipEndpoint\(parsed\.toString\(\)\)/);
});

test("Studio CLIPS settings send API keys only in the protected POST body", async () => {
  const app = await readFile(new URL("public/studio-app.js", root), "utf8");
  assert.match(app, /id="clipApiSecret" type="password"/);
  assert.match(app, /autocomplete="new-password"/);
  assert.match(app, /if\(secret\)payload\.secret=secret/);
  assert.match(app, /clipApiSecret/);
  assert.doesNotMatch(app, /kind:"clips"[^;]*clearSecret:true/);
});

test("Studio CLIPS proxy exposes authenticated history and detail routes without browser credentials", async () => {
  const server = await readFile(new URL("server.js", root), "utf8");
  const helperStart = server.indexOf("async function requestClipsApi");
  const historyStart = server.indexOf('app.get("/api/clips/history"');
  const detailStart = server.indexOf('app.get("/api/clips/:id"');
  const statusStart = server.indexOf('app.get("/api/clip/status"');
  assert.ok(helperStart >= 0 && historyStart > helperStart && detailStart > historyStart && statusStart > detailStart);
  const helper = server.slice(helperStart, historyStart);
  const routes = server.slice(historyStart, statusStart);
  assert.match(helper, /"Authorization":"Bearer "\+credential\.key/);
  assert.match(helper, /redirect:"error"/);
  assert.match(routes, /readStudioSession\(req\)/);
  assert.match(routes, /Cache-Control","no-store"/);
  assert.match(routes, /invalid_clip_id/);
  assert.match(routes, /encodeURIComponent\(id\)/);
});

test("Studio uses the native authenticated CLIPS API when an API key is available", async () => {
  const server = await readFile(new URL("server.js", root), "utf8");
  const start = server.indexOf('app.post("/api/clip"');
  assert.ok(start >= 0);
  const route = server.slice(start, start + 5000);
  assert.match(route, /requestClipsApi\(user,"\/api\/clips",\{method:"POST",body:\{hasDelay:false,\.\.\.\(clipName\?\{name:clipName\}:\{\}\)\}\}\)/);
  assert.match(route, /clipResponse\.status===202/);
  assert.match(route, /https:\/\/clips\.twitch\.tv\//);
});

test("Studio has a dedicated modular CLIPS workspace backed by authenticated proxies", async () => {
  const app = await readFile(new URL("public/studio-app.js", root), "utf8");
  const module = await readFile(new URL("public/studio-clips.js", root), "utf8");
  assert.match(app, /clips:clipsWorkspace\.page/);
  assert.match(app, /clipsModule\.createWorkspace\(makePage\)/);
  assert.match(app, /\["clips","✂ CLIPS"\]/);
  assert.match(app, /if\(id==="clips"\)clipsWorkspace\.loadHistory\(\)/);
  assert.match(module, /request\("\/api\/clips\/history"\)/);
  assert.match(module, /request\("\/api\/clips\/"\s*\+\s*encodeURIComponent\(id\)/);
  assert.match(module, /request\("\/api\/clip"/);
  assert.match(module, /Criar clip agora/);
});

test("CLIPS authorization uses a Twitch session popup and one-time Studio API credential", async () => {
  const clips = await read("server.js");
  const app = await read("public/studio-app.js");
  const authorizePage = await read("public/studio-authorize.js");
  assert.match(clips, /studioAuth\?: \{ origin: string; nonce: string \}/);
  assert.match(clips, /studio-authorize\.html/);
  assert.match(clips, /app\.post\("\/api\/studio\/authorize",requireLogin/);
  assert.match(clips, /label='BOB LOST STUDIO'/);
  assert.match(clips, /app\.post\("\/api\/studio\/management\/revoke",requireApiKey/);
  assert.match(authorizePage, /BOB_LOST_CLIPS_INTEGRATION/);
  assert.match(authorizePage, /event\.origin!==expectedOrigin/);
  assert.match(app, /studio-authorize\.html/);
  assert.match(app, /publicValue:"studio-oauth"/);
  assert.match(app, /\/api\/clip\/management\/revoke/);
});
