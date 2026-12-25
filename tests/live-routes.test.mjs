import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";
const require = createRequire(import.meta.url);
const express = require("express");
const live = require("../server/live-routes.js");

/**
 * Monta o router como o server.js monta: express.json global de 1 MB, depois mount().
 * Supabase (callSyncFunction) e YouTube são falsos e controláveis.
 */
function harness({ youtube = false, youtubeFails = null, syncFails = false, slowSave = 0, secureIngestOnly = false, persistentRows, isolateOwner = false, multiEnabled = false, multiTargets = false, recordingFacecam = false, twitchScopes = [], twitchDenied = false, bindFails = false, waitOnStreams } = {}) {
  const rows = persistentRows || [];
  const logs = [], events = [], upstream = [];
  if (youtube) rows.push({ id: "yt", kind: "youtube", label: "YouTube", secret_ciphertext: "v1.x" });
  const enc = (v) => "v1.enc." + Buffer.from(v).toString("base64url");
  const dec = (v) => Buffer.from(String(v).split(".")[2], "base64url").toString();
  if (twitchScopes.length) rows.push({id:"oauth-tw",kind:"twitch",label:"Twitch",public_value:"1234",secret_ciphertext:enc(JSON.stringify({scope:twitchScopes}))});
  let clock = 1_000_000;
  const app = express();
  app.use(express.json({ limit: "1mb" }));
  app.get("/auth/me", (req, res) => res.json({ owner: "server.js" })); // rota alheia: não pode ser tocada
  const router = live.mount(app, {
    readStudioSession: (req) => req.get("x-test-user") ? { sub: req.get("x-test-user"), sid: req.get("x-test-sid") || (isolateOwner ? req.get("x-test-user") : "s"), email: "a@b.c" } : null,
    encryptConnectionSecret: enc, decryptConnectionSecret: dec,
    callSyncFunction: async (p, sid) => {
      if (syncFails) throw new Error("supabase down token=abc123 rtmps://x/live_1_secret");
      if (p.action === "list-connections") return { connections: rows.filter(r => !isolateOwner || r.owner === sid).map((r) => ({ ...r })) };
      if (p.action === "save-connection") {
        if (slowSave) await new Promise((r) => setTimeout(r, slowSave));
        const i = rows.findIndex((r) => r.id === p.id && (!isolateOwner || r.owner === sid));
        const row = { id: p.id || randomUUID(), kind: p.kind, label: p.label, endpoint: p.endpoint, public_value:p.publicValue, secret_ciphertext:p.secretCiphertext || rows[i]?.secret_ciphertext, owner: sid };
        if (i >= 0) rows[i] = row; else rows.push(row);
        return { id: row.id };
      }
      if (p.action === "delete-connection") { rows.splice(rows.findIndex((r) => r.id === p.id), 1); return { ok: true }; }
      throw new Error("unexpected " + p.action);
    },
    getNativePlatform: async (_user, platform) => {
      if (platform === "twitch") return {accountId:"1234",accountLogin:"fixture",tokens:{scope:twitchScopes}};
      if (youtubeFails) throw new Error(youtubeFails);
      if (!youtube) throw new Error("Conecte a conta YouTube");
      return { tokens: { access_token: "ya29.secret" } };
    },
    nativeFetch: async (platform, _t, path, opts) => {
      upstream.push({platform,path,method:opts?.method||"GET"});
      if (platform === "twitch") {
        if (twitchDenied) throw new Error("provider detail sk_sensitive_fixture");
        if (path === "streams/key?broadcaster_id=1234") return {data:[{stream_key:"live_1234_fixture"}]};
        throw new Error("unexpected Twitch route");
      }
      if (path.startsWith("liveStreams?") && waitOnStreams) await waitOnStreams;
      if (path.startsWith("liveBroadcasts/bind?") && bindFails) throw new Error("bind failed");
      if (path.startsWith("liveStreams?") && !path.includes("POST")) return { items: [{ id: "st1", snippet: { title: "BOB LOST STUDIO (app)" },
        cdn: { ingestionInfo: { rtmpsIngestionAddress: "rtmps://a.rtmps.youtube.com/live2", streamName: "abcd-efgh-ijkl-mnop" } } }] };
      if (path.startsWith("liveBroadcasts?")) return { id: "bc1" };
      return {};
    },
    recordNativeEvent: async (...event) => { events.push(event); },
    log: (level, msg) => logs.push(level + " " + msg),
  }, { now: () => clock, secureIngestOnly, multiEnabled, multiTargets, recordingFacecam });
  const server = app.listen(0);
  const base = "http://127.0.0.1:" + server.address().port;
  const call = (path, { method = "GET", body, raw, user = "u1", native = false, origin, headers = {} } = {}) => fetch(base + path, {
    method, body: raw !== undefined ? raw : body && JSON.stringify(native && ["/api/live/heartbeat", "/api/live/stop"].includes(path) ? { nativeToken: router.sessions.get(body.sessionId)?.nativeToken || "unknown_token", ...body } : body),
    headers: { "content-type": "application/json", ...(user ? { "x-test-user": user } : {}), ...(native ? { "x-bls-native": "1" } : {}),
      ...(origin ? { origin } : {}), ...headers },
  }).then(async (r) => ({ status: r.status, json: await r.json().catch(() => null), headers: r.headers }));
  return { call, rows, logs, events, upstream, router, tick: (ms) => { clock += ms; }, close: () => { router.close(); server.close(); } };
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

test("produção aceita RTMP manual, exige confirmação nativa e preserva RTMPS padrão", async () => {
  const h = harness({ secureIngestOnly: true, youtube: true });
  try {
    const save = (platform, ingestUrl, user = "u1") => h.call("/api/live/destinations", {
      method: "POST", user, body: { platform, ingestUrl, streamKey: "fixture_key_1234" },
    });
    const start = (destination, extra = {}, user = "u1", native = true) => h.call("/api/live/start", {
      method: "POST", user, native, body: { destination, ...extra },
    });
    assert.equal((await save("custom", "rtmp://ingest.example:1935/live/")).status, 200);
    assert.equal((await save("kick", "rtmp://ingest.example:1935/live/", "u2")).status, 200);
    assert.equal((await save("twitch", "rtmp://ingest.example:1935/live")).json.error, "invalid_ingest");
    assert.equal((await save("custom", "rtmp://ingest.example:0/live")).json.error, "invalid_ingest");

    const list = (await h.call("/api/live/destinations")).json.destinations;
    assert.deepEqual(list.find(d => d.id === "custom"), {
      id: "custom", name: "RTMP personalizado", auto: false, ready: true,
      ingestUrl: "rtmp://ingest.example:1935/live", keyMasked: "••••1234",
    });
    assert.doesNotMatch(JSON.stringify(list), /fixture_key/);
    assert.equal((await start("custom", {allowPlainRtmp:true}, "u1", false)).status, 403);
    const old = await start("custom");
    assert.equal(old.json.error, "plain_rtmp_confirmation_required");
    assert.equal(h.router.sessions.size, 0);
    assert.doesNotMatch(JSON.stringify(old.json), /fixture_key/);
    h.tick(15_000);
    const result = await start("custom", {allowPlainRtmp:true});
    assert.equal(result.json.rtmpUrl, "rtmp://ingest.example:1935/live/fixture_key_1234");
    assert.equal((await start("kick", {allowPlainRtmp:true}, "u2")).status, 200);
    assert.match((await start("youtube", {}, "u3")).json.rtmpUrl, /^rtmps:/);
  } finally { h.close(); }
});

test("URL e chave RTMP são reutilizadas depois de reabrir o Studio", async () => {
  const persistentRows = [];
  const open = () => harness({ persistentRows, isolateOwner: true, secureIngestOnly: true });
  const save = (h, ingestUrl, streamKey) => h.call("/api/live/destinations", {
    method: "POST", body: { platform: "custom", ingestUrl, ...(streamKey ? { streamKey } : {}) },
  });
  const first = open();
  try {
    assert.equal((await save(first, "rtmp://first.example:1935/live", "fixture_key_secret_1234")).status, 200);
  } finally { first.close(); }
  const reopened = open();
  try {
    const get = (user) => reopened.call("/api/live/destinations", {user});
    const owner = (await get("u1")).json.destinations.find(d => d.id === "custom");
    assert.equal(owner.ingestUrl, "rtmp://first.example:1935/live");
    assert.equal(owner.keyMasked, "••••1234");
    assert.equal(owner.ready, true);
    assert.doesNotMatch(JSON.stringify(owner), /fixture_key_secret/);
    assert.equal((await get("u2")).json.destinations.find(d => d.id === "custom").ready, false);
    // A URL pode mudar sem reenviar a chave salva.
    assert.equal((await save(reopened, "rtmp://second.example:1935/app")).status, 200);
    assert.equal(persistentRows.length, 1);
    const newLive = await reopened.call("/api/live/start", {
      method: "POST", native: true, body: { destination: "custom", allowPlainRtmp: true },
    });
    assert.equal(newLive.json.rtmpUrl, "rtmp://second.example:1935/app/fixture_key_secret_1234");
  } finally { reopened.close(); }
});

test("perfis RTMP salvos: isolados, persistentes e selecionáveis sem reenviar credenciais", async () => {
  const shared = [];
  const first = harness({persistentRows:shared, isolateOwner:true,secureIngestOnly:true});
  const save = (h, body, user="u1") => h.call("/api/live/rtmp-profiles",{method:"POST",user,body});
  let a,b;
  try {
    a=(await save(first,{name:"Restream",ingestUrl:"rtmp://one.example/live",streamKey:"first_fixture_1234"})).json.id;
    b=(await save(first,{name:"Outro",ingestUrl:"rtmps://two.example/app",streamKey:"second_fixture_5678"})).json.id;
    assert.notEqual(a,b);
    assert.equal(shared.length,2);
  } finally { first.close(); }
  const h=harness({persistentRows:shared,isolateOwner:true,secureIngestOnly:true});
  try {
    const get=(user)=>h.call("/api/live/destinations",{user});
    assert.deepEqual((await get("u1")).json.presets.map(({id,name,keyMasked})=>({id,name,keyMasked})),[
      {id:a,name:"Restream",keyMasked:"••••1234"},{id:b,name:"Outro",keyMasked:"••••5678"},
    ]);
    assert.deepEqual((await get("u2")).json.presets,[]);
    assert.doesNotMatch(JSON.stringify((await get("u1")).json),/first_fixture|second_fixture/);
    assert.equal((await save(h,{id:a,name:"Nope",ingestUrl:"rtmps://x.example/app"},"u2")).status,404);
    assert.equal((await h.call("/api/live/rtmp-profiles/"+a,{method:"DELETE",user:"u2"})).status,404);
    assert.equal((await save(h,{id:b,name:"Renomeado",ingestUrl:"rtmps://new.example/app"})).status,200);
    const start=(presetId,user="u1",allowPlainRtmp=false)=>h.call("/api/live/start",{
      method:"POST",native:true,user,body:{destination:"custom",presetId,allowPlainRtmp},
    });
    assert.equal((await start(a,"u2",true)).status,400);
    assert.equal((await start(a)).json.error,"plain_rtmp_confirmation_required");
    h.tick(15_000);
    const sent=await start(b);
    assert.equal(sent.json.rtmpUrl,"rtmps://new.example/app/second_fixture_5678");
    assert.equal(shared.length,2);
    assert.equal((await h.call("/api/live/rtmp-profiles/"+b,{method:"DELETE"})).status,200);
    assert.deepEqual((await get("u1")).json.presets.map(r=>r.id),[a]);
  } finally { h.close(); }
});

const startDual = (h, options = {}) => h.call("/api/live/start", {
  method: "POST", native: true, body: {destination:"youtube+twitch",privacy:"private"}, ...options,
});
test("Twitch conectada obtém chave só no início e só para o ingest oficial", async () => {
  const h = harness({secureIngestOnly:true,twitchScopes:["channel:read:stream_key"]});
  try {
    const list = await h.call("/api/live/destinations");
    assert.ok(list.json.destinations.find(d => d.id === "twitch").automaticReady);
    assert.equal(h.upstream.length,0);
    assert.doesNotMatch(JSON.stringify(list.json),/live_1234_fixture/);
    const start = await h.call("/api/live/start", {method:"POST",native:true,body:{destination:"twitch"}});
    assert.equal(start.json.rtmpUrl,"rtmps://ingest.global-contribute.live-video.net/app/live_1234_fixture");
    assert.deepEqual(h.upstream,[{platform:"twitch",path:"streams/key?broadcaster_id=1234",method:"GET"}]);
    assert.doesNotMatch(h.logs.join(" "),/live_1234_fixture/);
  } finally { h.close(); }
});
test("multistream fica desligado por padrão e nunca inicia só um destino", async () => {
  const off=harness({youtube:true,secureIngestOnly:true,twitchScopes:["channel:read:stream_key"]});
  const denied=harness({youtube:true,secureIngestOnly:true,multiEnabled:true,twitchScopes:["channel:read:stream_key"],twitchDenied:true});
  try {
    assert.equal((await startDual(off)).json.error,"multistream_unavailable");
    assert.equal(off.upstream.length,0);
    const rejected = await startDual(denied);
    assert.equal(rejected.json.error,"twitch_not_ready");
    assert.equal(denied.upstream.some(r => r.platform === "youtube"),false);
    assert.equal(denied.router.sessions.size,0);
    assert.doesNotMatch(JSON.stringify(rejected.json),/sensitive_fixture/);
  } finally { off.close(); denied.close(); }
});
test("multistream inicia uma sessão, entrega dois RTMPS só ao nativo e encerra o mesmo YouTube", async () => {
  const h=harness({youtube:true,secureIngestOnly:true,multiEnabled:true,twitchScopes:["channel:read:stream_key"]});
  try {
    assert.equal((await startDual(h,{native:false})).status,403);
    const list=(await h.call("/api/live/destinations")).json.destinations;
    assert.equal(list.find(d => d.id === "youtube+twitch").ready,true);
    const started=await startDual(h);
    assert.equal(started.status,200);
    assert.equal(started.json.rtmpUrl,undefined);
    assert.deepEqual(Object.keys(started.json.ingests).sort(),["twitch","youtube"]);
    assert.ok(Object.values(started.json.ingests).every(url => url.startsWith("rtmps://")));
    assert.equal(h.router.sessions.size,1);
    assert.doesNotMatch(JSON.stringify((await h.call("/api/live/status")).json),/rtmps:|fixture|nativeToken/);
    assert.equal((await h.call("/api/live/stop",{method:"POST",native:true,body:{sessionId:started.json.sessionId}})).status,200);
    assert.equal(h.upstream.filter(x=>x.path.startsWith("liveBroadcasts/transition?")).length,1);
  } finally { h.close(); }
});
test("falha de bind limpa só o novo evento YouTube e não abre sessão", async () => {
  const h=harness({youtube:true, bindFails:true});
  try {
    const result=await h.call("/api/live/start",{method:"POST",native:true,body:{destination:"youtube"}});
    assert.equal(result.json.error,"youtube_failed");
    assert.deepEqual(h.upstream.filter(x => x.method==="DELETE").map(x=>x.path),["liveBroadcasts?id=bc1"]);
    assert.equal(h.router.sessions.size,0);
  } finally { h.close(); }
});
test("start paralelo continua bloqueado após expirar o cooldown de preparação", async () => {
  let release;
  const waitOnStreams = new Promise(resolve=>{release=resolve;});
  const h=harness({youtube:true,waitOnStreams});
  const start = () => h.call("/api/live/start",{method:"POST",native:true,body:{destination:"youtube"}});
  try {
    const first=start();
    while (!h.upstream.length) await new Promise(r=>setTimeout(r,1));
    h.tick(12_000);
    assert.equal((await start()).json.error,"live_preparing");
    release();
    assert.equal((await first).status,200);
    assert.equal(h.upstream.filter(x => x.path.startsWith("liveBroadcasts?") && x.method==="POST").length,1);
  } finally { release(); h.close(); }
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


test("nível da saída nativa aparece só na conta proprietária e expira", async () => {
  const h = harness();
  try {
    await saveKick(h);
    const {json: started} = await startKick(h);
    const beat=(audioPeak)=>h.call("/api/live/heartbeat",{method:"POST",native:true,body:{sessionId:started.sessionId,state:"live",audioPeak}});
    assert.equal((await beat(48)).status,200);
    assert.equal((await h.call("/api/live/status")).json.audioPeak,48);
    assert.equal((await h.call("/api/live/status",{user:"other"})).json.audioPeak,undefined);
    assert.equal((await beat(101)).status,400);
    h.tick(6600);
    assert.equal((await h.call("/api/live/status")).json.audioPeak,undefined);
  } finally { h.close(); }
});

const fcStart="/api/live/recording/start";
const fcBeat="/api/live/recording/heartbeat";
const fcSource="/api/live/recording/facecam/publisher";
const fcReceiver="/api/live/recording/facecam/receiver";
const desc=type=>({type,sdp:"v=0\r\no=- 10 10 IN IP4 0.0.0.0\r\ns=-\r\nt=0 0\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\na="+(type==="offer"?"sendonly":"recvonly")+"\r\n"});
const g42={native:true,headers:{"x-test-sid":"g42_session"}};
const a01={headers:{"x-test-sid":"a01_session"}};
test("facecam is off unless opted in and never turns on Deck screenshots as a side effect",async()=>{
  const disabled=harness(), h=harness({recordingFacecam:true});
  try{
    const id="record_111",body={id,deck:false,facecamSource:"a01"};
    assert.equal((await disabled.call(fcStart,{...g42,method:"POST",body})).status,404);
    const started=await h.call(fcStart,{...g42,method:"POST",body});
    assert.equal(started.status,200);
    assert.equal((await h.call("/api/live/recording/status?preview=1",a01)).json.state,"unknown");
    assert.equal((await h.call("/api/live/recording/stop",{...a01,method:"POST",body:{id}})).status,409);
    const beat=(await h.call(fcBeat,{...g42,method:"POST",body:{id,nativeToken:started.json.nativeToken}})).json;
    assert.equal(beat.wantFrame,false);
    assert.equal(beat.stop,false);
    assert.equal(typeof beat.facecam.epoch,"string");
    assert.equal((await h.call(fcSource,{...a01,user:"not-owner"})).json.enabled,false);
    assert.equal((await h.call(fcSource,{...a01,origin:"https://foreign.invalid"})).status,403);
  }finally{disabled.close();h.close();}
});

test("one explicit A01 publisher, selected G42-only receiver, no extra tracks or stray answer",async()=>{
  const h=harness({recordingFacecam:true});
  try{
    const id="record_222";
    const token=(await h.call(fcStart,{...g42,method:"POST",body:{id,facecamSource:"a01"}})).json.nativeToken;
    const {epoch}=(await h.call(fcSource,a01)).json;
    const publisherId="a01_facing_123";
    const body={id,epoch,publisherId,kind:"offer",payload:desc("offer")};
    const audio={...desc("offer"),sdp:desc("offer").sdp+"m=audio 9 UDP/TLS/RTP/SAVPF 96\r\n"};
    assert.equal((await h.call(fcSource,{...a01,method:"POST",body:{...body,payload:audio}})).status,400);
    assert.equal((await h.call(fcSource,{...a01,user:"other",method:"POST",body})).status,409);
    assert.equal((await h.call(fcSource,{...a01,method:"POST",body})).status,200);
    assert.equal((await h.call(fcSource,{method:"POST",body:{...body,publisherId:"stale_source"}})).status,409);
    const beat=(await h.call(fcBeat,{...g42,method:"POST",body:{id,nativeToken:token}})).json;
    assert.deepEqual(beat.facecam.offer,body.payload);
    assert.equal(beat.facecam.publisherId,publisherId);
    const response={id,epoch,publisherId,nativeToken:token,answer:desc("answer")};
    assert.equal((await h.call(fcReceiver,{...a01,native:true,method:"POST",body:response})).status,403);
    assert.equal((await h.call(fcReceiver,{...g42,method:"POST",body:{...response,nativeToken:"wrong_token"}})).status,403);
    assert.equal((await h.call(fcReceiver,{...g42,method:"POST",body:response})).status,200);
    assert.deepEqual((await h.call(fcSource+"?publisherId="+publisherId,a01)).json.answer,response.answer);
    assert.equal((await h.call(fcSource+"?publisherId="+publisherId,{headers:{"x-test-sid":"another_same_account"}})).json.answer,undefined);
    assert.equal((await h.call(fcSource,{...a01,method:"POST",body:{id,epoch,publisherId,kind:"stop"}})).status,200);
    assert.equal((await h.call(fcSource,{...a01,method:"POST",body})).status,409);
    assert.equal((await h.call(fcBeat,{...g42,method:"POST",body:{id,nativeToken:token}})).json.facecam.offer,undefined);
    assert.equal(h.logs.length,0);
  }finally{h.close();}
});

test("facecam leases expire even when the G42 recording stays active",async()=>{
  const h=harness({recordingFacecam:true});
  try{
    const id="record_333",publisherId="a01_facing_123";
    const token=(await h.call(fcStart,{...g42,method:"POST",body:{id,facecamSource:"a01"}})).json.nativeToken;
    const {epoch}=(await h.call(fcSource,a01)).json;
    assert.equal((await h.call(fcSource,{...a01,method:"POST",body:{id,epoch,publisherId,kind:"offer",payload:desc("offer")}})).status,200);
    const beat=()=>h.call(fcBeat,{...g42,method:"POST",body:{id,nativeToken:token}});
    h.tick(8000);assert.ok((await beat()).json.facecam.offer);
    h.tick(4500);const after=(await beat()).json.facecam;
    assert.notEqual(after.epoch,epoch);
    assert.equal(after.offer,undefined);
    assert.equal((await h.call(fcBeat,{...g42,method:"POST",body:{id,nativeToken:token,result:"saved"}})).status,200);
    assert.equal((await h.call(fcSource,a01)).json.enabled,false);
  }finally{h.close();}
});

test("Deck cuts only the supported Twitch music bus with authenticated acknowledgement", async () => {
  const h = harness({ twitchScopes:["channel:read:stream_key"] });
  try {
    const post = (route, body, extra={}) => h.call("/api/live/"+route,{method:"POST",body,...extra});
    const start = await post("start",{destination:"twitch"},{native:true});
    assert.equal(start.status,200);
    const sessionId = start.json.sessionId;
    const cmd = {sessionId, id:"cut_music_command_1",kind:"music-cut"};
    const beat = (data={},extra={}) => post("heartbeat",{sessionId,state:"live",...data},{native:true,...extra});
    const status = async () => (await h.call("/api/live/status")).json;
    await beat();
    assert.equal((await post("command",cmd)).json.error,"independent_music_bus_unavailable");
    assert.equal((await beat({musicState:"active",callP2Active:true},{headers:{"x-test-sid":"other-session"}})).status,403);
    await beat({musicState:"active",callP2Active:true,muted:false});
    assert.equal((await status()).musicState,"active");
    assert.equal((await post("command",{...cmd,muted:true})).status,400);
    assert.equal((await post("command",cmd,{user:"u2"})).status,404);
    assert.equal((await post("command",cmd)).status,202);
    assert.equal((await beat({musicState:"active",callP2Active:true,ackId:cmd.id})).json.command.kind,"music-cut");
    await beat({musicState:"cut",callP2Active:true,ackId:cmd.id});
    const done = await status();
    assert.equal(done.musicState,"cut");
    assert.equal(done.callP2Active,true);
    assert.equal(done.muted,false);
    assert.equal(done.command.status,"executed");
    h.tick(6500);
    assert.equal((await status()).musicState,undefined);
    assert.equal((await post("command",{...cmd,id:"cut_music_command_2"})).json.error,"independent_music_bus_unavailable");
  } finally { h.close(); }
});

test("multistream nativo combina Twitch, YouTube e vários RTMPs do dono sem depender do seletor antigo", async () => {
  const h = harness({youtube: true, twitchScopes:["channel:read:stream_key"], multiTargets: true});
  try {
    const add = (name, ingestUrl, streamKey) => h.call("/api/live/rtmp-profiles", {
      method:"POST", body:{name, ingestUrl, streamKey}
    });
    const a = await add("Relay conjunto", "rtmps://relay.example/live", "my-key-relay");
    const b = await add("Destino alternativo", "rtmp://second.example/live", "my-key-second");
    assert.equal(a.status, 200);
    assert.equal(b.status, 200);
    const targets = ["youtube","twitch","rtmp:"+a.json.id,"rtmp:"+b.json.id];
    const start = (body = {}, other = {}) => h.call("/api/live/start", {
      method:"POST", native:true, body:{destination:"multi",targets,...body},...other
    });
    assert.equal((await h.call("/api/live/destinations")).json.multiTargets,20);
    assert.equal((await start({}, {native:false})).status,403);
    assert.equal((await start({targets:["twitch","twitch"]})).status,400);
    assert.equal((await start({targets:["youtube","rtmps://example.com/live/secret"]})).status,400);
    assert.equal((await start()).json.error,"plain_rtmp_confirmation_required");
    assert.equal(h.upstream.length,0);
    h.tick(10_001);
    const liveResult = await start({allowPlainRtmp:true});
    assert.equal(liveResult.status,200);
    assert.deepEqual(Object.keys(liveResult.json.ingests).sort(), targets.slice().sort());
    assert.match(liveResult.json.ingests.twitch,/^rtmps:/);
    assert.match(liveResult.json.ingests.youtube,/^rtmps:/);
    assert.equal(liveResult.json.ingests[targets[2]],"rtmps://relay.example/live/my-key-relay");
    assert.equal(liveResult.json.ingests[targets[3]],"rtmp://second.example/live/my-key-second");
    const status = await h.call("/api/live/status");
    assert.deepEqual(status.json.targets, targets);
    assert.doesNotMatch(JSON.stringify([status.json, h.logs]),/my-key|live_1234_fixture|abcd-efgh/);
    assert.equal((await h.call("/api/live/stop",{method:"POST",native:true,body:{sessionId:liveResult.json.sessionId}})).status,200);
    assert.equal(h.upstream.filter(c=>c.path.startsWith("liveBroadcasts/transition")).length,1);
  } finally { h.close(); }
});

test("multistream não prepara YouTube com perfil alheio ou dois destinos iguais", async () => {
  const h = harness({youtube: true, multiTargets: true, isolateOwner:true});
  try {
    const save = (name) => h.call("/api/live/rtmp-profiles",{
      method:"POST",body:{name,ingestUrl:"rtmps://same.example/app",streamKey:"shared-secret"}
    });
    const a = "rtmp:"+(await save("A")).json.id;
    const b = "rtmp:"+(await save("B")).json.id;
    const start = (targets,user) => h.call("/api/live/start",{
      method:"POST",native:true,user,body:{destination:"multi",targets}
    });
    assert.equal((await start(["youtube",a],"other")).json.error,"key_missing");
    assert.equal((await start(["youtube",a,b],"u1")).json.error,"duplicate_output");
    assert.equal(h.upstream.length,0);
  } finally { h.close(); }
});

test("gravação paralela no Deck requer APK compatível e não encerra a live", async () => {
  const h=harness();
  try {
    await saveKick(h);
    const {json:{sessionId}}=await startKick(h);
    const post=(path,body,extra={})=>h.call("/api/live/"+path,{method:"POST",body:{sessionId,...body},...extra});
    const beat=(body,extra={})=>post("heartbeat",{state:"live",...body},{native:true,...extra});
    const status=async()=>(await h.call("/api/live/status")).json;
    const start={kind:"record-start",id:"parallel_record_001"};
    const stop={kind:"record-stop",id:"parallel_record_002"};
    await beat({});
    assert.equal((await post("command",start)).status,409);
    assert.equal((await beat({liveRecordingState:"idle"},{headers:{"x-test-sid":"wrong-sid"}})).status,403);
    await beat({liveRecordingState:"idle"});
    assert.equal((await post("command",start,{user:"u2"})).status,404);
    assert.equal((await post("command",start)).status,202);
    assert.equal((await post("command",start)).json.command.id,start.id);
    assert.equal((await beat({liveRecordingState:"idle"})).json.command.kind,"record-start");
    await beat({liveRecordingState:"recording",ackId:start.id});
    assert.equal((await status()).liveRecordingState,"recording");
    assert.equal((await post("command",stop)).status,202);
    assert.equal((await beat({liveRecordingState:"recording"})).json.command.kind,"record-stop");
    await beat({liveRecordingState:"saving",ackId:stop.id});
    let expected=await status();
    assert.equal(expected.live,true);
    assert.equal(expected.command.status,"executed");
    assert.equal(expected.liveRecordingState,"saving");
    await beat({liveRecordingState:"saved"});
    expected=await status();
    assert.equal(expected.live,true);
    assert.equal(expected.liveRecordingState,"saved");
    const again={...start,id:"parallel_record_003"};
    assert.equal((await post("command",again)).status,202);
    await beat({liveRecordingState:"saved",recordRejected:again.id});
    assert.equal((await status()).command.status,"rejected");
    assert.equal((await status()).live,true);
    h.tick(6500);
    assert.equal((await status()).liveRecordingState,undefined);
    assert.equal((await post("command",{...again,id:"parallel_record_004"})).status,409);
  } finally { h.close(); }
});

test("Home live encoder preview is opt-in, account-isolated, short-lived and never returned by ordinary status",async()=>{
 const h=harness();
 try{
  assert.equal((await saveKick(h)).status,200);
  const started=await startKick(h);assert.equal(started.status,200);assert.equal(started.json.remotePreview,true);
  const {sessionId,nativeToken}=started.json;
  const beat=extra=>h.call("/api/live/heartbeat",{method:"POST",native:true,body:{sessionId,nativeToken,state:"live",previewAvailable:true,...extra}});
  const jpeg=Buffer.from([0xff,0xd8,0xff,0xc0,0,8,8,0,120,0,160,0,0xff,0xd9]).toString("base64");
  assert.equal((await beat({previewFrame:jpeg})).json.wantPreviewFrame,false);
  assert.equal((await h.call("/api/live/status")).json.frame,undefined);
  assert.equal((await h.call("/api/live/status?preview=1",{user:"other"})).json.frame,undefined);
  assert.equal((await h.call("/api/live/status?preview=1",{origin:"https://foreign.invalid"})).status,403);
  assert.equal((await h.call("/api/live/status?preview=1")).json.previewAvailable,true);
  assert.equal((await beat({})).json.wantPreviewFrame,true);
  assert.equal((await beat({previewFrame:jpeg})).status,200);
  assert.equal((await h.call("/api/live/status?preview=1")).json.frame,jpeg);
  assert.equal((await h.call("/api/live/status")).json.frame,undefined);
  assert.equal((await h.call("/api/live/status?preview=1",{user:"other"})).json.frame,undefined);
  assert.equal((await h.call("/api/live/heartbeat",{method:"POST",native:true,user:"other",body:{sessionId,nativeToken,previewFrame:jpeg}})).status,404);
  h.tick(7500);assert.equal((await beat({})).json.wantPreviewFrame,false);
  assert.equal((await h.call("/api/live/status?preview=1")).json.frame,undefined);
  await beat({previewFrame:jpeg});
  assert.equal((await h.call("/api/live/stop",{method:"POST",native:true,body:{sessionId,nativeToken}})).status,200);
  assert.equal((await h.call("/api/live/status?preview=1")).json.frame,undefined);
  assert.ok(!JSON.stringify(h.logs).includes(jpeg));
 }finally{h.close();}
});
