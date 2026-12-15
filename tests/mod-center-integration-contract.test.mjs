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
  assert.match(app, /bls_studio_v2_/);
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
  assert.match(app, /modCenterWorkspace\.mountChat\(mainChatPane,\{readOnly:true\}\)/);
  assert.match(app, /modCenterWorkspace\.load\(\)/);
  assert.match(center, /mountChat\(chatPane, options=\{\}\)/);
  assert.match(center, /CHAT UNIFICADO • MOD CENTER/);
  assert.match(center, /wss:\/\/irc-ws\.chat\.twitch\.tv:443/);
});

test("Studio Sync explicitly allows the private MOD CENTER connection kind", async () => {
  const sync = await read("supabase/functions/studio-sync/index.ts");
  assert.match(sync, /"mod-center"/);
  assert.match(sync, /secret_ciphertext/);
});

test("MOD CENTER opens a standalone consent page and supports explicit rejection", async () => {
  const route = await read("apps/mod-center/src/routes/_authenticated/conexoes.tsx");
  const connections = await read("apps/mod-center/src/components/mod-center/connections.tsx");
  const app = await read("public/studio-app.js");
  assert.match(route, /search\.studioConnect==='1'\|\|search\.studioPlatforms==='1'\?<[A-Za-z]+Page data=\{data\}\/?>/);
  assert.match(connections, /if\(isStudioPopup\)return <main/);
  assert.match(connections, /Recusar e voltar ao Studio/);
  assert.match(connections, /BOB_LOST_STUDIO_INTEGRATION_REJECTED/);
  assert.match(app, /Autorização recusada\. Nenhuma conexão foi alterada\./);
});

test("Studio renders the full MOD CENTER workspace locally instead of a cross-site iframe", async () => {
  const center = await read("public/studio-mod-center.js");
  const management = await read("public/studio-mod-center-management.js");
  const app = await read("public/index.html");
  assert.match(center, /module-dashboard modcenter-module/);
  assert.doesNotMatch(center, /boblostchats\.lovable\.app\/moderacao/);
  assert.doesNotMatch(center, /shell\.style\.display\s*=\s*["']none["']/);
  assert.match(management, /data-mod-management-host/);
  assert.match(management, /\/api\/mod-center\/channels\/add/);
  assert.match(management, /\/api\/mod-center\/preferences/);
  assert.match(management, /\/api\/mod-center\/profile/);
  assert.match(app, /studio-mod-center-management\.js\?v=5/);
});

test("MOD CENTER platform OAuth stays in a consent popup and returns to Studio", async () => {
  const route = await read("apps/mod-center/src/routes/_authenticated/conexoes.tsx");
  const guard = await read("apps/mod-center/src/routes/_authenticated/route.tsx");
  const auth = await read("apps/mod-center/src/components/mod-center/auth.tsx");
  const connections = await read("apps/mod-center/src/components/mod-center/connections.tsx");
  const app = await read("public/studio-app.js");
  const management = await read("public/studio-mod-center-management.js");
  assert.match(route, /studioPlatforms==='1'/);
  assert.match(guard, /studioPlatforms/);
  assert.match(auth, /studioPlatforms=1/);
  assert.match(connections, /Conectar plataformas/);
  assert.match(connections, /BOB_LOST_STUDIO_PLATFORMS_CONNECTED/);
  assert.match(app, /studioPlatforms:"1"/);
  assert.match(app, /BOB_LOST_STUDIO_PLATFORMS_ACK/);
  assert.doesNotMatch(management, /boblostchats\.lovable\.app/);
});
