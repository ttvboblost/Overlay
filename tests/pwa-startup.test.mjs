import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const sw = await readFile(new URL("../public/sw.js", import.meta.url), "utf8");
const updater = await readFile(new URL("../public/pwa-update.js", import.meta.url), "utf8");

test("PWA navigation keeps the startup screen available while Render wakes", () => {
  assert.match(sw, /if \(request\.mode === "navigate"\)/);
  assert.match(sw, /async function startupFallback\(cache\)/);
  assert.match(sw, /return await cache\.match\("\/startup\.html"\) \|\| Response\.error\(\)/);
  assert.match(sw, /const timeout = new Promise/);
  assert.match(sw, /setTimeout\(async \(\) => resolve\(await startupFallback\(cache\)\), 2500\)/);
  assert.match(sw, /response\.status >= 500/);
  assert.doesNotMatch(sw, /boot\.html/);
});

test("OAuth callbacks bypass navigation fallback and are never cached", () => {
  assert.match(sw, /const NEVER_CACHE = \/\^\\\/(?:api\\\/\|auth\\\/\|login\(\?:\\\/\|\$\)\|logout\(\?:\\\/\|\$\)\|ws\\\/\)\//);
  assert.ok(sw.includes("if (NEVER_CACHE.test(url.pathname)) return;"));
  assert.match(sw, /request\.mode === "navigate"/);
});

test("service worker caches only the explicit static app shell", () => {
  assert.match(sw, /const APP_SHELL = \["\/manifest\.webmanifest", "\/icon\.svg", "\/scene-editor\.html", "\/startup\.html", "\/pwa-update\.js"\]/);
  assert.match(sw, /if \(APP_SHELL\.includes\(url\.pathname\)\)/);
  assert.doesNotMatch(sw, /caches\.match\(request\)[\s\S]{0,200}request\.mode === "navigate"/);
});

test("PWA updates do not force reloads on every controller change", () => {
  assert.doesNotMatch(updater, /navigator\.serviceWorker\.addEventListener\("controllerchange",\s*\(\)\s*=>\s*location\.reload\(\)\s*\)/);
  assert.match(updater, /controllerchange/);
});
