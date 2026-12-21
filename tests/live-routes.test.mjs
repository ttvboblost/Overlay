import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const express = require("express");
const live = require("../server/live-routes.js");

/**
 * Monta o router como o server.js monta: express.json global de 1 MB, depois mount().
 * Supabase (callSyncFunction) e YouTube são falsos e controláveis.
 */
function harness({ youtube = false, youtubeFails = null, syncFails = false, slowSave = 0 } = {}) {
  const rows = [];
  const logs = [], events = [];
  if (youtube) rows.push({ id: "yt", kind: "youtube", label: "YouTube", secret_ciphertext: "v1.x" });
  const enc = (v) => "v1.enc." + Buffer.from(v).toString("base64url");
  const dec = (v) => Buffer.from(String(v).split(".")[2], "base64url").toString();
  let clock = 1_000_000;
  const app = express();
  app.use(express.json({ limit: "1mb" }));
  app.get("/auth/me", (req, res) => res.json({ owner: "server.js" })); // rota alheia: não pode ser tocada
  const router = live.mount(app, {
    readStudioSession: (req) => req.get("x-test-user") ? { sub: req.get("x-test-user"), sid: "s", email: "a@b.c" } : null,
    encryptConnectionSecret: enc, decryptConnectionSecret: dec,
    callSyncFunction: async (p) => {
      if (syncFails) throw new Error("supabase down token=abc123 rtmps://x/live_1_secret");
      if (p.action === "list-connections") return { connections: rows.map((r) => ({ ...r })) };
      if (p.action === "save-connection") {
        if (slowSave) await new Promise((r) => setTimeout(r, slowSave));
        const i = rows.findIndex((r) => r.id === p.id);
        const row = { id: p.id || "r" + rows.length, kind: p.kind, label: p.label, endpoint: p.endpoint, secret_ciphertext: p.secretCiphertext };
        if (i >= 0) rows[i] = row; else rows.push(row);
        return { id: row.id };
      }
      if (p.action === "delete-connection") { rows.splice(rows.findIndex((r) => r.id === p.id), 1); return { ok: true }; }
      throw new Error("unexpected " + p.action);
    },
    getNativePlatform: async () => {
      if (youtubeFails) throw new Error(youtubeFails);
      if (!youtube) throw new Error("Conecte a conta YouTube");
      return { tokens: { access_token: "ya29.secret" } };
    },
    nativeFetch: async (_p, _t, path) => {
      if (path.startsWith("liveStreams?") && !path.includes("POST")) return { items: [{ id: "st1", snippet: { title: "BOB LOST STUDIO (app)" },
        cdn: { ingestionInfo: { rtmpsIngestionAddress: "rtmps://a.rtmps.youtube.com/live2", streamName: "abcd-efgh-ijkl-mnop" } } }] };
      if (path.startsWith("liveBroadcasts?")) return { id: "bc1" };
      return {};
    },
    recordNativeEvent: async (...event) => { events.push(event); },
    log: (level, msg) => logs.push(level + " " + msg),
  }, { now: () => clock });
  const server = app.listen(0);
  const base = "http://127.0.0.1:" + server.address().port;
  const call = (path, { method = "GET", body, raw, user = "u1", native = false, origin, headers = {} } = {}) => fetch(base + path, {
    method, body: raw !== undefined ? raw : body && JSON.stringify(native && ["/api/live/heartbeat", "/api/live/stop"].includes(path) ? { nativeToken: router.sessions.get(body.sessionId)?.nativeToken || "unknown_token", ...body } : body),
    headers: { "content-type": "application/json", ...(user ? { "x-test-user": user } : {}), ...(native ? { "x-bls-native": "1" } : {}),
      ...(origin ? { origin } : {}), ...headers },
  }).then(async (r) => ({ status: r.status, json: await r.json().catch(() => null), headers: r.headers }));
  return { call, rows, logs, events, router, tick: (ms) => { clock += ms; }, close: () => { router.close(); server.close(); } };
}

const saveKick = (h) => h.call("/api/live/destinations", { method: "POST",
  body: { platform: "kick", ingestUrl: "rtmps://ingest.kick.example:443/app/", streamKey: "sk_us_abcdefgh" } });
const startKick = (h, extra = {}) => h.call("/api/live/start", { method: "POST", native: true, body: { destination: "kick" }, ...extra });

// ---------------------------------------------------------------- contrato de montagem

test("exige todas as dependências do server.js ao montar", () => {
  assert.throws(() => live.createLiveRouter({}), /dependência ausente: readStudioSession/);
});

test("só responde em /api/live e não toca rotas do server.js", async () => {
  const h = harness();
  try {
    assert.deepEqual((await h.call("/auth/me")).json, { owner: "server.js" });
    const r = await h.call("/api/live/nao-existe");
    assert.equal(r.status, 404);
    assert.equal(r.json.error, "not_found");
    assert.equal(r.headers.get("cache-control"), "no-store");
  } finally { h.close(); }
});

// ---------------------------------------------------------------- destinos

test("lista destinos sem expor a chave e exige login", async () => {
  const h = harness();
  try {
    const anon = await h.call("/api/live/destinations", { user: null });
    assert.equal(anon.status, 401);
    assert.deepEqual(Object.keys(anon.json).sort(), ["error", "message", "ok"]);
    await h.call("/api/live/destinations", { method: "POST", body: { platform: "twitch", streamKey: "live_123456789_abcdef" } });
    const { json } = await h.call("/api/live/destinations");
    const twitch = json.destinations.find((d) => d.id === "twitch");
    assert.equal(twitch.ready, true);
    assert.equal(twitch.keyMasked, "••••cdef");
    assert.doesNotMatch(JSON.stringify(json), /live_123456789/);
    assert.match(h.rows[0].secret_ciphertext, /^v1\./);
  } finally { h.close(); }
});

test("validação de destino: plataforma, URL, chave e campos extras", async () => {
  const h = harness();
  try {
    const post = (body) => h.call("/api/live/destinations", { method: "POST", body });
    assert.equal((await post({ platform: "facebook", streamKey: "abcdefgh" })).json.error, "invalid_platform");
    assert.equal((await post({ platform: "kick", ingestUrl: "https://evil.example", streamKey: "sk_abcdefgh" })).json.error, "invalid_ingest");
    assert.equal((await post({ platform: "kick", ingestUrl: "rtmps://user:pw@x.example/app", streamKey: "sk_abcdefgh" })).json.error, "invalid_ingest");
    assert.equal((await post({ platform: "kick", ingestUrl: "rtmps://x.example/app", streamKey: "curta" })).json.error, "invalid_key");
    assert.equal((await post({ platform: "kick", ingestUrl: "rtmps://x.example/app" })).json.error, "invalid_key");
    const extra = await post({ platform: "kick", streamKey: "sk_abcdefgh", admin: true });
    assert.equal(extra.status, 400);
    assert.equal(extra.json.error, "invalid_payload");
    assert.match(extra.json.message, /admin/);
    const tipo = await post({ platform: "kick", streamKey: 12345678 });
    assert.equal(tipo.json.error, "invalid_payload");
    assert.equal(h.rows.length, 0);
  } finally { h.close(); }
});

test("conflito: duas gravações da mesma chave ao mesmo tempo → 409", async () => {
  const h = harness({ slowSave: 80 });
  try {
    const [a, b] = await Promise.all([saveKick(h), saveKick(h)]);
    assert.deepEqual([a.status, b.status].sort(), [200, 409]);
    assert.equal((a.status === 409 ? a : b).json.error, "save_in_progress");
    assert.equal(h.rows.length, 1);
  } finally { h.close(); }
});

test("apaga a chave salva e responde no formato padrão", async () => {
  const h = harness();
  try {
    await saveKick(h);
    assert.deepEqual((await h.call("/api/live/destinations/kick", { method: "DELETE" })).json, { ok: true, removed: true });
    assert.equal((await h.call("/api/live/destinations/kick", { method: "DELETE" })).json.removed, false);
    assert.equal((await h.call("/api/live/destinations/xyz", { method: "DELETE" })).json.error, "invalid_platform");
  } finally { h.close(); }
});

// ---------------------------------------------------------------- payloads quebrados

test("JSON inválido, array e corpo grande demais", async () => {
  const h = harness();
  try {
    const arr = await h.call("/api/live/start", { method: "POST", native: true, raw: "[1,2]" });
    assert.equal(arr.status, 400);
    assert.equal(arr.json.error, "invalid_payload");
    const big = await h.call("/api/live/destinations", { method: "POST", raw: JSON.stringify({ platform: "kick", streamKey: "x".repeat(20_000) }) });
    assert.equal(big.status, 413);
    assert.equal(big.json.error, "payload_too_large");
    const ctl = await h.call("/api/live/start", { method: "POST", native: true, body: { destination: "kick", title: "oi\u0007" } });
    assert.equal(ctl.json.error, "invalid_payload");
  } finally { h.close(); }
});

// ---------------------------------------------------------------- ciclo da live

test("start só pelo app nativo, devolve URL completa e isola sessões por usuário", async () => {
  const h = harness();
  try {
    await saveKick(h);
    assert.equal((await h.call("/api/live/start", { method: "POST", body: { destination: "kick" } })).json.error, "native_only");
    assert.equal((await startKick(h, { origin: "https://evil.example" })).status, 403);
    const ok = await startKick(h);
    assert.equal(ok.status, 200);
    assert.equal(ok.json.ok, true);
    assert.equal(ok.json.rtmpUrl, "rtmps://ingest.kick.example:443/app/sk_us_abcdefgh");
    assert.match(ok.json.sessionId, /^[A-Za-z0-9_-]{22}$/);
    const other = await h.call("/api/live/heartbeat", { method: "POST", native: true, user: "u2", body: { sessionId: ok.json.sessionId } });
    assert.equal(other.status, 404);
    assert.equal(other.json.error, "session_not_found");
    const hb = await h.call("/api/live/heartbeat", { method: "POST", native: true,
      body: { sessionId: ok.json.sessionId, state: "adjusting", bitrate: 2_400_000, thermal: 2, source: "camera" } });
    assert.equal(hb.status, 200);
    assert.equal((await h.call("/api/live/status")).json.state, "adjusting");
    assert.equal((await h.call("/api/live/stop", { method: "POST", native: true, body: { sessionId: ok.json.sessionId } })).status, 200);
    assert.equal((await h.call("/api/live/status")).json.live, false);
  } finally { h.close(); }
});

test("stop repetido confirma só o transmissor e não grava evento duplicado", async () => {
  const h = harness();
  try {
    await saveKick(h);
    const live = await startKick(h);
    const sessionId = live.json.sessionId;
    const sendStop = (opts = {}) => h.call("/api/live/stop",
      { method: "POST", native: true, body: { sessionId }, ...opts });
    assert.equal((await sendStop()).status, 200);
    assert.equal((await sendStop({ body: { sessionId, nativeToken: "invalid_token" } })).status, 403);
    assert.equal((await sendStop({ user: "u2" })).status, 404);
    assert.deepEqual((await sendStop()).json, { ok: true });
    assert.equal(h.events.filter((event) => event[3].startsWith("Live encerrada")).length, 1);
    assert.equal((await h.call("/api/live/status")).json.state, "stopped");
    h.tick(11_000);
    assert.equal((await startKick(h)).status, 200);
    assert.equal((await sendStop()).status, 404);
    assert.equal((await h.call("/api/live/status")).json.state, "starting");
  } finally { h.close(); }
});

test("validação de start/heartbeat/stop", async () => {
  const h = harness();
  try {
    assert.equal((await startKick(h, { body: { destination: "facebook" } })).json.error, "invalid_destination");
    assert.equal((await startKick(h, { body: { destination: "kick", privacy: "secreto" } })).json.error, "invalid_payload");
    assert.equal((await startKick(h, { body: { destination: "kick", title: "x".repeat(101) } })).json.error, "invalid_payload");
    assert.equal((await startKick(h)).json.error, "key_missing");
    const hb = (body) => h.call("/api/live/heartbeat", { method: "POST", native: true, body });
    assert.equal((await hb({})).json.error, "invalid_payload");
    assert.equal((await hb({ sessionId: "../../etc" })).json.error, "invalid_payload");
    assert.equal((await hb({ sessionId: "abcdefgh12", state: "hacked" })).json.error, "invalid_payload");
    assert.equal((await hb({ sessionId: "abcdefgh12", bitrate: -1 })).json.error, "invalid_payload");
    assert.equal((await hb({ sessionId: "abcdefgh12", thermal: 2.5 })).json.error, "invalid_payload");
    assert.equal((await hb({ sessionId: "abcdefgh12" })).json.error, "session_not_found");
  } finally { h.close(); }
});

test("conflito: perda de heartbeat não autoriza substituir uma live", async () => {
  const h = harness();
  try {
    await saveKick(h);
    const first = await startKick(h);
    h.tick(11_000);
    const busy = await startKick(h);
    assert.equal(busy.status, 409);
    assert.equal(busy.json.error, "live_already_active");
    h.tick(60_000); // sem heartbeat: o app caiu
    const second = await startKick(h);
    assert.equal(second.status, 409);
    assert.equal((await h.call("/api/live/status")).json.state, "unknown");
    assert.equal(h.router.sessions.size, 1);
  } finally { h.close(); }
});

test("start rápido demais → 429", async () => {
  const h = harness();
  try {
    await saveKick(h);
    const s = await startKick(h);
    await h.call("/api/live/stop", { method: "POST", native: true, body: { sessionId: s.json.sessionId } });
    const again = await startKick(h);
    assert.equal(again.status, 429);
    assert.equal(again.json.error, "too_fast");
  } finally { h.close(); }
});

test("YouTube: sem conta explica; com conta devolve URL e link", async () => {
  const h = harness();
  try {
    const r = await h.call("/api/live/start", { method: "POST", native: true, body: { destination: "youtube" } });
    assert.equal(r.status, 400);
    assert.equal(r.json.error, "youtube_failed");
    assert.match(r.json.message, /Conecte o YouTube/);
  } finally { h.close(); }
  const ok = harness({ youtube: true });
  try {
    const r = await ok.call("/api/live/start", { method: "POST", native: true, body: { destination: "youtube", privacy: "unlisted" } });
    assert.equal(r.status, 200);
    assert.equal(r.json.rtmpUrl, "rtmps://a.rtmps.youtube.com/live2/abcd-efgh-ijkl-mnop");
    assert.equal(r.json.watchUrl, "https://www.youtube.com/watch?v=bc1");
  } finally { ok.close(); }
});

// ---------------------------------------------------------------- falhas e segredos

test("falha do Supabase vira 502 genérico e o log não vaza segredo", async () => {
  const h = harness({ syncFails: true });
  try {
    const r = await h.call("/api/live/destinations");
    assert.equal(r.status, 502);
    assert.equal(r.json.error, "upstream_failed");
    assert.doesNotMatch(JSON.stringify(r.json), /supabase|abc123/);
    const all = h.logs.join("\n");
    assert.match(all, /destinations falhou/);
    assert.doesNotMatch(all, /abc123|live_1_secret|rtmps:\/\/x/);
  } finally { h.close(); }
});

test("YouTube com erro que contém token: mensagem e log sem o token", async () => {
  const h = harness({ youtube: true, youtubeFails: "boom access_token=ya29.SEGREDO rtmps://a.youtube.com/live2/abcd-efgh-ijkl-mnop" });
  try {
    const r = await h.call("/api/live/start", { method: "POST", native: true, body: { destination: "youtube" } });
    assert.equal(r.json.error, "youtube_failed");
    const everything = JSON.stringify(r.json) + h.logs.join("\n");
    assert.doesNotMatch(everything, /ya29\.SEGREDO|abcd-efgh-ijkl-mnop/);
  } finally { h.close(); }
});

test("start nunca registra a URL RTMP no log", async () => {
  const h = harness();
  try {
    await saveKick(h);
    await startKick(h);
    assert.doesNotMatch(h.logs.join("\n"), /sk_us_abcdefgh|ingest\.kick/);
  } finally { h.close(); }
});

test("redact e validate (unidade)", () => {
  assert.equal(live.redact("x rtmps://h/app/sk_abc y"), "x rtmp://<oculto> y");
  assert.equal(live.redact("Bearer abc.def"), "Bearer <oculto>");
  assert.equal(live.validIngest("rtmp://h.example/app?k=1"), null);
  assert.equal(live.validIngest("rtmps://h.example:443/app/"), "rtmps://h.example:443/app");
  assert.equal(live.validate([], live.SCHEMAS.start).ok, false);
  assert.deepEqual(live.validate({ destination: "kick" }, live.SCHEMAS.start).value, { destination: "kick", title: "", privacy: "public" });
});


test("controle remoto: autenticação, isolamento, confirmação e idempotência", async () => {
  const h = harness();
  try {
    await saveKick(h); const started = await startKick(h); const sessionId = started.json.sessionId;
    const post = (body, extra = {}) => h.call("/api/live/command", { method: "POST", body: {sessionId, ...body}, ...extra });
    const stop = { id: "stop_command_0001", kind: "stop" };
    assert.equal((await post(stop, { user: null })).status, 401);
    assert.equal((await post(stop, { user: "other" })).status, 404);
    assert.equal((await post(stop, { origin: "https://foreign.example" })).status, 403);
    assert.equal((await post(stop)).status, 202);
    assert.equal((await h.call("/api/live/status")).json.live, true);
    assert.equal((await post(stop)).json.command.id, stop.id);
    assert.equal(h.router.sessions.get(sessionId).commands.length, 1);
    assert.equal((await post({...stop, kind: "mute", muted: true})).status, 409);
    assert.equal((await h.call("/api/live/heartbeat", {method:"POST", native:true, body:{sessionId,nativeToken:"wrong_token_0000"}})).status,403);
    const hb = await h.call("/api/live/heartbeat", {method:"POST", native:true, body:{sessionId}});
    assert.equal(hb.json.command.id, stop.id);
    const status = (await h.call("/api/live/status")).json;
    assert.equal(status.command.status,"pending");
    assert.equal(JSON.stringify(status).includes(started.json.nativeToken),false);
    await h.call("/api/live/stop", {method:"POST", native:true, body:{sessionId}});
    const done=(await h.call("/api/live/status")).json;
    assert.equal(done.live,false); assert.equal(done.command.status,"executed");
    assert.equal((await h.call("/api/live/heartbeat",{method:"POST",native:true,body:{sessionId,state:"live"}})).status,409);
  } finally {h.close();}
});

test("comandos expiram e mute só é confirmado pelo transmissor", async () => {
  const h = harness();
  try {
    await saveKick(h); const {json:{sessionId}}=await startKick(h);
    const command = body => h.call("/api/live/command", {method:"POST",body:{sessionId,...body}});
    await command({id:"mute_command_001",kind:"mute",muted:true});
    h.tick(16000);
    assert.equal((await h.call("/api/live/heartbeat",{method:"POST",native:true,body:{sessionId}})).json.command,null);
    assert.equal((await h.call("/api/live/status")).json.command.status,"expired");
    await command({id:"mute_command_002",kind:"mute",muted:true});
    await h.call("/api/live/heartbeat",{method:"POST",native:true,body:{sessionId,muted:true,ackId:"mute_command_002"}});
    const status=(await h.call("/api/live/status")).json;
    assert.equal(status.muted,true); assert.equal(status.command.status,"executed");
    assert.equal((await command({id:"missing_bool_001",kind:"mute"})).status,400);
  } finally {h.close();}
});

test("Deck da mesma conta pede imagens privadas e só confirma após o Android salvar", async () => {
  const h = harness();
  try {
    const id = "recording-owner-device";
    const rec = '/api/live/recording/';
    const post = (path, body, extra) => h.call(rec + path, {method:"POST", body, ...extra});
    const started = await post("start", {id}, {native:true});
    assert.equal(started.status, 200);
    const native = {native:true};
    const beat = (body, extra = native) => post("heartbeat", {id,nativeToken:started.json.nativeToken,...body}, extra);
    // Minimal JPEG SOF mock exercises dimensions and storage; Chromium uses a real JPEG separately.
    const frame = Buffer.from("ffd8ffc000080800f000f001ffd9", "hex").toString("base64");
    const oversized = Buffer.from("ffd8ffc0000808ffff00f001ffd9", "hex").toString("base64");
    assert.equal((await beat({frame})).json.wantFrame,false);
    assert.equal((await h.call(rec+"status?preview=1",{user:"u2"})).json.state,"unknown");
    assert.equal((await beat({})).json.wantFrame,false);
    const before = await h.call(rec+"status?preview=1");
    assert.equal(before.json.state,"recording");
    assert.equal(before.json.frame,undefined);
    assert.equal(before.json.nativeToken,undefined);
    assert.equal((await beat({})).json.wantFrame,true);
    assert.equal((await beat({frame:oversized})).json.wantFrame,true);
    assert.equal((await h.call(rec+"status?preview=1")).json.frame,undefined);
    assert.equal((await beat({frame})).json.wantFrame,false);
    assert.equal((await h.call(rec+"status?preview=1")).json.frame,frame);
    assert.equal((await h.call(rec+"status")).json.frame,undefined);
    assert.equal((await post("stop",{id},{user:"u2"})).status,409);
    assert.equal((await post("stop",{id},{origin:"https://foreign.example"})).status,403);
    assert.equal((await post("stop",{id})).status,202);
    assert.equal((await beat({})).json.stop,true);
    const pending = await h.call(rec+"status?preview=1");
    assert.equal(pending.json.state,"stopping");
    assert.equal(pending.json.frame,undefined);
    assert.equal((await beat({result:"saved",nativeToken:"incorrect-token"})).status,403);
    assert.equal((await beat({result:"saved"})).status,200);
    assert.equal((await h.call(rec+"status")).json.state,"saved");
    assert.equal(h.events.length,0); // never invokes any live platform
    h.tick(12000);
    assert.equal((await h.call(rec+"status?preview=1")).json.state,"unknown");
  } finally { h.close(); }
});
