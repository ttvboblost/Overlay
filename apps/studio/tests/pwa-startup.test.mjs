import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const sw = await readFile(new URL("../public/sw.js", import.meta.url), "utf8");
const updater = await readFile(new URL("../public/pwa-update.js", import.meta.url), "utf8");
const app = await readFile(new URL("../public/studio-app.js", import.meta.url), "utf8");

test("PWA navigations always reach the server without a boot shell", () => {
  assert.match(sw, /if \(request\.mode === "navigate"\) \{\s*event\.respondWith\(fetch\(request\)\);\s*return;/);
  assert.doesNotMatch(sw, /caches\.match\("\/boot\.html"\)/);
  assert.doesNotMatch(sw, /url\.pathname === "\/"[^\n]*boot/);
  assert.doesNotMatch(sw, /"\/boot\.html"/);
});

test("service worker cache is limited to static app assets", () => {
  assert.match(sw, /const APP_SHELL = \["\/manifest\.webmanifest", "\/icon\.svg", "\/scene-editor\.html", "\/pwa-update\.js"\]/);
  assert.doesNotMatch(sw, /cache\.put\(request, response\.clone\(\)\)[\s\S]{0,300}request\.mode === "navigate"/);
});

test("PWA updates do not force reloads on every controller change", () => {
  assert.doesNotMatch(updater, /navigator\.serviceWorker\.addEventListener\("controllerchange",\s*\(\)\s*=>\s*location\.reload\(\)\s*\)/);
  assert.match(updater, /controllerchange/);
});


test("Studio startup recovers if the initial WebSocket state never arrives", () => {
  assert.match(app, /initialStateTimer=setTimeout\([\s\S]{0,500}initial state timeout/);
  assert.ok(app.includes("WebSocket.CONNECTING") && app.includes("connection timeout"));
  assert.match(app, /document\.addEventListener\("visibilitychange"[\s\S]{0,180}recoverStudioConnection/);
  assert.match(app, /window\.addEventListener\("pageshow",recoverStudioConnection\)/);
  assert.match(app, /clearTimeout\(initialStateTimer\)/);
});
