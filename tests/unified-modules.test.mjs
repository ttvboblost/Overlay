import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const [html, modCenter, clips, server, management] = await Promise.all([
  readFile(new URL("../public/index.html", import.meta.url), "utf8"),
  readFile(new URL("../public/studio-mod-center.js", import.meta.url), "utf8"),
  readFile(new URL("../public/studio-clips.js", import.meta.url), "utf8"),
  readFile(new URL("../server.js", import.meta.url), "utf8"),
  readFile(new URL("../public/studio-mod-center-management.js", import.meta.url), "utf8"),
]);

test("Studio shell loads MOD CENTER and CLIPS as local modules", () => {
  assert.match(html, /<script src="\/studio-mod-center\.js(?:\?[^"]*)?"><\/script>/);
  assert.match(html, /<script src="\/studio-clips\.js(?:\?[^"]*)?"><\/script>/);
  assert.doesNotMatch(html, /<iframe[^>]+(?:boblostchats\.lovable\.app|bob-lost-clip\.onrender\.com)/i);
});

test("MOD CENTER exposes its workspace inside the Studio runtime", () => {
  assert.match(modCenter, /createWorkspace/);
  assert.match(modCenter, /Chat unificado/);
  assert.match(modCenter, /data-mod-view="live"/);
  assert.match(modCenter, /data-mod-view="chat"/);
  assert.match(modCenter, /credentials:\s*"same-origin"/);
});

test("CLIPS exposes its full workspace inside Studio and uses same-origin management routes", () => {
  assert.match(clips, /createWorkspace/);
  for (const view of ["overview", "create", "integrations", "history", "account"]) {
    assert.match(clips, new RegExp(`data-clips-panel=\\\\?"${view}\\\\?"`));
  }
  assert.match(clips, /request\("\/api\/clip\/management"/);
  assert.match(clips, /request\("\/api\/clips\/history"/);
  assert.match(clips, /BobLostStudioConnectClips/);
});

test("YouTube OAuth is handled by Studio with PKCE and encrypted account storage", () => {
  assert.match(server, /app\.post\("\/api\/public\/oauth\/youtube\/start"/);
  assert.match(server, /app\.get\("\/api\/public\/oauth\/youtube\/return"/);
  assert.match(server, /code_challenge_method:"S256"/);
  assert.match(server, /code_verifier:saved\.verifier/);
  assert.match(server, /encryptConnectionSecret\(secret\)/);
  assert.match(server, /kind:"youtube-oauth"/);
  assert.match(server, /app\.get\("\/api\/youtube\/connection"/);
  assert.match(management, /\/api\/public\/oauth\/youtube\/start/);
  assert.match(management, /window\.open\("about:blank","bobLostYouTubeOAuth"/);
  assert.doesNotMatch(management, /boblostchats\.lovable\.app/);
});

test("Twitch OAuth is handled by Studio with signed state and encrypted account storage", () => {
  assert.match(server, /app\.post\("\/api\/public\/oauth\/twitch\/start"/);
  assert.match(server, /app\.get\("\/api\/public\/oauth\/twitch\/return"/);
  assert.match(server, /TWITCH_REDIRECT_URI/);
  assert.match(server, /readTwitchState/);
  assert.match(server, /JSON\.stringify\(new URL\(TWITCH_REDIRECT_URI\)\.origin\)/);\n  assert.match(server, /JSON\.stringify\(new URL\(YOUTUBE_REDIRECT_URI\)\.origin\)/);\n  assert.match(server, /kind:"twitch-oauth"/);
  assert.match(server, /encryptConnectionSecret\(secret\)/);
  assert.match(server, /app\.get\("\/api\/twitch\/connection"/);
  assert.match(management, /\/api\/public\/oauth\/twitch\/start/);
  assert.match(management, /window\.open\("about:blank","bobLostTwitchOAuth"/);
});
