import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile(new URL("../supabase/functions/studio-sync-v2/index.ts", import.meta.url), "utf8");

test("unauthenticated sync access is limited to public load and explicit public chat config", () => {
  assert.match(source, /if \(action !== "load" \|\| sessionToken\)/);
  assert.match(source, /if \(action === "load"\)[\s\S]*?return json\(\{ state: toPublicState\(state\) \}\)/);
});

test("all room writes require ownership and save keeps countdown and stinger timing", () => {
  assert.match(source, /if \(action === "save"\) \{\s*if \(!\(await assertRoomOwner\(\)\)\)/);
  assert.match(source, /if \(\["create-upload", "list-assets", "delete-asset"\]\.includes\(action\)\) \{\s*if \(!\(await assertRoomOwner\(\)\)\)/);
  assert.match(source, /settings: \{ stinger, countdown, \.\.\.\(globalCamera \? \{ globalCamera \} : \{\}\) \}/);
  assert.match(source, /const globalCamera = projectGlobalCamera\(rawSettings\.globalCamera\)/);
  assert.match(source, /const entryMs = Math\.max\(250, Math\.min\(3000, Number\(rawStinger\.entryMs\)/);
  assert.match(source, /"countdown", "screen"\]\.includes\(l\?\.type\)/);
});

const legacy = await readFile(new URL("../supabase/functions/studio-sync/index.ts", import.meta.url), "utf8");
test("legacy endpoint denies all non-load actions before database access", () => {
  assert.match(legacy, /if\(body\?\.action!=="load"\)return json\(\{error:"legacy_endpoint_read_only"\},403\)/);
  assert.ok(legacy.indexOf('legacy_endpoint_read_only') < legacy.indexOf('const db=createClient'));
  assert.doesNotMatch(legacy, /\.(insert|update|upsert|delete|remove|createSignedUploadUrl)\(/);
  assert.match(legacy, /toPublicState\(data.state\)/);
  assert.match(legacy, /room_not_found/);
});
