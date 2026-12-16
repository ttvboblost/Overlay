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
  const source = [server, module, management, html].join("\n").toLowerCase();
  for (const marker of ["lovable.app", "lovable.dev", "lovable.cloud", "boblostchats"]) {
    assert.equal(source.includes(marker), false, `Unexpected external Lovable dependency marker: ${marker}`);
  }
  assert.match(server, /\/api\/mod-center\/workspace/);
  assert.match(server, /\/auth\/platform\/:platform/);
  assert.match(server, /wxhmdvbsktdtdtzeweru\.supabase\.co/);
});

test("MOD CENTER exposes native platform moderation actions", async () => {
  const [server, management, module] = await Promise.all([
    read("../server.js"),
    read("../public/studio-mod-center-management.js"),
    read("../public/studio-mod-center.js")
  ]);
  for (const route of [
    "/api/mod-center/moderation/action",
    "/api/mod-center/moderation/clear"
  ]) assert.ok(server.includes(route), `Missing route ${route}`);
  for (const action of ["timeout", "ban", "unban"]) assert.ok(server.includes(action));
  assert.match(management, /Ações de moderação/);
  assert.match(management, /Limpar chat Twitch/);
  assert.match(module, /userId:tags\["user-id"\]/);
  assert.match(module, /moderateMessage\(message,action\)/);
  assert.ok(module.includes('option.value="channel:"+channel.id'));
  assert.ok(module.includes('replace(/^channel:/,"")'));
  assert.ok(module.includes("data-mod-chat-channel"));
  assert.match(module, /replace\(\/\^channel:\/\/,\"\"\)/);
  assert.match(server, /author_platform_id:String\(m\.userId/);
  assert.match(server, /moderator:manage:banned_users/);
  assert.match(server, /query\.set\("user_id",targetUserId\)/);
  assert.match(server, /forHandle:handle\.slice\(1\)/);
  assert.match(server, /correspondência exata para esse canal Twitch/);

});
