import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const sw = await readFile(new URL("../public/sw.js", import.meta.url), "utf8");
const updater = await readFile(new URL("../public/pwa-update.js", import.meta.url), "utf8");
const app = await readFile(new URL("../public/studio-app.js", import.meta.url), "utf8");

test("PWA navigations reach the server without a cached boot shell", () => {
  assert.match(sw, /if \(request\.mode === "navigate"\) \{\s*event\.respondWith\(fetch\(request\)\);\s*return;/);
  assert.doesNotMatch(sw, /caches\.match\("\/boot\.html"\)/);
  assert.doesNotMatch(sw, /url\.pathname === "\/"[^\n]*boot/);
  assert.doesNotMatch(sw, /"\/boot\.html"/);
});

test("service worker cache is limited to the imported module's static app assets", () => {
  assert.match(sw, /const APP_SHELL = \["\/manifest\.webmanifest", "\/icon\.svg", "\/scene-editor\.html", "\/pwa-update\.js"\]/);
  assert.match(sw, /if \(APP_SHELL\.includes\(url\.pathname\)\)/);
  assert.doesNotMatch(sw, /cache\.put\(request, response\.clone\(\)\)[\s\S]{0,300}request\.mode === "navigate"/);
});

test("PWA updates do not force reloads on every controller change", () => {
  assert.doesNotMatch(updater, /navigator\.serviceWorker\.addEventListener\("controllerchange",\s*\(\)\s*=>\s*location\.reload\(\)\s*\)/);
  assert.match(updater, /controllerchange/);
});

test("Studio reconnects after socket closure and refreshes output state on resume", () => {
  assert.match(app, /ws\.addEventListener\("close",\s*\(\)\s*=>[\s\S]{0,600}setTimeout\(connect,\s*reconnectDelay\)/);
  assert.match(app, /document\.addEventListener\("visibilitychange",\(\)=>refreshOutputState\(\)\)/);
  assert.match(app, /window\.addEventListener\("pageshow",\(\)=>refreshOutputState\(\)\)/);
});
