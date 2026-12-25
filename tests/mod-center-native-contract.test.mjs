import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import environment from "../server/studio-environment.js";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("MOD CENTER is implemented in Studio without Lovable runtime dependencies", async () => {
  const [server, module, management, html, config] = await Promise.all([
    read("../server.js"),
    read("../public/studio-mod-center.js"),
    read("../public/studio-mod-center-management.js"),
    read("../public/index.html"),
    read("../server/studio-environment.js")
  ]);
  const source = [server, module, management, html, config].join("\n").toLowerCase();
  for (const marker of ["lovable.app", "lovable.dev", "lovable.cloud", "boblostchats"]) {
    assert.equal(source.includes(marker), false, `Unexpected external Lovable dependency marker: ${marker}`);
  }
  assert.match(server, /\/api\/mod-center\/workspace/);
  assert.match(server, /\/auth\/platform\/:platform/);
  assert.match(server, /resolveStudioEnvironment\(process\.env\)/);
  assert.equal(environment.resolveStudioEnvironment({}).syncUrl,"https://wxhmdvbsktdtdtzeweru.supabase.co/functions/v1/studio-sync-v2");
  assert.match(server, /MOD_CENTER_SCOPE=process\.env\.STUDIO_STAGING/);
  assert.match(server, /nativePlatformLabel\(platform\)/);
});

test("MOD CENTER exposes native platform moderation actions", async () => {
  const [server, management] = await Promise.all([
    read("../server.js"),
    read("../public/studio-mod-center-management.js")
  ]);
  for (const route of [
    "/api/mod-center/moderation/action",
    "/api/mod-center/moderation/clear"
  ]) assert.ok(server.includes(route), `Missing route ${route}`);
  for (const action of ["timeout", "ban", "unban"]) assert.ok(server.includes(action));
  assert.match(management, /Ações de moderação/);
  assert.match(management, /Limpar chat Twitch/);
  assert.ok(server.includes("moderator:manage:banned_users"));
  assert.ok(server.includes('query.set("user_id",targetUserId)'));
  assert.ok(server.includes("forHandle:handle.slice(1)"));
});
