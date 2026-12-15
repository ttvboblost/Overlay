import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const root = new URL("../", import.meta.url);
const read = path => readFile(new URL(path, root), "utf8");

test("MOD CENTER bridge keeps its bearer credential on the Studio server", async () => {
  const server = await read("server.js");
  const app = await read("public/studio-app.js");
  assert.match(server, /async function getModCenterCredential\(user\)/);
  assert.match(server, /decryptConnectionSecret\(connection\.secret_ciphertext\)/);
  assert.match(server, /Authorization":"Bearer "\+token/);
  assert.match(server, /app\.get\("\/api\/mod-center\/channels"/);
  assert.match(server, /app\.post\("\/api\/mod-center\/revoke"/);
  assert.match(server, /data\.connection\?\.kind!=="clips"/);
  assert.ok(server.includes("if(/\\.(?:html|js|css)$/.test(filePath)"));
  assert.match(app, /kind:"mod-center"/);
  assert.match(app, /secret:data\.token/);
  assert.match(app, /modCenterManualToken/);
  assert.match(app, /event\.source\?\.postMessage/);
  assert.doesNotMatch(app, /localStorage\.setItem\([^\n]*data\.token/);
});

test("MOD CENTER pairing validates the origin, nonce, signature format and scopes", async () => {
  const app = await read("public/studio-app.js");
  const center = await read("public/studio-mod-center.js");
  assert.match(app, /event\.origin!=="https:\/\/boblostchats\.lovable\.app"/);
  assert.match(app, /data\.nonce!==pendingModCenterNonce/);
  assert.match(app, /bls_studio_\(\?:v2_\)\?\[0-9a-f-\]\{36\}\\\./);
  assert.match(app, /required\.every\(scope=>data\.scopes\.includes\(scope\)\)/);
  assert.match(app, /channels:manage.*workspace:read.*preferences:manage.*profile:manage.*credentials:read/);
  assert.match(center, /api\/mod-center\/chat\/ingest/);
  assert.match(center, /api\/mod-center\/chat\/poll/);
  assert.match(center, /api\/mod-center\/chat\/send/);
  assert.match(center, /api\/mod-center\/chat\/delete/);
  assert.match(center, /Twitch \+ YouTube/);
  assert.match(center, /target\.value==="both"/);
  assert.match(center, /connectTwitch\(state\.channels\.filter\(channel=>channel\.platform==="twitch"\)\)/);
  assert.match(center, /pollYouTube\(channel\)/);
});

test("Studio unified chat is the active chat surface, not the legacy external iframe", async () => {
  const app = await read("public/studio-app.js");
  const center = await read("public/studio-mod-center.js");
  assert.match(app, /modCenterWorkspace\.mountChat\(mainChatPane\)/);
  assert.match(app, /modCenterWorkspace\.load\(\)/);
  assert.match(center, /oldFrame\.src="about:blank"/);
  assert.match(center, /CHAT UNIFICADO • MOD CENTER/);
  assert.match(center, /wss:\/\/irc-ws\.chat\.twitch\.tv:443/);
});

test("Studio Sync explicitly allows the private MOD CENTER connection kind", async () => {
  const sync = await read("supabase/functions/studio-sync/index.ts");
  assert.match(sync, /"mod-center"/);
  assert.match(sync, /secret_ciphertext/);
});
