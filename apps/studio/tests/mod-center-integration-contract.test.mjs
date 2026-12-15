import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const root = new URL("../", import.meta.url);
const read = path => readFile(new URL(path, root), "utf8");

test("Twitch and YouTube authorization is native to Studio", async () => {
  const server = await read("server.js");
  const app = await read("public/studio-app.js");
  assert.match(server, /app\.get\("\/auth\/platform\/:platform"/);
  assert.match(server, /app\.get\("\/auth\/platform\/:platform\/callback"/);
  assert.match(server, /makePlatformState\(platform,user\)/);
  assert.match(server, /readPlatformState\(req\.query\.state,platform,user\)/);
  assert.match(server, /saveNativePlatformConnection/);
  assert.match(server, /encryptConnectionSecret\(JSON\.stringify\(tokenBundle\)\)/);
  assert.match(server, /app\.get\("\/api\/platform-connections"/);
  assert.match(app, /connectNativeTwitch/);
  assert.match(app, /connectNativeYouTube/);
  assert.ok(app.includes('location.href="/auth/platform/"+platform'));
  assert.doesNotMatch(server, /boblostchats\.lovable\.app/);
  assert.doesNotMatch(app, /boblostchats\.lovable\.app/);
});

test("Studio provides native channel, unified chat, moderation and live endpoints", async () => {
  const server = await read("server.js");
  const center = await read("public/studio-mod-center.js");
  assert.match(server, /app\.get\("\/api\/mod-center\/channels"/);
  assert.match(server, /app\.get\("\/api\/mod-center\/chat\/messages"/);
  assert.match(server, /app\.get\("\/api\/mod-center\/chat\/poll"/);
  assert.match(server, /app\.post\("\/api\/mod-center\/chat\/send"/);
  assert.match(server, /app\.post\("\/api\/mod-center\/chat\/delete"/);
  assert.match(server, /app\.get\("\/api\/mod-center\/live"/);
  assert.match(server, /moderator:manage:chat_messages/);
  assert.match(center, /CHAT UNIFICADO/);
  assert.match(center, /connectTwitch\(state\.channels\.filter\(channel=>channel\.platform==="twitch"\)\)/);
  assert.match(center, /pollYouTube\(channel\)/);
  assert.match(center, /target\.value==="both"/);
});

test("Studio unified chat stays embedded and the main Connections tab retains Clips", async () => {
  const app = await read("public/studio-app.js");
  const html = await read("public/index.html");
  assert.match(app, /modCenterWorkspace\.mountChat\(mainChatPane\)/);
  assert.match(app, /clipConnectionForm/);
  assert.match(html, /chatDeckView/);
  assert.match(html, /Deck/);
});

test("Studio native connection secrets use the encrypted Studio connection store", async () => {
  const server = await read("server.js");
  const sync = await read("supabase/functions/studio-sync-v2/index.ts");
  assert.match(server, /secretCiphertext:encryptConnectionSecret/);
  assert.match(server, /decryptConnectionSecret\(row\.secret_ciphertext\)/);
  assert.match(sync, /"twitch","youtube"/);
});
