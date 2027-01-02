import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const [html, modCenter, clips, server, management, studioApp, clipsServer] = await Promise.all([
  readFile(new URL("../public/index.html", import.meta.url), "utf8"),
  readFile(new URL("../public/studio-mod-center.js", import.meta.url), "utf8"),
  readFile(new URL("../public/studio-clips.js", import.meta.url), "utf8"),
  readFile(new URL("../server.js", import.meta.url), "utf8"),
  readFile(new URL("../public/studio-mod-center-management.js", import.meta.url), "utf8"),
  readFile(new URL("../public/studio-app.js", import.meta.url), "utf8"),
  readFile(new URL("../services/clips-api/src/index.ts", import.meta.url), "utf8"),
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
  assert.doesNotMatch(modCenter, /data-mod-view="chat"/);
  assert.match(modCenter, /data-mod-panel="live"/);
  assert.match(modCenter, /credentials:\s*"same-origin"/);
  assert.match(studioApp, /studioPreviewPane/);
  assert.match(studioApp, /studioModCenterPreviewHost/);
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

test("Studio authorizes Twitch and YouTube directly without opening a second app", () => {
  assert.doesNotMatch(management, /window\.open\("\/auth\/platform\/"\+platform/);
  assert.match(management, /BobLostStudioOpenConnections/);
  assert.match(studioApp, /window\.open\("\/auth\/platform\/"\+platform/);
  assert.match(server, /app\.get\("\/auth\/platform\/:platform"/);
  assert.doesNotMatch(management, /boblostchats\.lovable\.app/);
});

test("CLIPS authorization returns directly to Studio without opening the Clips app", () => {
  assert.match(studioApp, /location\.href="\/auth\/clips"/);
  assert.match(server, /app\.get\("\/auth\/clips"/);
  assert.match(server, /app\.get\("\/auth\/clips\/callback"/);
  assert.match(server, /api\/studio\/exchange/);
  assert.match(clipsServer, /studioAuthTickets/);
  assert.match(clipsServer, /app\.post\("\/api\/studio\/exchange"/);
  assert.doesNotMatch(studioApp, /window\.open\([^\n]*bob-lost-clip\.onrender\.com/);
});

test("MOD CENTER refresh reports failures and refreshes its management workspace", () => {
  assert.match(management, /results\[0\]\?\.status==="fulfilled"&&results\[1\]\?\.status==="fulfilled"&&Boolean\(data\)/);
  assert.match(management, /data=null;credentials=null;/);
  assert.match(management, /topRefresh\.addEventListener\("click",function\(\)\{void loadWorkspaceData\(\);\}\)/);
});
