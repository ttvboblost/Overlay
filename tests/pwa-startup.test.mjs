import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const sw = await readFile(new URL("../public/sw.js", import.meta.url), "utf8");
const updater = await readFile(new URL("../public/pwa-update.js", import.meta.url), "utf8");
const startup = await readFile(new URL("../public/startup.html", import.meta.url), "utf8");
const server = await readFile(new URL("../server.js", import.meta.url), "utf8");

test("startup screen loads the PWA updater so a stuck splash can install updates", () => {
  assert.ok(startup.includes('<script src="/pwa-update.js"></script>'));
  assert.match(startup, /fetch\("\/healthz"/);
  assert.match(server, /app\.get\("\/healthz",\(_req,res\)=>res\.status\(200\)\.type\("text"\)\.send\("ok"\)\)/);
  assert.ok(server.indexOf('app.get("/healthz"') < server.indexOf("app.use(async(req,res,next)=>{const ownerPages="));
});

test("PWA navigation keeps the startup screen available while Render wakes", () => {
  assert.match(sw, /if \(request\.mode === "navigate"\)/);
  assert.match(sw, /const cachedSplash = await caches\.match\("\/startup\.html"\)/);
  assert.match(sw, /const returnTo = url\.pathname \+ url\.search/);
  assert.match(sw, /Response\.redirect\(splashUrl\.toString\(\), 302\)/);
  assert.doesNotMatch(sw, /boot\.html/);
});

test("OAuth callbacks bypass startup navigation race to prevent replaying one-time codes", () => {
  assert.ok(sw.includes('if (url.pathname.startsWith("/auth/") || url.pathname === "/login") return;'));
  assert.match(sw, /OAuth callbacks are one-time requests/);
});

test("service worker caches only the explicit static app shell", () => {
  assert.match(sw, /const APP_SHELL = \["\/manifest\.webmanifest", "\/icon\.svg", "\/scene-editor\.html", "\/pwa-update\.js", "\/startup\.html"\]/);
  assert.match(sw, /if \(APP_SHELL\.includes\(url\.pathname\)\)/);
  assert.doesNotMatch(sw, /caches\.match\(request\)[\s\S]{0,200}request\.mode === "navigate"/);
});

test("PWA updates do not force reloads on every controller change", () => {
  assert.doesNotMatch(updater, /navigator\.serviceWorker\.addEventListener\("controllerchange",\s*\(\)\s*=>\s*location\.reload\(\)\s*\)/);
  assert.match(updater, /controllerchange/);
});
