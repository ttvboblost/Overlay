import test from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import vm from "node:vm";

const root = new URL("../public/", import.meta.url);
const files = (await readdir(root)).filter((name) => name.endsWith(".html"));

test("all inline browser scripts in public HTML parse without syntax errors", async () => {
  const failures = [];
  for (const file of files) {
    const html = await readFile(new URL(file, root), "utf8");
    const tags = html.matchAll(/<script\\b([^>]*)>([\\s\\S]*?)<\\/script\\s*>/gi);
    let index = 0;
    for (const match of tags) {
      const attrs = match[1] || "";
      const source = match[2] || "";
      if (/\\bsrc\\s*=/.test(attrs) || /type\\s*=\\s*["'](?:application\\/(?:json|ld\\+json)|importmap)["']/i.test(attrs) || !source.trim()) continue;
      index++;
      try { new vm.Script(source, { filename: file + "#inline-" + index }); }
      catch (error) { failures.push(file + " inline script " + index + ": " + error.message); }
    }
  }
  assert.deepEqual(failures, []);
});
