import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const root = new URL("../", import.meta.url);
const read = path => readFile(new URL(path, root), "utf8");

test("native MOD CENTER schema is Studio-owned and isolates every record by Studio account", async () => {
  const sql = await read("supabase/migrations/20261215190000_add_native_mod_center.sql");
  for (const table of [
    "studio_platform_channels",
    "studio_chat_messages",
    "studio_platform_events",
    "studio_moderation_preferences",
    "studio_platform_oauth_requests"
  ]) {
    assert.match(sql, new RegExp("create table if not exists public\\." + table));
    assert.match(sql, new RegExp("alter table public\\." + table + " enable row level security"));
    assert.match(sql, new RegExp('create policy "studio server only[^"]*" on public\\.' + table));
  }
  assert.match(sql, /owner_email text not null/);
  assert.match(sql, /unique \(owner_email, platform, provider_channel_id\)/);
  assert.match(sql, /unique \(owner_email, platform, provider_message_id\)/);
  assert.doesNotMatch(sql, /auth\\.users|authorized_accounts|app_user_connections/);
});

test("native MOD CENTER schema is staged, not applied to the shared production database", async () => {
  const sql = await read("supabase/migrations/20261215190000_add_native_mod_center.sql");
  assert.match(sql, /intentionally staged only/);
  assert.match(sql, /currently share one project/);
});
