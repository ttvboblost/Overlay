import resolveStudio from "../studio-environment.js";
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("MOD CENTER is implemented in Studio without Lovable runtime dependencies", async () => {
  const [server, module, management, html] = await Promise.all([
    read("../server.js"),
    read("../public/studio-mod-center.js"),
    read("../public/studio-mod-center-management.js"),
    read("../public/index.html")
  ]);
  const source = [server, module, management, html, await read("../studio-environment.js")].join("\n").toLowerCase();
  for (const marker of ["lovable.app", "lovable.dev", "lovable.cloud", "boblostchats"]) {
    assert.equal(source.includes(marker), false, `Unexpected external Lovable dependency marker: ${marker}`);
  }
  assert.match(server, /\/api\/mod-center\/workspace/);
  assert.match(server, /\/auth\/platform\/:platform/);
  assert.ok(server.includes('require("./studio-environment")(process.env).sync'));
  assert.equal(new URL(resolveStudio({}).sync).hostname, "wxhmdvbsktdtdtzeweru.supabase.co");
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
  assert.ok(server.includes("forHandle:handle"));
});

test("live status verification distinguishes live, offline and API errors", async () => {
  const [server, module, chat] = await Promise.all([
    read("../server.js"),
    read("../public/studio-mod-center.js"),
    read("../public/chat.html")
  ]);
  assert.match(server, /status:"live"/);
  assert.match(server, /status:"offline"/);
  assert.match(server, /status:"error"/);
  assert.match(server, /Cache-Control","no-store"/);
  assert.match(server, /result\?30000:15000/);
  assert.match(server, /liveBroadcasts\?/);
  assert.match(server, /_refreshAfterUnauthorized/);
  assert.match(server, /accountLogin/);
  assert.match(server, /account\.login/);
  assert.match(server, /chat-view\/:channel/);
  assert.match(chat, /location\.pathname\.startsWith\("\/chat-view\/"\)/);
  assert.match(module, /ERRO DE VERIFICAÇÃO/);
  assert.match(module, /Tentar novamente/);
  assert.doesNotMatch(module, /embed\/live_stream\?channel=/);
});
