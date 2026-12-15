import test from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import vm from "node:vm";

const root = new URL("../public/", import.meta.url);
const files = (await readdir(root)).filter((name) => name.endsWith(".html"));

test("all inline browser scripts in public HTML parse without syntax errors", async () => {
  const failures = [];
  for (const file of files) {
    const html = await readFile(new URL(file, root), "utf8");
    const tags = html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi);
    let index = 0;
    for (const match of tags) {
      const attrs = match[1] || "";
      const source = match[2] || "";
      if (/\bsrc\s*=/.test(attrs) || /type\s*=\s*["'](?:application\/(?:json|ld\+json)|importmap)["']/i.test(attrs) || !source.trim()) continue;
      index++;
      try { new vm.Script(source, { filename: file + "#inline-" + index }); }
      catch (error) { failures.push(file + " inline script " + index + ": " + (error.stack || error.message)); }
    }
  }
  assert.deepEqual(failures, []);
});

test("MOD CENTER is the single active chat surface in Studio", async () => {
  const source = await readFile(new URL("studio-app.js", root), "utf8");
  const moduleSource = await readFile(new URL("studio-mod-center.js", root), "utf8");
  assert.match(source, /modCenterWorkspace\.mountChat\(mainChatPane\)/);
  assert.match(source, /modCenterWorkspace\.load\(\)/);
  assert.match(moduleSource, /CHAT UNIFICADO • MOD CENTER/);
  assert.match(moduleSource, /oldFrame\.src="about:blank"/);
  assert.doesNotMatch(source, /data-chat-action="earena"/);
});


test("extracted Studio application script parses without syntax errors", async () => {
  const source = await readFile(new URL("studio-app.js", root), "utf8");
  assert.doesNotThrow(() => new vm.Script(source, { filename: "studio-app.js" }));
});

test("Studio core storage module parses and guards unavailable browser storage", async () => {
  const source = await readFile(new URL("studio-core.js", root), "utf8");
  assert.doesNotThrow(() => new vm.Script(source, { filename: "studio-core.js" }));

  const values = new Map();
  const context = {
    window: { URL, localStorage: {
      getItem: (key) => values.has(key) ? values.get(key) : null,
      setItem: (key, value) => values.set(key, String(value))
    } },
    console: { warn() {} }
  };
  vm.runInNewContext(source, context);
  const core = context.window.BobLostStudioCore;
  assert.equal(core.safeStorageSet("gain", "0.7"), true);
  assert.equal(core.safeStorageGet("gain"), "0.7");
  assert.equal(core.esc(`<tag attr="x">&`), "&lt;tag attr=&quot;x&quot;&gt;&amp;");
  assert.equal(core.validHttps("https://example.com"), true);
  assert.equal(core.validHttps("javascript:alert(1)"), false);
  assert.equal(core.validImageSource("data:image/png;base64,AAAA"), true);
  assert.equal(core.validImageSource("data:text/html;base64,AAAA"), false);
  assert.equal(core.isAnimatedGifSource("https://cdn.example/a.gif?v=1"), true);
  assert.equal(core.isAnimatedGifSource("https://cdn.example/a.png"), false);
  assert.equal(core.formatNativeCountdown(3661), "01:01:01");
  assert.equal(core.formatNativeCountdown(59), "00:59");
  assert.deepEqual(
    { ...core.calculateOutputCanvasGeometry(1920, 1080, false), scale: Number(core.calculateOutputCanvasGeometry(1920, 1080, false).scale.toFixed(4)) },
    { baseWidth: 1920, baseHeight: 1080, scale: 1 }
  );
  assert.deepEqual(
    { ...core.calculateOutputCanvasGeometry(1080, 1920, true), scale: Number(core.calculateOutputCanvasGeometry(1080, 1920, true).scale.toFixed(4)) },
    { baseWidth: 1080, baseHeight: 1920, scale: 1 }
  );
  assert.equal(core.calculateOutputCanvasGeometry(1920, 1080, false).scale, 1);
  assert.equal(core.calculateOutputCanvasGeometry(1080, 1920, false).scale, 1920 / 1080);

  const blocked = {
    window: { URL, get localStorage() { throw new Error("storage blocked"); } },
    console: { warn() {} }
  };
  vm.runInNewContext(source, blocked);
  assert.equal(blocked.window.BobLostStudioCore.safeStorageGet("gain"), null);
  assert.equal(blocked.window.BobLostStudioCore.safeStorageSet("gain", "1"), false);
});

test("Studio CLIPS feature module parses and exposes its workspace factory", async () => {
  const source = await readFile(new URL("studio-clips.js", root), "utf8");
  assert.doesNotThrow(() => new vm.Script(source, { filename: "studio-clips.js" }));
  const context = { window: {} };
  vm.runInNewContext(source, context);
  assert.equal(typeof context.window.BobLostStudioClips.createWorkspace, "function");
});

test("PWA service worker version changes with the Studio integration release", async () => {
  const source = await readFile(new URL("sw.js", root), "utf8");
  assert.match(source, /bob-lost-studio-pwa-v85/);
});

test("MOD CENTER feature module parses and exposes its workspace factory", async () => {
  const source = await readFile(new URL("studio-mod-center.js", root), "utf8");
  assert.doesNotThrow(() => new vm.Script(source, { filename: "studio-mod-center.js" }));
  const context = { window: {} };
  vm.runInNewContext(source, context);
  assert.equal(typeof context.window.BobLostStudioModCenter.createWorkspace, "function");
});

test("Studio HTML references the extracted application script exactly once", async () => {
  const html = await readFile(new URL("index.html", root), "utf8");
  const core = html.indexOf('src="/studio-core.js"');
  const clips = html.indexOf('src="/studio-clips.js"');
  const modCenter = html.indexOf('src="/studio-mod-center.js"');
  const app = html.indexOf('src="/studio-app.js"');
  assert.equal(html.split('src="/studio-core.js"').length - 1, 1);
  assert.equal(html.split('src="/studio-clips.js"').length - 1, 1);
  assert.equal(html.split('src="/studio-mod-center.js"').length - 1, 1);
  assert.equal(html.split('src="/studio-app.js"').length - 1, 1);
  assert.ok(core >= 0 && clips > core && modCenter > clips && app > modCenter, "core, CLIPS, MOD CENTER and app must load in order");
});

test("Studio CSS is split into five ordered feature files", async () => {
  const html = await readFile(new URL("index.html", root), "utf8");
  const styles = [
    "studio-base.css",
    "studio-startup.css",
    "studio-deck.css",
    "studio-layout.css",
    "studio-final-overrides.css"
  ];
  const core = html.indexOf('src="/studio-core.js"');
  const app = html.indexOf('src="/studio-app.js"');
  const positions = styles.map((name) => html.indexOf('href="/' + name + '"'));
  assert.ok(positions[0] >= 0 && positions[1] > positions[0] && positions[2] > positions[1]);
  assert.ok(positions[3] > app && positions[4] > positions[3]);
  for (const name of styles) {
    assert.equal(html.split('href="/' + name + '"').length - 1, 1, name + " must be referenced exactly once");
  }
  assert.equal(html.split('src="/studio-app.js"').length - 1, 1);
  assert.doesNotMatch(html, /<style\b/i);
  assert.equal(html.includes("studio-overrides.css"), false);
  assert.equal(html.includes("href=\"/studio.css\""), false);
  const css = await Promise.all(styles.map((name) => readFile(new URL(name, root), "utf8")));
  assert.ok(css[0].length > 80000, "base CSS should retain the full original foundation");
  assert.ok(css[1].length > 6000, "startup CSS should retain startup screen rules");
  assert.ok(css[2].length > 3500, "deck CSS should retain deck-specific rules");
  assert.ok(css[3].length > 9000, "layout CSS should retain the operational layout rules");
  assert.ok(css[4].length > 4500, "final overrides should remain last in the cascade");
});
