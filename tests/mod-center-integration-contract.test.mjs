import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const root = new URL("../", import.meta.url);
const read = path => readFile(new URL(path, root), "utf8");

test("Twitch and YouTube OAuth are native to the deployed Studio server", async () => {
  const server = await read("server.js");
  const app = await read("public/studio-app.js");
  const management = await read("public/studio-mod-center-management.js");
  assert.match(server, /app\.get\("\/auth\/platform\/:platform"/);
  assert.match(server, /app\.get\("\/auth\/platform\/:platform\/callback"/);
  assert.match(server, /readPlatformState\(req\.query\.state,platform,user,nativeStateBinding\(req,platform\)\)/);
  assert.match(server, /saveNativePlatformConnection/);
  assert.match(server, /new BroadcastChannel\("bob-lost-studio-platform-oauth"\)/);
  assert.match(server, /Sessão do Studio não encontrada/);
  assert.match(server, /safeReason=String\(reason\|\|"erro desconhecido"\).*replace/);
  assert.match(server, /Solicitação OAuth inválida ou expirada/);
  assert.match(server, /encryptConnectionSecret\(JSON\.stringify\(tokens\)\)/);
  assert.match(server, /app\.get\("\/api\/platform-connections"/);
  assert.match(app, /connectNativeTwitch/);
  assert.match(app, /connectNativeYouTube/);
  assert.match(app, /bls-platform-oauth-result/);
  assert.match(app, /window\.open\("\/auth\/platform\/"\+platform/);
  assert.match(management, /window\.open\("\/auth\/platform\/"\+platform/);
  assert.match(management, /window\.open\("\/auth\/platform\/"\+platform/);
  assert.doesNotMatch(server, /boblostchats\.lovable\.app/);
  assert.doesNotMatch(app, /boblostchats\.lovable\.app/);
  assert.doesNotMatch(management, /boblostchats\.lovable\.app/);
});

test("Studio implements native channels, channel management, unified chat and moderation", async () => {
  const server = await read("server.js");
  const center = await read("public/studio-mod-center.js");
  const management = await read("public/studio-mod-center-management.js");
  for (const route of [
    '/api/mod-center/workspace',
    '/api/mod-center/channels',
    '/api/mod-center/channels/add',
    '/api/mod-center/channels/update',
    '/api/mod-center/channels/remove',
    '/api/mod-center/channels/reorder',
    '/api/mod-center/preferences',
    '/api/mod-center/profile',
    '/api/mod-center/chat/messages',
    '/api/mod-center/chat/poll',
    '/api/mod-center/chat/send',
    '/api/mod-center/chat/delete',
    '/api/mod-center/live'
  ]) assert.ok(server.includes(route), "missing native route "+route);
  assert.match(server, /moderator:manage:chat_messages/);
  assert.match(server, /persistNativeChat/);
  assert.match(server, /getPersistedNativeChat/);
  assert.match(center, /CHAT UNIFICADO/);
  assert.match(center, /connectTwitch\(state\.channels\.filter\(channel=>channel\.platform==="twitch"\)\)/);
  assert.match(center, /pollYouTube\(channel\)/);
  assert.match(center, /target\.value==="both"/);
  assert.match(management, /api\/mod-center\/channels\/add/);
  assert.match(management, /api\/mod-center\/preferences/);
  assert.match(management, /api\/mod-center\/profile/);
  assert.match(management, /CANAIS RECENTES/);
});

test("Unified chat and the Deck + Chat read-only surface remain inside Studio", async () => {
  const app = await read("public/studio-app.js");
  const center = await read("public/studio-mod-center.js");
  const management = await read("public/studio-mod-center-management.js");
  const html = await read("public/index.html");
  assert.match(app, /modCenterWorkspace\.mountChat\(mainChatPane,\{readOnly:true(?:,scope:"deck")?\}\)/);
  assert.match(management, /const parsed=JSON\.parse\(existing\.public_value\?\?"\[\]"\)/);
  assert.match(management, /workspace\.setDeckChannels\?\.\(selected\)/);
  assert.match(app, /modCenterWorkspace\.setDeckChannels\(\)/);
  assert.match(app, /Deck \+ Chat bloqueado nos canais próprios da conta conectada/);
  const centerSource = await read("public/studio-mod-center.js");
  assert.match(centerSource, /setDeckChannels\(ids\)\{const allowed=new Set\(ownedChannels\(\)\.map\(channel=>String\(channel\.id\)\)\);const selected=Array\.isArray\(ids\)\?ids:ownedChannels\(\)\.map\(channel=>channel\.id\);state\.deckChannelIds=Array\.from\(new Set\(selected\.map\(String\)\.filter\(id=>allowed\.has\(id\)\)\)\);renderMessages\(\);\}/);
  assert.match(centerSource, /deckChannelIds: \[\]/);
  assert.match(centerSource, /state\.deckChannelIds=Array\.from\(new Set\(selected\.map\(String\)\.filter\(id=>allowed\.has\(id\)\)\)\)/);
  assert.doesNotMatch(centerSource, /bobLostDeckChatChannelIds/);
  assert.match(management, /workspace\.setDeckChannels\?\.\(selected\)/);
  assert.match(management, /let selected=channels\.filter\(Boolean\)\.map\(function\(channel\)\{return String\(channel\.id\?\?""\);\}\)\.filter\(Boolean\)/);
  assert.doesNotMatch(management, /localStorage\.getItem\("bobLostDeckChatChannelIds"\)/);
  assert.match(app, /saveDeckChatChannels/);
  assert.match(center, /mountChat\(chatPane, options=\{\}\)/);
  assert.match(center, /dataset\.readOnly/);
  assert.match(center, /if\(refreshChatButton\)refreshChatButton\.addEventListener/);
  assert.match(html, /chatDeckView/);
  assert.match(html, /studio-mod-center-management\.js/);
});

test("The independent Deck preview and PWA OAuth-safe update flow stay inside Studio", async () => {
  const app = await read("public/studio-app.js");
  const updater = await read("public/pwa-update.js");
  const worker = await read("public/sw.js");
  assert.match(app, /modCenterWorkspace\.mountDeckPreview\(studioModCenterPreviewHost\)/);
  assert.doesNotMatch(app, /modCenterWorkspace\.mountPreview\(studioModCenterPreviewHost\)/);
  assert.match(app, /modCenterWorkspace\.mountPreview\(modCenterPreviewHost\)/);
  assert.match(app, /modCenterWorkspace\.mountChat\(mainChatPane,\{readOnly:true(?:,scope:"deck")?\}\)/);
  assert.match(updater, /bls-platform-oauth-start/);
  assert.match(updater, /event\.key !== "bls-platform-oauth-result"/);
  assert.match(updater, /oauthTimeout = window\.setTimeout\(finishOAuth, 600000\)/);
  assert.match(updater, /lastOAuthResultKey/);
  assert.match(updater, /if \(oauthInProgress\) return/);
  assert.match(worker, /event\.data\.type === "SKIP_WAITING"/);
  assert.doesNotMatch(worker, /self\.skipWaiting\(\);\s*\}\)\(\);/);
});

test("Platform tokens are encrypted in the Studio account connection store", async () => {
  const server = await read("server.js");
  const sync = await read("supabase/functions/studio-sync-v2/index.ts");
  assert.match(server, /secretCiphertext:encryptConnectionSecret/);
  assert.match(server, /decryptConnectionSecret\(row\.secret_ciphertext\)/);
  assert.match(sync, /"twitch","youtube"/);
  assert.match(sync, /secret_ciphertext/);
});
