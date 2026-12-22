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

test("MOD CENTER is the native chat surface and Deck + Chat remains read-only", async () => {
  const app = await readFile(new URL("studio-app.js", root), "utf8");
  const moduleSource = await readFile(new URL("studio-mod-center.js", root), "utf8");
  assert.match(app, /modCenterWorkspace\.mountChat\(mainChatPane,\{readOnly:true(?:,scope:"deck")?\}\)/);
  assert.match(app, /modCenterWorkspace\.mountChat\(modCenterWorkspace\.chatHost\)/);
  assert.match(moduleSource, /function mountChat\(chatPane, options=\{\}\)/);
  assert.match(moduleSource, /CHAT UNIFICADO • MOD CENTER/);
const clipsModule = await readFile(new URL("studio-clips.js", root), "utf8");
  assert.match(clipsModule, /global\.BobLostStudioConnectClips/);
  assert.doesNotMatch(clipsModule, /global\.location\.href=API_BASE\+"\/auth\/twitch/);
  assert.doesNotMatch(moduleSource, /boblostchats\.lovable\.app\/moderacao/);
  assert.doesNotMatch(app, /data-chat-action="earena"/);
});

test("extracted Studio and feature modules parse without syntax errors", async () => {
  for (const name of ["studio-app.js","studio-core.js","studio-clips.js","studio-mod-center.js","studio-mod-center-management.js"]) {
    const source = await readFile(new URL(name, root), "utf8");
    assert.doesNotThrow(() => new vm.Script(source, { filename: name }));
  }
  const context = { window: {} };
  vm.runInNewContext(await readFile(new URL("studio-clips.js", root), "utf8"), context);
  assert.equal(typeof context.window.BobLostStudioClips.createWorkspace, "function");
  const modContext = { window: {} };
  vm.runInNewContext(await readFile(new URL("studio-mod-center.js", root), "utf8"), modContext);
  assert.equal(typeof modContext.window.BobLostStudioModCenter.createWorkspace, "function");
});

test("Studio core storage module guards unavailable browser storage", async () => {
  const source = await readFile(new URL("studio-core.js", root), "utf8");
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
  const blocked = { window: { URL, get localStorage() { throw new Error("storage blocked"); } }, console: { warn() {} } };
  vm.runInNewContext(source, blocked);
  assert.equal(blocked.window.BobLostStudioCore.safeStorageGet("gain"), null);
  assert.equal(blocked.window.BobLostStudioCore.safeStorageSet("gain", "1"), false);
});

test("PWA service worker version is explicit and cache contains only static assets", async () => {
  const sw = await readFile(new URL("sw.js", root), "utf8");
  assert.match(sw, /const CACHE_NAME = "bob-lost-studio-pwa-v\d+"/);
  assert.match(sw, /const APP_SHELL = \["\/manifest\.webmanifest", "\/icon\.svg", "\/scene-editor\.html", "\/startup\.html", "\/pwa-update\.js", "\/studio-loading-logo\.webp"\]/);
  assert.match(sw, /if \(request\.mode === "navigate"\)/);
  assert.match(sw, /return await cache\.match\("\/startup\.html"\)/);
  assert.match(sw, /response\.status >= 500/);
  assert.doesNotMatch(sw, /boot\.html/);
});

test("Studio HTML loads its modules and stylesheets once in dependency order", async () => {
  const html = await readFile(new URL("index.html", root), "utf8");
  const scriptSources = [...html.matchAll(/<script\b[^>]*src=["']([^"']+)["'][^>]*>/gi)].map(match => match[1]);
  const scriptIndex = name => scriptSources.findIndex(src => src.startsWith("/" + name));
  const core = scriptIndex("studio-core.js"), clips = scriptIndex("studio-clips.js");
  const modCenter = scriptIndex("studio-mod-center.js"), management = scriptIndex("studio-mod-center-management.js");
  const app = scriptIndex("studio-app.js");
  assert.ok(core >= 0 && clips > core && modCenter > clips && management > modCenter && app > management);
  for (const name of ["studio-core.js","studio-clips.js","studio-mod-center.js","studio-mod-center-management.js","studio-app.js"]) {
    assert.equal(scriptSources.filter(src => src.startsWith("/" + name)).length, 1, name + " must load once");
  }

  const styles = [...html.matchAll(/<link\b[^>]*rel=["']stylesheet["'][^>]*href=["']([^"']+)["'][^>]*>/gi)].map(match => match[1]);
  const expected = ["studio-base.css","studio-deck.css","studio-layout.css","studio-final-overrides.css","studio-theme.css","studio-experience.css"];
  const positions = expected.map(name => styles.findIndex(src => src.startsWith("/" + name)));
  assert.ok(positions.every(position => position >= 0));
  assert.ok(positions.every((position,index) => index===0 || position>positions[index-1]), "feature styles must load in cascade order");
  for (const name of expected) {
    assert.equal(styles.filter(src => src.startsWith("/" + name)).length, 1, name + " must load once");
    const css = await readFile(new URL(name, root), "utf8");
    assert.ok(css.length > 0, name + " must exist and not be empty");
  }
});


test("menu hambúrguer do Studio permanece acessível em todas as orientações e no Deck fullscreen", async () => {
  const app = await readFile(new URL("studio-app.js", root), "utf8");
  const css = await readFile(new URL("studio-experience.css", root), "utf8");
  const html = await readFile(new URL("index.html", root), "utf8");
  assert.match(app, /id="studioHamburgerButton"/);
  assert.match(app, /id="studioMenuDrawer"/);
  assert.match(app, /aria-controls/);
  assert.match(app, /document\.body\.classList\.add\("studio-menu-open"\)/);
  assert.match(css, /z-index:2147483647!important/);
  assert.match(css, /body\.deck-chat-fullscreen #studio>#studioHamburgerButton:not\(#chatDeckView\)\{display:flex!important\}/);
  assert.match(css, /body\.deck-chat-fullscreen\.studio-menu-open #studio>\.studio-menu-backdrop:not\(#chatDeckView\)\{display:block!important\}/);
  assert.match(css, /@media screen and \(orientation:portrait\)/);
  assert.doesNotMatch(css, /@media\(max-width:760px\),\(orientation:portrait\)/);
  assert.ok(html.includes("studio-app.js?v="));
  assert.ok(html.includes("studio-experience.css?v="));
});

test("CI typechecks both the legacy and active Studio sync Edge Functions", async () => {
  const workflow = await readFile(new URL("../.github/workflows/studio-tests.yml", import.meta.url), "utf8");
  assert.match(workflow, /deno check --config supabase\/functions\/studio-sync\/deno\.json supabase\/functions\/studio-sync\/index\.ts/);
  assert.match(workflow, /deno check --config supabase\/functions\/studio-sync-v2\/deno\.json supabase\/functions\/studio-sync-v2\/index\.ts/);
});


test("MOD CENTER internal navigation is moved into the global hamburger drawer", async () => {
  const app = await readFile(new URL("studio-app.js", root), "utf8");
  const css = await readFile(new URL("studio-experience.css", root), "utf8");
  assert.match(app, /modCenterWorkspace\.page\?\.querySelector\("\.module-sidebar-nav"\)/);
  assert.match(app, /menuDrawer\.append\(menuHeading,dashboardNav\)/);
  assert.match(app, /modButton\.after\(modCenterNav\)/);
  assert.match(app, /modButton\.setAttribute\("aria-controls",modCenterNav\.id\)/);
  assert.match(css, /#studioMenuDrawer #studioModSections\[hidden\]\{display:none!important\}/);
  assert.match(app, /menuDrawer\.classList\.toggle\("studio-menu-modcenter-active",id==="modcenter"\)/);
  assert.match(app, /dashboardNav\.addEventListener\("click",event=>\{const button=event\.target\.closest\("button"\);if\(button\)closeStudioMenu\(\);\}\)/);
  assert.match(css, /studio-menu-modcenter-active \.studio-menu-modcenter-nav\{display:grid!important\}/);
});
