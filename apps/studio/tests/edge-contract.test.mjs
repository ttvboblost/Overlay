import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile(new URL("../supabase/functions/studio-sync/index.ts", import.meta.url), "utf8");

test("unauthenticated sync access is limited to public load and explicit public chat config", () => {
  assert.match(source, /if \(action !== "load" \|\| sessionToken\)/);
  assert.match(source, /if \(action === "load"\)[\s\S]*?return json\(\{ state: toPublicState\(state\) \}\)/);
});

test("all room writes require ownership and save keeps countdown and stinger timing", () => {
  assert.match(source, /if \(action === "save"\) \{\s*if \(!\(await assertRoomOwner\(\)\)\)/);
  assert.match(source, /if \(\["create-upload", "list-assets", "delete-asset"\]\.includes\(action\)\) \{\s*if \(!\(await assertRoomOwner\(\)\)\)/);
  assert.match(source, /settings: \{ stinger, countdown \}/);
  assert.match(source, /const entryMs = Math\.max\(250, Math\.min\(3000, Number\(rawStinger\.entryMs\)/);
  assert.match(source, /"countdown"\]\.includes\(l\?\.type\)/);
});
