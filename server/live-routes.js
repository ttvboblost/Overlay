"use strict";
/**
 * Rotas da live nativa (Android) do BOB LOST STUDIO — montadas só em /api/live.
 *
 *  GET    /api/live/destinations           destinos e se cada um está pronto (nunca devolve chave)
 *  POST   /api/live/destinations           salva URL + chave (Twitch, Kick ou RTMP personalizado)
 *  DELETE /api/live/destinations/:platform apaga a chave salva
 *  POST   /api/live/start                  só o app nativo: devolve a URL RTMP(S) completa
 *  POST   /api/live/heartbeat              estado da live a cada 15 s (só o app nativo)
 *  POST   /api/live/stop                   encerra (no YouTube, finaliza a transmissão)
 *  GET    /api/live/status                 a aba do Studio sabe se há live rodando
 *
 * Contrato com o server.js (o módulo NÃO é dono de nada fora de /api/live):
 *  - Autenticação: usa readStudioSession(req) do server.js. Não cria cookie, sessão nem rota /auth.
 *  - Handoff nativo: não mexe. O app nativo já chega com o cookie da WebView.
 *  - Chaves: em studio_connections via callSyncFunction (kind "other", label "BOB LIVE KEY <plataforma>"),
 *    criptografadas por encryptConnectionSecret/decryptConnectionSecret do server.js. Nenhuma tabela nova.
 *  - YouTube: getNativePlatform/nativeFetch existentes (OAuth que o app já tem).
 *
 * Respostas de erro, sempre: HTTP 4xx/5xx + { ok:false, error:"<codigo>", message:"<texto>" }.
 *  400 invalid_payload · invalid_platform · invalid_ingest · invalid_key · invalid_destination · invalid_session
 *  401 authentication_required   403 native_only   404 session_not_found
 *  409 live_already_active · save_in_progress   413 payload_too_large   429 too_fast
 *  502 upstream_failed (Supabase/YouTube)       400 youtube_failed · key_missing
 *
 * Segredos: chave e URL RTMP nunca vão para log, nem para resposta fora do /start nativo.
 * Logs passam por redact().
 */
const crypto = require("crypto");
const express = require("express");
const facecamSignal = require("./recording-facecam");

const PLATFORMS = ["twitch", "kick", "custom"];
const DUAL = "youtube+twitch";
const MULTI = "multi";
const DESTINATIONS = ["youtube", ...PLATFORMS, DUAL, MULTI];
const PRIVACY = ["public", "unlisted", "private"];
const LIVE_STATES = ["starting", "live", "reconnecting", "adjusting"];
const SOURCES = ["camera", "screen"];
const KEY_LABEL = (platform) => "BOB LIVE KEY " + platform;
const YT_STREAM_TITLE = "BOB LOST STUDIO (app)";
const TWITCH_STREAM_KEY_SCOPE = "channel:read:stream_key";
const TWITCH_AUTO_INGEST = "rtmps://ingest.global-contribute.live-video.net/app";
const hasTwitchStreamScope = (tokens) => (Array.isArray(tokens?.scope)
  ? tokens.scope : String(tokens?.scope || "").split(/\s+/)).includes(TWITCH_STREAM_KEY_SCOPE);
const allowsPlainIngest = (platform) => platform === "custom" || platform === "kick";
const DEFAULT_INGEST = { twitch: "rtmps://live.twitch.tv:443/app" };

const LIMITS = Object.freeze({
  bodyBytes: 16 * 1024,
  sessionTtlMs: 2 * 60 * 1000,   // sem heartbeat por 2 min = sessão abandonada
  activeWindowMs: 45 * 1000,     // heartbeat recente = live de verdade (conflito no /start)
  startIntervalMs: 10 * 1000,
  maxSessions: 1000,
  title: 100, reason: 200, ingest: 512,
});

const PROFILE_LABEL = "BOB LIVE RTMP PROFILE";
const PROFILE_ID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const PROFILE_LIMIT = 16;
const MAX_OUTPUTS = PROFILE_LIMIT + 4;
const validTarget = (id) => typeof id === "string" &&
  (id === "youtube" || PLATFORMS.includes(id) || (id.startsWith("rtmp:") && PROFILE_ID.test(id.slice(5))));
const SESSION_ID = /^[A-Za-z0-9_-]{8,64}$/;

// ---------------------------------------------------------------- utilidades puras (exportadas para teste)

function validIngest(value) {
  const raw = String(value || "").trim();
  if (!raw || raw.length > LIMITS.ingest) return null;
  let url;
  try { url = new URL(raw); } catch { return null; }
  if (!["rtmp:", "rtmps:"].includes(url.protocol) || !url.hostname || url.username || url.password || url.search || url.hash || url.port === "0") return null;
  return url.toString().replace(/\/+$/, "");
}
function validKey(value) {
  const key = String(value || "").trim();
  return /^[\x21-\x7e]{8,300}$/.test(key) ? key : null;
}
function mask(key) { return key ? "••••" + key.slice(-4) : ""; }
function isProviderStreamKey(key) { return typeof key === "string" && /^[A-Za-z0-9_-]{8,300}$/.test(key); }

/** Tira de qualquer texto: URLs rtmp(s) inteiras, chaves de stream conhecidas e tokens Bearer. */
function redact(text) {
  return String(text ?? "")
    .replace(/rtmps?:\/\/\S+/gi, "rtmp://<oculto>")
    .replace(/\b(live_[0-9]+_[A-Za-z0-9]+|sk_[A-Za-z0-9_]+|[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4}(-[a-z0-9]{4})?)\b/gi, "<chave>")
    .replace(/(bearer\s+|[a-z_]*(?:token|secret|key|password)["']?\s*[=:]\s*["']?)[^\s&"',]+/gi, "$1<oculto>")
    .slice(0, 500);
}

/**
 * Validador mínimo: só campos conhecidos, tipos certos, tamanhos limitados.
 * spec: { campo: { type:"string"|"number"|"boolean", required?, max?, enum?, min?, maxNum?, int? } }
 * Retorna { ok:true, value } ou { ok:false, field, reason }.
 */
function validate(body, spec) {
  if (body === undefined || body === null) body = {};
  if (typeof body !== "object" || Array.isArray(body)) return { ok: false, field: "body", reason: "precisa ser um objeto JSON" };
  for (const k of Object.keys(body)) if (!Object.prototype.hasOwnProperty.call(spec, k)) return { ok: false, field: k, reason: "campo desconhecido" };
  const value = {};
  for (const [k, rule] of Object.entries(spec)) {
    let v = body[k];
    if (v === undefined || v === null || v === "") {
      if (rule.required) return { ok: false, field: k, reason: "obrigatório" };
      if (rule.default !== undefined) value[k] = rule.default;
      continue;
    }
    if (rule.type === "number") {
      if (typeof v !== "number" || !Number.isFinite(v)) return { ok: false, field: k, reason: "precisa ser número" };
      if (rule.int && !Number.isInteger(v)) return { ok: false, field: k, reason: "precisa ser inteiro" };
      if ((rule.min !== undefined && v < rule.min) || (rule.maxNum !== undefined && v > rule.maxNum)) return { ok: false, field: k, reason: "fora do intervalo" };
    } else if (rule.type === "targets") {
      if (!Array.isArray(v) || v.length < 2 || v.length > MAX_OUTPUTS ||
          !v.every(validTarget) || new Set(v).size !== v.length)
        return { ok: false, field: k, reason: "selecione destinos diferentes e válidos" };
    } else if (rule.type === "boolean") {
      if (typeof v !== "boolean") return { ok: false, field: k, reason: "precisa ser true/false" };
    } else {
      if (typeof v !== "string") return { ok: false, field: k, reason: "precisa ser texto" };
      v = v.trim();
      if (rule.max && v.length > rule.max) return { ok: false, field: k, reason: "grande demais" };
      if (rule.pattern && !rule.pattern.test(v)) return { ok: false, field: k, reason: "formato inválido" };
      if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(v)) return { ok: false, field: k, reason: "caracteres de controle" };
    }
    if (rule.enum && !rule.enum.includes(v)) return { ok: false, field: k, reason: "valor não aceito" };
    value[k] = v;
  }
  return { ok: true, value };
}

const SCHEMAS = {
  saveDestination: {
    platform: { type: "string", required: true, enum: PLATFORMS },
    ingestUrl: { type: "string", max: LIMITS.ingest },
    streamKey: { type: "string", max: 300 },
  },
  start: {
    destination: { type: "string", required: true, enum: DESTINATIONS },
    title: { type: "string", max: LIMITS.title, default: "" },
    privacy: { type: "string", enum: PRIVACY, default: "public" },
    allowPlainRtmp: { type: "boolean" },
    presetId: { type:"string", pattern: PROFILE_ID },
    targets: { type: "targets" },
  },
  heartbeat: {
    sessionId: { type: "string", required: true, pattern: SESSION_ID },
    state: { type: "string", enum: LIVE_STATES },
    bitrate: { type: "number", min: 0, maxNum: 100_000_000 },
    thermal: { type: "number", int: true, min: 0, maxNum: 6 },
    source: { type: "string", enum: SOURCES },
    muted: { type: "boolean" },
    audioPeak: { type: "number", int:true, min:0, maxNum:100 },
    musicState: { type: "string", enum: ["active", "cut"] },
    liveRecordingState: { type: "string", enum: ["idle", "starting", "recording", "saving", "saved", "failed"] },
    recordRejected: { type: "string", pattern: SESSION_ID },
    callP2Active: { type: "boolean" },
    callViaV8: { type: "boolean" },
    nativeToken: { type: "string", required: true, pattern: SESSION_ID },
    ackId: { type: "string", pattern: SESSION_ID },
    previewAvailable: { type: "boolean" },
    previewFrame: { type: "string", max: 12_000, pattern: /^\/9j\/[A-Za-z0-9+/]+={0,2}$/ },
  },
  stop: {
    sessionId: { type: "string", required: true, pattern: SESSION_ID },
    reason: { type: "string", max: LIMITS.reason, default: "user" },
    nativeToken: { type: "string", required: true, pattern: SESSION_ID },
  },
};

const REQUIRED_DEPS = ["readStudioSession", "callSyncFunction", "encryptConnectionSecret", "decryptConnectionSecret",
  "getNativePlatform", "nativeFetch", "recordNativeEvent"];

// ---------------------------------------------------------------- router

/**
 * Cria o router. Não registra nada no app: quem monta decide o caminho (ver mount()).
 * deps: funções do server.js listadas em REQUIRED_DEPS; opcional deps.log(level, msg).
 * Retorna o router com .close() (para o timer de limpeza) e .sessions (para testes).
 */
function createLiveRouter(deps, options = {}) {
  for (const name of REQUIRED_DEPS) {
    if (typeof deps?.[name] !== "function") throw new TypeError("live-routes: dependência ausente: " + name);
  }
  const { readStudioSession, callSyncFunction, encryptConnectionSecret, decryptConnectionSecret,
          getNativePlatform, nativeFetch, recordNativeEvent } = deps;
  const log = (level, msg) => { try { (deps.log || ((l, m) => console[l === "error" ? "error" : "log"](m)))(level, "[live] " + redact(msg)); } catch {} };
  const now = options.now || Date.now;
  const normalizeIngest = (value) => {
    const url = validIngest(value);
    return (!options.secureIngestOnly || url?.startsWith("rtmps://")) ? url : null;
  };
  const manualIngest = (platform, value) => allowsPlainIngest(platform) ? validIngest(value) : normalizeIngest(value);
  const ingestError = (platform) => allowsPlainIngest(platform) || !options.secureIngestOnly
    ? "Use uma URL rtmp:// ou rtmps:// válida." : "Use uma URL rtmps:// válida.";

  const sessions = new Map(); // sessionId -> { sub, sid, email, destination, broadcastId, state, startedAt, lastSeen }
  // One opted-in recording per owner; media stays in memory and never goes to logs/database.
  const recordings = new Map();
  const RECORD_WINDOW = 12_000, FRAME_INTERVAL = 4_000;
  const FRAME_MAX = 12_000; // base64 JPEG, fits the existing 16 KiB route cap
  const lastStart = new Map(); // user.sub -> timestamp
  const preparing = new Set(); // Upstream broadcast creation can outlast the start cooldown.
  const saving = new Set();    // user.sub:platform com gravação em andamento

  const router = express.Router();

  const fail = (res, status, error, message) => res.status(status).json({ ok: false, error, message: message || error });

  // Corpo: limite próprio (o server.js aceita até 1 MB; aqui nada passa de 16 KB).
  router.use((req, res, next) => {
    res.set("Cache-Control", "no-store");
    const len = Number(req.get("content-length") || 0);
    if (len > LIMITS.bodyBytes) return fail(res, 413, "payload_too_large", "Pedido grande demais.");
    next();
  });
  router.use(express.json({ limit: LIMITS.bodyBytes })); // não refaz o parse se o server.js já fez

  const authorizedUser=Symbol("liveAuthorizedUser");
  if(options.access)router.use(async(req,res,next)=>{
    let grant;
    try{grant=await options.access(req);}catch{grant={status:503};}
    if(!grant?.user){
      const status=grant?.status||503;
      return fail(res,status,({401:"authentication_required",403:"foreign_origin",404:"not_found",503:"session_check_unavailable"})[status],
        status===401?"Entre na sua conta.":"Live indisponível.");
    }
    req[authorizedUser]=grant.user;
    next();
  });

  function auth(req, res) {
    if(options.access)return req[authorizedUser];
    let user = null;
    try { user = readStudioSession(req); } catch { user = null; }
    if (!user || !user.sub) { fail(res, 401, "authentication_required", "Entre na sua conta."); return null; }
    return user;
  }

  /** start/heartbeat/stop só pelo app: cabeçalho X-BLS-Native e sem Origin estranha. */
  function nativeOnly(req, res) {
    const origin = req.get("origin");
    let foreign = false;
    if (origin) { try { foreign = new URL(origin).host !== req.get("host"); } catch { foreign = true; } }
    if (req.get("x-bls-native") !== "1" || foreign) {
      fail(res, 403, "native_only", "A live é iniciada pelo app Android.");
      return false;
    }
    return true;
  }

  function parse(req, res, schema) {
    const r = validate(req.body, schema);
    if (!r.ok) { fail(res, 400, "invalid_payload", `Campo "${r.field}": ${r.reason}.`); return null; }
    return r.value;
  }

  /** Erros de rota assíncrona viram 502 sem vazar detalhes. */
  const wrap = (name, fn) => async (req, res) => {
    try { await fn(req, res); }
    catch (error) {
      log("error", name + " falhou: " + (error?.message || error));
      if (!res.headersSent) fail(res, 502, "upstream_failed", "Serviço indisponível. Tente de novo.");
    }
  };

  async function rows(user) {
    const data = await callSyncFunction({ action: "list-connections" }, user.sid);
    return Array.isArray(data?.connections) ? data.connections : [];
  }
  function keyRow(all, platform) {
    return all.find((r) => r.kind === "other" && r.label === KEY_LABEL(platform));
  }
  function profileRows(all) { return all.filter(row => row.kind === "other" && row.label === PROFILE_LABEL && PROFILE_ID.test(row.id)); }
  function nativeRow(all, platform) {
    const label = options.nativePlatformLabel?.(platform) || (platform === "twitch" ? "Twitch" : "YouTube");
    return all.find((row) => row.kind === platform && row.label === label && row.secret_ciphertext);
  }
  function twitchAutomaticAvailable(all) {
    const row = nativeRow(all, "twitch");
    if (!row) return false;
    try { return hasTwitchStreamScope(JSON.parse(decryptConnectionSecret(row.secret_ciphertext))); }
    catch { return false; }
  }
  async function twitchIngest(user, { automaticOnly = false, providerOnly = false, all: existingRows } = {}) {
    const all = existingRows || await rows(user);
    if (twitchAutomaticAvailable(all)) {
      try {
        const account = await getNativePlatform(user, "twitch");
        if (!hasTwitchStreamScope(account.tokens) || !/^\d+$/.test(account.accountId)) throw new Error("invalid_grant");
        const result = await nativeFetch("twitch", account.tokens, "streams/key?" + new URLSearchParams({ broadcaster_id: account.accountId }));
        const key = validKey(result?.data?.[0]?.stream_key);
        if (!isProviderStreamKey(key)) throw new Error("invalid_key");
        const login = String(account.accountLogin || "");
        const watchUrl = /^[a-z0-9_]{1,25}$/i.test(login) ? "https://www.twitch.tv/" + login : null;
        return { rtmpUrl: TWITCH_AUTO_INGEST + "/" + key, watchUrl };
      } catch {
        // Do not pass through provider error text, OAuth tokens or secret-bearing URLs.
        throw new Error("A Twitch não autorizou a transmissão. Confira a autorização da mesma conta em Conexões.");
      }
    }
    if (!automaticOnly) {
      const row = keyRow(all, "twitch"), key = readKey(row), base = row && manualIngest("twitch", row.endpoint);
      if (providerOnly && isProviderStreamKey(key)) return { rtmpUrl: TWITCH_AUTO_INGEST + "/" + key, watchUrl: null };
      if (!providerOnly && key && base) return { rtmpUrl: base + "/" + key, watchUrl: null };
    }
    throw new Error("Autorize a transmissão da Twitch ou salve uma chave manual.");
  }
  function readKey(row) {
    if (!row?.secret_ciphertext) return null;
    try { return decryptConnectionSecret(row.secret_ciphertext); } catch { return null; }
  }

  function dropSession(id, s) {
    // Lost telemetry is not proof that the encoder stopped. Never finalize upstream here.
    sessions.delete(id);
  }

  const sweeper = setInterval(() => {
    const t = now();
    for (const [id, s] of sessions) {
      if (t - s.lastSeen > 24 * 60 * 60 * 1000) dropSession(id, s);
      else if(t >= (s.previewUntil || 0) || t - (s.previewAt || 0) >= 7_000) s.previewFrame=null;
    }
    for (const [sub, r] of recordings) if (t - r.lastSeen >= RECORD_WINDOW) recordings.delete(sub);
    for (const [sub, at] of lastStart) if (t - at > LIMITS.startIntervalMs) lastStart.delete(sub);
  }, 30_000);
  sweeper.unref?.();

  // ---------------------------------------------------------------- destinos

  router.get("/destinations", wrap("destinations", async (req, res) => {
    const user = auth(req, res); if (!user) return;
    const all = await rows(user);
    const youtube = Boolean(nativeRow(all, "youtube"));
    const list = [{ id: "youtube", name: "YouTube", auto: true, ready: youtube,
      hint: youtube ? "Automático pela conta conectada." : "Conecte o YouTube na aba Conexões." }];
    for (const platform of PLATFORMS) {
      const row = keyRow(all, platform), key = readKey(row);
      const automaticReady = platform === "twitch" && twitchAutomaticAvailable(all);
      list.push({ id: platform, name: platform === "custom" ? "RTMP personalizado" : platform[0].toUpperCase() + platform.slice(1),
        auto: false, ...(platform === "twitch" && automaticReady ? { automaticReady: true } : {}),
        ready: automaticReady || Boolean(key && manualIngest(platform, row.endpoint)), ingestUrl: row?.endpoint || DEFAULT_INGEST[platform] || "",
        keyMasked: mask(key) });
    }
    if (options.multiEnabled === true) {
      const twitch = list.find(d => d.id === "twitch");
      list.push({ id: DUAL, name: "YouTube + Twitch", auto: true, ready: youtube && twitch.ready,
        hint: youtube && twitch.ready ? "O Studio envia direto para os dois serviços (mais uso de upload)."
          : "Conecte o YouTube e prepare a transmissão da Twitch antes de usar os dois." });
    }
    const presets = profileRows(all).map(row => ({
      id: row.id, name: row.public_value, ingestUrl: row.endpoint,
      keyMasked: mask(readKey(row)), ready: Boolean(validIngest(row.endpoint) && readKey(row)),
    }));
    res.json({ ok: true, destinations: list, savedRtmpProfiles: true, presets, ...(options.multiTargets === true ? {multiTargets: MAX_OUTPUTS} : {}) });
  }));

  router.post("/destinations", wrap("destination-save", async (req, res) => {
    const user = auth(req, res); if (!user) return;
    if (req.body && typeof req.body === "object" && !Array.isArray(req.body) && req.body.platform !== undefined &&
        !PLATFORMS.includes(req.body.platform)) return fail(res, 400, "invalid_platform", "Plataforma inválida.");
    const body = parse(req, res, SCHEMAS.saveDestination); if (!body) return;
    const platform = body.platform;
    const ingest = manualIngest(platform, body.ingestUrl || DEFAULT_INGEST[platform]);
    if (!ingest) return fail(res, 400, "invalid_ingest", ingestError(platform));
    if (body.streamKey !== undefined && !validKey(body.streamKey)) return fail(res, 400, "invalid_key", "Chave de transmissão inválida.");

    const lock = user.sub + ":" + platform;
    if (saving.has(lock)) return fail(res, 409, "save_in_progress", "Já estou salvando essa chave. Aguarde.");
    saving.add(lock);
    try {
      const all = await rows(user), existing = keyRow(all, platform);
      const key = body.streamKey !== undefined ? validKey(body.streamKey) : readKey(existing);
      if (!key) return fail(res, 400, "invalid_key", "Cole a chave de transmissão.");
      await callSyncFunction({ action: "save-connection", id: existing?.id || "", kind: "other", label: KEY_LABEL(platform),
        endpoint: ingest, publicValue: platform, notes: JSON.stringify({ savedAt: new Date(now()).toISOString() }),
        secretCiphertext: encryptConnectionSecret(key) }, user.sid);
      res.json({ ok: true, keyMasked: mask(key) });
    } finally { saving.delete(lock); }
  }));

  router.delete("/destinations/:platform", wrap("destination-delete", async (req, res) => {
    const user = auth(req, res); if (!user) return;
    const platform = String(req.params.platform || "");
    if (!PLATFORMS.includes(platform)) return fail(res, 400, "invalid_platform", "Plataforma inválida.");
    const row = keyRow(await rows(user), platform);
    if (row) await callSyncFunction({ action: "delete-connection", id: row.id }, user.sid);
    res.json({ ok: true, removed: Boolean(row) });
  }));

  router.post("/rtmp-profiles", wrap("rtmp-profile-save", async (req, res) => {
    const user = auth(req, res); if (!user) return;
    const body = parse(req, res, {
      id: { type:"string", pattern:PROFILE_ID },
      name: {type:"string", required:true, max:48},
      ingestUrl: {type:"string", required:true, max:LIMITS.ingest},
      streamKey: {type:"string", max:300},
    }); if (!body) return;
    const ingest = validIngest(body.ingestUrl);
    if (!ingest) return fail(res, 400, "invalid_ingest", ingestError("custom"));
    const lock = user.sub + ":rtmp-profiles";
    if (saving.has(lock)) return fail(res, 409, "save_in_progress", "Já estou salvando um destino. Aguarde.");
    saving.add(lock);
    try {
      const all = profileRows(await rows(user));
      const previous = all.find(row => row.id === body.id);
      if (body.id && !previous) return fail(res, 404, "preset_not_found", "Destino salvo não encontrado.");
      if (!previous && all.length >= PROFILE_LIMIT) return fail(res, 409, "preset_limit", "Você pode salvar até 16 destinos personalizados.");
      if (!body.streamKey && !readKey(previous)) return fail(res, 400, "invalid_key", "Cole a chave de transmissão.");
      const key = body.streamKey === undefined ? null : validKey(body.streamKey);
      if (body.streamKey !== undefined && !key) return fail(res, 400, "invalid_key", "Chave de transmissão inválida.");
      const updated = await callSyncFunction({action:"save-connection",id:previous?.id || "",kind:"other",label:PROFILE_LABEL,
        endpoint:ingest, publicValue:body.name, ...(key ? {secretCiphertext:encryptConnectionSecret(key)} : {})}, user.sid);
      if (!PROFILE_ID.test(updated?.id || "")) return fail(res, 502, "save_failed", "Não foi possível confirmar o destino salvo.");
      res.json({ok:true,id:updated.id});
    } finally { saving.delete(lock); }
  }));

  router.delete("/rtmp-profiles/:id", wrap("rtmp-profile-delete", async (req, res) => {
    const user = auth(req, res); if (!user) return;
    const lock = user.sub + ":rtmp-profiles";
    if (saving.has(lock)) return fail(res, 409, "save_in_progress", "Aguarde o destino terminar de salvar.");
    saving.add(lock);
    try {
      const profile = profileRows(await rows(user)).find(row => row.id === req.params.id);
      if (!profile) return fail(res, 404, "preset_not_found", "Destino salvo não encontrado.");
      await callSyncFunction({action:"delete-connection",id:profile.id}, user.sid);
      res.json({ok:true});
    } finally { saving.delete(lock); }
  }));

  // ---------------------------------------------------------------- YouTube automático

  async function youtubeIngest(user, title, privacy, forceSecure = false, otherIngests = new Set()) {
    const account = await getNativePlatform(user, "youtube");
    const yt = (path, opts) => nativeFetch("youtube", account.tokens, path, opts);

    // Reaproveita um liveStream "BOB LOST STUDIO (app)" (chave fixa); cria se não existir.
    const streams = await yt("liveStreams?" + new URLSearchParams({ part: "id,snippet,cdn,status", mine: "true", maxResults: "50" }));
    let stream = (streams?.items || []).find((s) => s.snippet?.title === YT_STREAM_TITLE);
    if (!stream) {
      stream = await yt("liveStreams?part=id,snippet,cdn,contentDetails", { method: "POST", body: JSON.stringify({
        snippet: { title: YT_STREAM_TITLE },
        cdn: { ingestionType: "rtmp", resolution: "variable", frameRate: "variable" },
        contentDetails: { isReusable: true },
      }) });
    }
    const info = stream.cdn?.ingestionInfo || {};
    const base = normalizeIngest(info.rtmpsIngestionAddress || info.ingestionAddress);
    if (!base || (forceSecure && !base.startsWith("rtmps://")) || !isProviderStreamKey(info.streamName)) throw new Error("O YouTube não devolveu um endereço de transmissão compatível.");
    if (otherIngests.has(base + "/" + info.streamName)) throw new Error("Esse endereço e chave do YouTube já estão selecionados.");
    const broadcast = await yt("liveBroadcasts?part=id,snippet,status,contentDetails", { method: "POST", body: JSON.stringify({
      snippet: { title: title || "Ao vivo pelo BOB LOST STUDIO", scheduledStartTime: new Date(now()).toISOString() },
      status: { privacyStatus: privacy, selfDeclaredMadeForKids: false },
      contentDetails: { enableAutoStart: true, enableAutoStop: true, latencyPreference: "low", monitorStream: { enableMonitorStream: false } },
    }) });
    if (!broadcast?.id || !stream?.id) throw new Error("O YouTube não criou a transmissão.");
    try {
      await yt("liveBroadcasts/bind?" + new URLSearchParams({ id: broadcast.id, streamId: stream.id, part: "id,contentDetails" }), { method: "POST" });
    } catch (error) {
      // Roll back only the unused event just created by this request; do not delete the reusable stream.
      try { await yt("liveBroadcasts?" + new URLSearchParams({id: broadcast.id}), {method:"DELETE"}); }
      catch { log("warn", "Não foi possível limpar o evento recém-criado no YouTube."); }
      throw error;
    }

    return { rtmpUrl: base + "/" + info.streamName, broadcastId: broadcast.id,
      watchUrl: "https://www.youtube.com/watch?v=" + encodeURIComponent(broadcast.id) };
  }

  async function finishYouTube(s) {
    if (!s.broadcastId || s.finished) return;
    s.finished = true;
    const account = await getNativePlatform({ sid: s.sid, sub: s.sub, email: s.email }, "youtube");
    await nativeFetch("youtube", account.tokens, "liveBroadcasts/transition?" +
      new URLSearchParams({ broadcastStatus: "complete", id: s.broadcastId, part: "id,status" }), { method: "POST" });
  }

  function youtubeMessage(error) {
    const msg = String(error?.message || "");
    if (/liveStreamingNotEnabled|not enabled for live/i.test(msg))
      return "Seu canal ainda não está liberado para lives. Ative em studio.youtube.com (o YouTube leva até 24 h na primeira vez).";
    if (/Conecte a conta/i.test(msg)) return "Conecte o YouTube na aba Conexões.";
    if (/quota/i.test(msg)) return "Limite diário da API do YouTube atingido. Tente mais tarde.";
    return "Não foi possível preparar a live no YouTube: " + redact(msg).slice(0, 160);
  }

  // ---------------------------------------------------------------- ciclo da live

  router.post("/start", wrap("start", async (req, res) => {
    const user = auth(req, res); if (!user) return;
    if (!nativeOnly(req, res)) return;
    if (req.body && typeof req.body === "object" && !Array.isArray(req.body) && req.body.destination !== undefined &&
        !DESTINATIONS.includes(req.body.destination)) return fail(res, 400, "invalid_destination", "Destino inválido.");
    const body = parse(req, res, SCHEMAS.start); if (!body) return;
    if (body.presetId && body.destination !== "custom") return fail(res, 400, "invalid_destination", "Selecione um destino personalizado.");
    if ((body.destination === MULTI) !== Boolean(body.targets))
      return fail(res, 400, "invalid_destination", "Selecione os destinos da transmissão.");
    if (body.destination === MULTI && options.multiTargets !== true)
      return fail(res, 404, "multistream_unavailable", "Multistream ainda não está liberado.");
    if (body.destination === DUAL && options.multiEnabled !== true)
      return fail(res, 404, "multistream_unavailable", "Multistream ainda não está liberado.");
    const t = now();

    // Conflito: live com heartbeat recente. Sessão parada (app caiu) é substituída.
    for (const [id, s] of sessions) {
      if (s.sub !== user.sub) continue;
      if (s.state !== "stopped") {
        return fail(res, 409, "live_already_active", "Já existe uma live sua em andamento. Encerre antes de começar outra.");
      }
      dropSession(id, s);
    }
    if (t - (lastStart.get(user.sub) || 0) < LIMITS.startIntervalMs) return fail(res, 429, "too_fast", "Aguarde alguns segundos.");
    if (preparing.has(user.sub)) return fail(res, 409, "live_preparing", "Já existe uma live sendo preparada.");
    if (sessions.size + preparing.size >= LIMITS.maxSessions) return fail(res, 503, "server_busy", "Servidor cheio. Tente em instantes.");
    lastStart.set(user.sub, t);
    preparing.add(user.sub);
    try {
      let rtmpUrl, broadcastId = null, watchUrl = null, ingests;
      if (body.destination === MULTI) {
        const all = await rows(user);
        const profiles = new Map(profileRows(all).map(row => [row.id, row]));
        ingests = {};
        const used = new Set();
        // Resolve saved targets before starting any upstream YouTube broadcast.
        for (const id of body.targets) {
          if (id === "youtube" || id === "twitch") continue;
          const preset = id.startsWith("rtmp:");
          const platform = preset ? "custom" : id;
          const row = preset ? profiles.get(id.slice(5)) : keyRow(all, platform);
          const key = readKey(row);
          if (!key || !row?.endpoint) return fail(res, 400, "key_missing", "Um destino selecionado está sem chave ou não existe mais.");
          const base = manualIngest(platform, row.endpoint);
          if (!base) return fail(res, 400, "invalid_ingest", ingestError(platform));
          if (base.startsWith("rtmp://") && body.allowPlainRtmp !== true)
            return fail(res, 409, "plain_rtmp_confirmation_required", "Confirme os destinos RTMP sem criptografia antes de iniciar.");
          const url = base + "/" + key;
          if (used.has(url)) return fail(res, 400, "duplicate_output", "Dois destinos selecionados usam o mesmo endereço e chave.");
          used.add(url);
          ingests[id] = url;
        }
        if (body.targets.includes("twitch")) {
          try { ({ rtmpUrl: ingests.twitch, watchUrl } = await twitchIngest(user, { providerOnly: true, all })); }
          catch { return fail(res, 400, "twitch_not_ready", "Autorize a transmissão da Twitch ou salve uma chave válida."); }
          if (used.has(ingests.twitch)) return fail(res, 400, "duplicate_output", "Dois destinos selecionados usam o mesmo endereço e chave.");
          used.add(ingests.twitch);
        }
        if (body.targets.includes("youtube")) {
          try {
            ({ rtmpUrl: ingests.youtube, broadcastId, watchUrl } = await youtubeIngest(user, body.title, body.privacy, true, used));
          } catch (error) {
            log("warn", "YouTube recusou: " + error?.message);
            return fail(res, 400, "youtube_failed", youtubeMessage(error));
          }
        }
      } else if (body.destination === "youtube" || body.destination === DUAL) {
        let twitchUrl;
        if (body.destination === DUAL) {
          // Resolve Twitch first: without a ready Twitch destination, never create a YouTube broadcast.
          try { ({ rtmpUrl: twitchUrl } = await twitchIngest(user, { providerOnly: true })); }
          catch { return fail(res, 400, "twitch_not_ready", "Prepare a transmissão da Twitch antes de usar multistream."); }
        }
        try {
          ({ rtmpUrl, broadcastId, watchUrl } = await youtubeIngest(user, body.title, body.privacy, body.destination === DUAL));
          if (body.destination === DUAL) ingests = { youtube: rtmpUrl, twitch: twitchUrl };
        }
        catch (error) {
          log("warn", "YouTube recusou: " + error?.message);
          return fail(res, 400, "youtube_failed", youtubeMessage(error));
        }
      } else if (body.destination === "twitch") {
        try { ({ rtmpUrl, watchUrl } = await twitchIngest(user)); }
        catch (error) { return fail(res, 400, "twitch_failed", error.message); }
      } else {
        const all = await rows(user);
        const row = body.presetId ? profileRows(all).find(p => p.id === body.presetId) : keyRow(all, body.destination);
        const key = readKey(row);
        if (!key || !row.endpoint) return fail(res, 400, "key_missing", "Salve a chave de transmissão desse destino primeiro.");
        const base = manualIngest(body.destination, row.endpoint);
        if (!base) return fail(res, 400, "invalid_ingest", ingestError(body.destination));
        if (base.startsWith("rtmp://") && body.allowPlainRtmp !== true) {
          return fail(res, 409, "plain_rtmp_confirmation_required", "Para iniciar via RTMP sem criptografia, atualize o app e confirme o aviso.");
        }
        rtmpUrl = base + "/" + key;
      }
      const sessionId = crypto.randomBytes(16).toString("base64url");
      const nativeToken = crypto.randomBytes(24).toString("base64url");
      sessions.set(sessionId, { sub: user.sub, sid: user.sid, email: user.email, destination: body.destination, targets: body.targets, broadcastId,
        state: "starting", startedAt: t, lastSeen: t, nativeToken, commands: [], muted: false, previewUntil:0, previewAt:0 });
      recordNativeEvent(user, body.destination, "live", "Live iniciada pelo app Android.").catch(() => {});
      log("info", "start " + body.destination + " sessão " + sessionId.slice(0, 6));
      res.json({ ok: true, sessionId, nativeToken, ...(ingests ? { ingests } : { rtmpUrl }), watchUrl, remotePreview:true });
    } finally { preparing.delete(user.sub); }
  }));

  function ownSession(res, user, sessionId) {
    const s = sessions.get(sessionId);
    if (!s || s.sub !== user.sub) { fail(res, 404, "session_not_found", "Essa live não existe mais."); return null; }
    return s;
  }

  router.post("/heartbeat", wrap("heartbeat", async (req, res) => {
    const user = auth(req, res); if (!user) return;
    if (!nativeOnly(req, res)) return;
    const body = parse(req, res, SCHEMAS.heartbeat); if (!body) return;
    const s = ownSession(res, user, body.sessionId); if (!s) return;
    if (s.sid !== user.sid || s.nativeToken !== body.nativeToken) return fail(res, 403, "transmitter_required");
    if (s.state === "stopped") return fail(res, 409, "session_stopped");
    s.lastSeen = now();
    if (body.muted !== undefined) s.muted = body.muted;
    s.audioPeak = body.audioPeak;
    s.liveRecordingState = body.liveRecordingState;
    if (body.recordRejected) {
      const c = s.commands.find(x => x.id === body.recordRejected);
      if (c?.status === "pending" && ["record-start", "record-stop"].includes(c.kind)) c.status = "rejected";
    }
    // A native session must keep confirming that its independent music bus exists.
    s.musicState = ["twitch", DUAL, MULTI, "custom"].includes(s.destination) ? body.musicState : undefined;
    s.callP2Active = s.musicState ? body.callP2Active === true : undefined;
    s.callViaV8 = s.musicState ? body.callViaV8 === true : undefined;
    if (body.ackId) {
      const c = s.commands.find(x => x.id === body.ackId);
      if (c && c.status === "pending" && c.kind !== "stop" &&
          (c.kind !== "music-cut" || s.musicState === "cut")) c.status = "executed";
    }
    if (body.state) s.state = body.state;
    if (body.bitrate !== undefined) s.bitrate = Math.round(body.bitrate);
    if (body.thermal !== undefined) s.thermal = body.thermal;
    if (body.source) s.source = body.source;
    if(body.previewAvailable!==undefined)s.previewAvailable=body.previewAvailable===true;
    const t=now(),viewing=s.previewAvailable===true&&s.state==="live"&&t<(s.previewUntil||0);
    if(viewing&&body.previewFrame&&t-(s.previewAt||0)>=FRAME_INTERVAL-500&&validPreviewJpeg(body.previewFrame)){
      s.previewFrame=body.previewFrame;s.previewAt=t;
    }
    if(!viewing)s.previewFrame=null;
    const command = s.commands.find(c => c.status === "pending" && c.expiresAt > now() &&
      (c.kind !== "music-cut" || s.musicState));
    res.json({ ok: true, command: command ? { id: command.id, kind: command.kind, muted: command.muted, ttlMs: command.expiresAt - now() } : null, ...(s.previewAvailable?{wantPreviewFrame:viewing&&t-(s.previewAt||0)>=FRAME_INTERVAL}: {}) });
  }));

  router.post("/stop", wrap("stop", async (req, res) => {
    const user = auth(req, res); if (!user) return;
    if (!nativeOnly(req, res)) return;
    const body = parse(req, res, SCHEMAS.stop); if (!body) return;
    const s = ownSession(res, user, body.sessionId); if (!s) return;
    if (s.sid !== user.sid || s.nativeToken !== body.nativeToken) return fail(res, 403, "transmitter_required");
    // The first request might finish locally even when its HTTP response is lost.
    // Treat an authenticated retry as an acknowledgement, not another stop event.
    if (s.state === "stopped") return res.json({ ok: true });
    s.state = "stopped";
    s.previewFrame=null;s.previewUntil=0;
    s.lastSeen = now();
    for (const c of s.commands) if (c.status === "pending") c.status = c.kind === "stop" ? "executed" : "cancelled";
    await finishYouTube(s).catch((e) => log("warn", "YouTube não finalizou: " + e?.message));
    const minutes = Math.round((now() - s.startedAt) / 60000);
    recordNativeEvent(user, s.destination, "live", "Live encerrada (" + minutes + " min).").catch(() => {});
    res.json({ ok: true });
  }));

  router.post("/command", wrap("command", async (req, res) => {
    const user = auth(req, res); if (!user) return;
    const origin = req.get("origin");
    if (origin) {
      let host; try { host = new URL(origin).host; } catch {}
      if (host !== req.get("host")) return fail(res, 403, "foreign_origin");
    }
    const body = parse(req, res, {
      sessionId: { type: "string", required: true, pattern: SESSION_ID },
      id: { type: "string", required: true, pattern: SESSION_ID },
      kind: { type: "string", required: true, enum: ["stop", "mute", "music-cut", "record-start", "record-stop"] },
      muted: { type: "boolean" },
    }); if (!body) return;
    const s = ownSession(res, user, body.sessionId); if (!s) return;
    if (body.kind === "mute" && typeof body.muted !== "boolean") return fail(res, 400, "muted_required");
    if (["record-start","record-stop"].includes(body.kind) && body.muted !== undefined)
      return fail(res, 400, "record_command_takes_no_mic_parameter");
    if (body.kind === "music-cut" && body.muted !== undefined) return fail(res, 400, "music_cut_takes_no_mic_parameter");
    const duplicate = s.commands.find(c => c.id === body.id);
    if (duplicate) {
      if (duplicate.kind !== body.kind || duplicate.muted !== body.muted) return fail(res, 409, "command_conflict");
      return res.json({ ok: true, command: duplicate });
    }
    if (s.state === "stopped" || now() - s.lastSeen >= LIMITS.activeWindowMs) return fail(res, 409, "transmitter_unavailable");
    if (body.kind === "music-cut" && (!s.musicState || now() - s.lastSeen >= 6500))
      return fail(res, 409, "independent_music_bus_unavailable");
    if (body.kind === "record-start" && (now() - s.lastSeen >= 6500 || s.state !== "live" ||
        !["idle","saved","failed"].includes(s.liveRecordingState))) return fail(res, 409, "live_recording_unavailable");
    if (body.kind === "record-stop" && (now() - s.lastSeen >= 6500 ||
        !["starting","recording"].includes(s.liveRecordingState))) return fail(res, 409, "live_recording_not_active");
    for (const c of s.commands) if (c.status === "pending" && c.expiresAt <= now()) c.status = "expired";
    if (s.commands.some(c => c.status === "pending")) return fail(res, 409, "command_pending");
    const command = { id: body.id, kind: body.kind, muted: body.muted, status: "pending", expiresAt: now() + 15_000 };
    s.commands.push(command);
    if (s.commands.length > 128) s.commands.shift();
    res.status(202).json({ ok: true, command });
  }));

  router.get("/status", (req, res) => {
    const user = auth(req, res); if (!user) return;
    if(req.query.preview==="1"){
      if(req.get("sec-fetch-site")==="cross-site")return fail(res,403,"foreign_origin");
      if(req.get("origin")){let host;try{host=new URL(req.get("origin")).host;}catch{}if(host!==req.get("host"))return fail(res,403,"foreign_origin");}
    }
    const pair = [...sessions.entries()].find(([, x]) => x.sub === user.sub);
    if (!pair) return res.json({ ok: true, live: null, state: "unknown" });
    const [sessionId, s] = pair;
    const fresh = now() - s.lastSeen < LIMITS.activeWindowMs;
    const previewRequested=req.query.preview==="1",canPreview=fresh&&s.state==="live"&&s.previewAvailable===true;
    if(previewRequested&&canPreview)s.previewUntil=now()+7_000;
    const previewFrame=previewRequested&&canPreview&&s.previewFrame&&now()-(s.previewAt||0)<7_000?s.previewFrame:null;
    for (const c of s.commands) if (c.status === "pending" && c.expiresAt <= now()) c.status = "expired";
    res.json({ ok: true, sessionId, live: s.state === "stopped" ? false : fresh ? true : null,
      state: s.state === "stopped" ? "stopped" : fresh ? s.state : "unknown",
      destination: s.destination, ...(s.targets ? {targets: s.targets} : {}), bitrate: s.bitrate || 0, source: s.source || "camera",
      startedAt: s.startedAt, muted: s.muted,
      ...(s.state !== "stopped" && now() - s.lastSeen < 6500 && s.musicState ?
        { musicState: s.musicState, callP2Active: s.callP2Active === true, callViaV8: s.callViaV8 === true } : {}),
      ...(fresh && s.state !== "stopped" && now() - s.lastSeen < 6500 && Number.isInteger(s.audioPeak) ? {audioPeak:s.audioPeak} : {}),
      ...(fresh && s.state !== "stopped" && now() - s.lastSeen < 6500 && s.liveRecordingState ?
        { liveRecordingState: s.liveRecordingState } : {}),
      ...(previewRequested?{previewAvailable:canPreview,...(previewFrame?{frame:previewFrame}:{})}:{}),
      command: s.commands.at(-1) || null });
  });

  const recId = { type: "string", required: true, pattern: SESSION_ID };
  function recording(req, res, native, schema) {
    const user = auth(req, res); if (!user) return null;
    if (native && !nativeOnly(req, res)) return null;
    if (!native && req.get("sec-fetch-site") === "cross-site") { fail(res, 403, "foreign_origin"); return null; }
    if (!native && req.get("origin")) {
      let host; try { host = new URL(req.get("origin")).host; } catch {}
      if (host !== req.get("host")) { fail(res, 403, "foreign_origin"); return null; }
    }
    const body = schema ? parse(req, res, schema) : {};
    if (!body) return null;
    return { user, body, rec: recordings.get(user.sub) };
  }

  router.post("/recording/start", (req, res) => {
    const input = recording(req, res, true, {
      id: recId, deck: {type:"boolean"}, facecamSource: {type:"string",enum:["a01"]},
    }); if (!input) return;
    const { user, body, rec } = input;
    const t = now();
    if (body.facecamSource && options.recordingFacecam!==true) return fail(res, 404, "facecam_unavailable");
    if (rec && !rec.finished && t - rec.lastSeen < RECORD_WINDOW) {
      if (rec.sid !== user.sid || rec.id !== body.id) return fail(res, 409, "recording_already_active");
      return res.json({ ok: true, nativeToken: rec.token });
    }
    if (!rec && recordings.size >= LIMITS.maxSessions) return fail(res, 503, "server_busy");
    const token = crypto.randomBytes(24).toString("base64url");
    recordings.set(user.sub, { id: body.id, sid: user.sid, token, lastSeen: t, startedAt: t, frameAt: 0, framesUntil: 0,
      deck: body.deck !== false, facecam: body.facecamSource === "a01" ? facecamSignal.createFacecam() : null });
    res.json({ ok: true, nativeToken: token });
  });

  function validPreviewJpeg(encoded) {
    const bytes = Buffer.from(encoded, "base64");
    if (bytes.length < 12 || bytes.readUInt16BE(0) !== 0xffd8 ||
        bytes.readUInt16BE(bytes.length - 2) !== 0xffd9) return false;
    for (let p = 2; p + 4 <= bytes.length;) {
      if (bytes[p++] !== 0xff) return false;
      while (bytes[p] === 0xff) p++;
      const marker = bytes[p++];
      if (p + 2 > bytes.length || marker === 0xda || marker === 0xd9) return false;
      const length = bytes.readUInt16BE(p);
      if (length < 2 || p + length > bytes.length) return false;
      if (marker === 0xc0 || marker === 0xc2) {
        if (length < 8) return false;
        const h = bytes.readUInt16BE(p + 3), w = bytes.readUInt16BE(p + 5);
        return h > 0 && h <= 240 && w > 0 && w <= 240;
      }
      p += length;
    }
    return false;
  }

  router.post("/recording/heartbeat", (req, res) => {
    const input = recording(req, res, true, { id: recId, nativeToken: recId,
      frame: { type: "string", max: FRAME_MAX, pattern: /^\/9j\/[A-Za-z0-9+/]+={0,2}$/ },
      result: { type: "string", enum: ["saved", "failed"] },
      facecamOff: {type:"boolean"},
    }); if (!input) return;
    const { user, body, rec } = input;
    if (!rec || rec.id !== body.id) return fail(res, 404, "recording_not_found");
    if (rec.sid !== user.sid || rec.token !== body.nativeToken) return fail(res, 403, "recorder_required");
    if (rec.finished) return res.json({ ok: true });
    const t = now();
    rec.lastSeen = t;
    if (body.result) {
      rec.finished = body.result; rec.frame = null; rec.framesUntil = 0; rec.facecam = null;
      return res.json({ ok: true });
    }
    if (body.facecamOff || options.recordingFacecam!==true) rec.facecam=null;
    const stop = rec.deck !== false && t < (rec.stopUntil || 0);
    const viewing = rec.deck !== false && !stop && t < rec.framesUntil;
    if (viewing && body.frame && t - rec.frameAt >= FRAME_INTERVAL - 500 && validPreviewJpeg(body.frame)) {
      rec.frame = body.frame; rec.frameAt = t;
    }
    if (!viewing) rec.frame = null;
    res.json({ ok: true, stop, wantFrame: viewing && t - rec.frameAt >= FRAME_INTERVAL,
      ...(rec.facecam && !stop ? {facecam:facecamSignal.receiverStatus(rec,t)} : {}) });
  });

  router.get("/recording/facecam/publisher", (req,res)=>{
    const input=recording(req,res,false); if(!input)return;
    const {rec,user}=input;
    const t=now();
    if(options.recordingFacecam!==true || !rec?.facecam || rec.finished || t-rec.lastSeen>=RECORD_WINDOW || t<(rec.stopUntil||0))
      return res.json({ok:true,enabled:false});
    return res.json(facecamSignal.publisherStatus(rec,user.sid,req.query.publisherId,t));
  });

  router.post("/recording/facecam/publisher", (req,res)=>{
    const input=recording(req,res,false); if(!input)return;
    const {rec,user}=input;
    const t=now();
    if(options.recordingFacecam!==true || !rec?.facecam || rec.finished || t-rec.lastSeen>=RECORD_WINDOW || t<(rec.stopUntil||0))
      return fail(res,409,"facecam_unavailable");
    const result=facecamSignal.publish(rec,user.sid,req.body,t);
    return result.error?fail(res,result.status,result.error):res.status(result.status).json({ok:true});
  });

  router.post("/recording/facecam/receiver", (req,res)=>{
    const input=recording(req,res,true); if(!input)return;
    const {rec,user}=input;
    const t=now(),body=req.body;
    if(options.recordingFacecam!==true || !rec?.facecam || rec.finished || t-rec.lastSeen>=RECORD_WINDOW || t<(rec.stopUntil||0))
      return fail(res,409,"facecam_unavailable");
    if(!body || typeof body!=="object" || Array.isArray(body) ||
       Object.keys(body).some(k=>!["id","nativeToken","epoch","publisherId","answer"].includes(k)))
      return fail(res,400,"invalid_facecam_request");
    if(rec.id!==body.id || rec.sid!==user.sid || rec.token!==body.nativeToken)
      return fail(res,403,"recorder_required");
    const result=facecamSignal.acceptAnswer(rec,body,t);
    return result.error?fail(res,result.status,result.error):res.status(result.status).json({ok:true});
  });

  router.get("/recording/status", (req, res) => {
    const input = recording(req, res, false); if (!input) return;
    const { rec } = input;
    const t = now();
    if (!rec || rec.deck === false || t - rec.lastSeen >= RECORD_WINDOW) return res.json({ ok: true, state: "unknown" });
    if (rec.finished) return res.json({ ok: true, state: rec.finished });
    const stopping = t < (rec.stopUntil || 0);
    if (!stopping && req.query.preview === "1") rec.framesUntil = t + 6_000;
    const frame = !stopping && req.query.preview === "1" && rec.frame && t - rec.frameAt < 7_000 ? rec.frame : null;
    // GET may refresh only a short-lived preview subscription, never stop or start recording.
    res.json({ ok: true, state: stopping ? "stopping" : "recording", id: rec.id,
      startedAt: rec.startedAt, ...(frame ? { frame } : {}) });
  });

  router.post("/recording/stop", (req, res) => {
    const input = recording(req, res, false, { id: recId }); if (!input) return;
    const { body, rec } = input;
    const t = now();
    if (!rec || rec.deck === false || rec.id !== body.id || rec.finished || t - rec.lastSeen >= RECORD_WINDOW)
      return fail(res, 409, "recorder_unavailable", "Gravador não confirmou conexão. Confira o celular.");
    if (!(t < (rec.stopUntil || 0))) rec.stopUntil = t + 10_000;
    rec.framesUntil = 0; rec.frame = null; rec.facecam = null;
    res.status(202).json({ ok: true });
  });

  // Qualquer outra coisa em /api/live: 404 no mesmo formato.
  router.use((req, res) => fail(res, 404, "not_found", "Rota da live não existe."));

  // JSON quebrado ou grande demais dentro do router.
  // eslint-disable-next-line no-unused-vars
  router.use((err, req, res, next) => {
    if (err?.type === "entity.too.large") return fail(res, 413, "payload_too_large", "Pedido grande demais.");
    if (err?.type === "entity.parse.failed") return fail(res, 400, "invalid_payload", "JSON inválido.");
    log("error", "erro inesperado: " + (err?.message || err));
    fail(res, 500, "internal_error", "Erro interno.");
  });

  router.close = () => clearInterval(sweeper);
  router.sessions = sessions;
  return router;
}

/** Monta em /api/live. É a única linha que o server.js precisa. */
function mount(app, deps, options) {
  const router = createLiveRouter(deps, options);
  app.use("/api/live", router);
  return router;
}

module.exports = { createLiveRouter, mount, validate, validIngest, validKey, redact, mask, SCHEMAS, LIMITS };
