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

test("eArena chat controls mount without the removed legacy chat URL row", async () => {
  const html = await readFile(new URL("index.html", root), "utf8");
  const panelStart = html.indexOf('if(mainChatPane){');
  assert.notEqual(panelStart, -1, "main chat pane setup must exist");
  const panelEnd = html.indexOf('const audioSummary=', panelStart);
  const panelSetup = html.slice(panelStart, panelEnd);
  assert.match(panelSetup, /<a class="secondary" data-chat-action="earena" href="https:\/\/earenasocial\.app\//);
  assert.match(panelSetup, /eArenaBrowserSourceUrl="https:\/\/earenasocial\.app\/\?chat=8e5d5009-8908-483e-900e-85f067e85545"/);
  assert.match(panelSetup, /target="_blank" rel="noopener noreferrer"/);
  assert.doesNotMatch(panelSetup, /eArenaSocialChatFrame|eArenaFrame/);
  assert.doesNotMatch(panelSetup, /if\s*\(chatUrlRow\)\s*\{/);
});


test("extracted Studio application script parses without syntax errors", async () => {
  const source = await readFile(new URL("studio-app.js", root), "utf8");
  assert.doesNotThrow(() => new vm.Script(source, { filename: "studio-app.js" }));
});

test("Studio HTML references the extracted application script exactly once", async () => {
  const html = await readFile(new URL("index.html", root), "utf8");
  const references = [...html.matchAll(/<script\\b[^>]*src=["']\\/studio-app\\.js["'][^>]*><\\/script\\s*>/gi)];
  assert.equal(references.length, 1);
});


test("Studio styles are externalized in their original cascade positions", async () => {
  const html = await readFile(new URL("index.html", root), "utf8");
  const base = html.indexOf('href="/studio.css"');
  const app = html.indexOf('src="/studio-app.js"');
  const overrides = html.indexOf('href="/studio-overrides.css"');
  assert.ok(base >= 0 && app > base && overrides > app, "base CSS, app script and final overrides must keep their order");
  assert.equal((html.match(/href="\\/studio\\.css"/g) || []).length, 1);
  assert.equal((html.match(/href="\\/studio-overrides\\.css"/g) || []).length, 1);
  assert.equal((html.match(/src="\\/studio-app\\.js"/g) || []).length, 1);
  assert.doesNotMatch(html, /<style\\b/i);
  const baseCss = await readFile(new URL("studio.css", root), "utf8");
  const overridesCss = await readFile(new URL("studio-overrides.css", root), "utf8");
  assert.ok(baseCss.length > 90000);
  assert.ok(overridesCss.length > 10000);
});
