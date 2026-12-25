"use strict";

const crypto = require("node:crypto");
const express = require("express");
const ORIGIN = "https://bob-lost-studio.onrender.com";
const AUTH = "https://id.kick.com/oauth";
const API = "https://api.kick.com/public/v1";
const CALLBACK = "/auth/platform/kick/callback";
const WEBHOOK = "/api/webhooks/kick";
const CHAT_EVENT = "chat.message.sent";
const SCOPE = "user:read channel:read events:subscribe chat:write moderation:ban moderation:chat_message:manage";
const COOKIE = "__Host-bls-kick-pkce";
const COOKIE_OPTIONS = { httpOnly: true, secure: true, sameSite: "lax", path: "/" };
const SLUG = /^[a-z0-9_-]{1,100}$/i;
const TOKEN = /^[^\s\u0000-\u001f]{1,3500}$/;
const ID = /^[A-Za-z0-9_-]{1,128}$/;
const DIGITS = /^[1-9]\d{0,15}$/;
const WINDOW_MS = 5 * 60_000;
const HISTORY_MS = 15 * 60_000;
const HISTORY_LIMIT = 80;

function installKickDeck(app, options) {
  const {
    env = process.env, origin = ORIGIN, readSession, cookieValue, nativeBinding, finish,
    listConnections, saveConnection, deleteConnection, encrypt, decrypt, channelUuid,
    fetchImpl = global.fetch, now = Date.now,
  } = options;
  const client = env.KICK_CLIENT_ID || "";
  const secret = env.KICK_CLIENT_SECRET || "";
  const stateSecret = env.SESSION_SECRET || "";
  const label = "MOD CENTER " + (env.STUDIO_STAGING === "true" ? "STAGING " : "") + "KICK CONNECTION";
  const enabled = env.STUDIO_KICK_DECK === "1" && Boolean(client && secret && stateSecret.length >= 32);
  const callback = origin + CALLBACK;
  const host = new URL(origin).host;
  const histories = new Map(), seen = new Map(), liveCache = new Map();
  const pendingLive = new Map(), deliveryCounts=new Map(), sendLocks=new Map(), listeners=new Map();
  const lastDiagnostics=new Map();
  function diagnostic(reason){const t=now();if(t-(lastDiagnostics.get(reason)??-Infinity)>=5000){lastDiagnostics.set(reason,t);console.info("[BobLostKick] webhook "+reason);}}
  let pubkey, pubkeyAt = -Infinity, keyRequest, appToken, appTokenUntil, tokenRequest;
  if(enabled)setInterval(()=>{
    const t=now();
    trim(seen,5000,WINDOW_MS,t);
    for(const [id,history] of histories){
      trim(history,HISTORY_LIMIT,HISTORY_MS,t,row=>row.at);
      if(!history.size)histories.delete(id);
    }
  },60000).unref();

  const noStore = res => res.set("Cache-Control", "no-store").set("Referrer-Policy", "no-referrer");
  const digest = (purpose, value) => crypto.createHmac("sha256", stateSecret).update("studio-kick-deck-v1:"+purpose+":").update(value).digest("base64url");
  function pack(purpose, data) {
    const body = Buffer.from(JSON.stringify(data)).toString("base64url");
    return body + "." + digest(purpose, body);
  }
  function unpack(purpose, value) {
    try {
      const [body, mac, ...rest] = String(value || "").split(".");
      if (!body || body.length > 12000 || !mac || rest.length) return null;
      const expected = Buffer.from(digest(purpose, body));
      const supplied = Buffer.from(mac);
      if (supplied.length !== expected.length || !crypto.timingSafeEqual(expected, supplied)) return null;
      return JSON.parse(Buffer.from(body, "base64url").toString());
    } catch { return null; }
  }
  function sameOrigin(req) {
    return req.get("host") === host && (origin.startsWith("http://") || req.secure === true);
  }
  async function request(url, init = {}) {
    const r = await fetchImpl(url, { ...init, redirect: "error", signal: AbortSignal.timeout(7500) });
    return { r, body: r.status === 204 ? {} : await r.json().catch(() => ({})) };
  }
  const bearer = token => ({ Authorization: "Bearer " + token });
  function matchesSubscription(row,accountId){
    return row?.event===CHAT_EVENT&&row.method==="webhook"&&row.version===1&&String(row.broadcaster_user_id)===String(accountId)&&(!row.app_id||row.app_id===client)&&ID.test(row.id||"");
  }
  const subscriptionDiagnostics=new Map();
  function subscriptionLog(subscriptionId,status,row,force=false){
    const diagKey=String(subscriptionId)+":"+status, t=now();
    if(!force&&t-(subscriptionDiagnostics.get(diagKey)??-Infinity)<30000)return;
    subscriptionDiagnostics.delete(diagKey);subscriptionDiagnostics.set(diagKey,t);
    while(subscriptionDiagnostics.size>128)subscriptionDiagnostics.delete(subscriptionDiagnostics.keys().next().value);
    const raw=row?.callback_url??row?.webhook_url;
    let callback_url=null,callback_match="not_returned";
    if(typeof raw==="string"&&raw.length<2048){
      try{
        const url=new URL(raw);
        if(url.protocol==="https:"&&!url.username&&!url.password){
          const relay="https://wxhmdvbsktdtdtzeweru.supabase.co/functions/v1/kick-webhook-relay";
          callback_match=raw===relay?"supabase":raw===ORIGIN+WEBHOOK?"render":"other";
          callback_url="https://"+(url.hostname.endsWith(".supabase.co")?"***.supabase.co":url.hostname.endsWith(".onrender.com")?"***.onrender.com":"***")+"/***";
        }else callback_match="invalid";
      }catch{callback_match="invalid";}
    }
    const state=String(row?.status||"").toLowerCase();
    const provider_status=["active","enabled","disabled","pending","verified","failed"].includes(state)?state:null;
    console.info("[BobLostKick] subscription_readback "+JSON.stringify({id:ID.test(subscriptionId||"")?subscriptionId:null,event:CHAT_EVENT,status,provider_status,callback_url,callback_match}));
  }
  async function verifySubscription(accountId,subscriptionId,access,force=false){
    try{
      const list=await request(API+"/events/subscriptions?"+new URLSearchParams({broadcaster_user_id:accountId}),{headers:bearer(access)});
      if(!list.r.ok||!Array.isArray(list.body.data)){diagnostic("subscription_lookup_failed");subscriptionLog(subscriptionId,"unavailable",null,force);return "unavailable";}
      const row=list.body.data.find(row=>matchesSubscription(row,accountId)&&row.id===subscriptionId);
      if(row){diagnostic("subscription_verified");subscriptionLog(subscriptionId,"confirmed",row,force);return "confirmed";}
      diagnostic("subscription_missing");subscriptionLog(subscriptionId,"missing",null,force);return "missing";
    }catch{diagnostic("subscription_lookup_failed");subscriptionLog(subscriptionId,"unavailable",null,force);return "unavailable";}
  }

  const form = values => ({ method:"POST", headers:{"Content-Type":"application/x-www-form-urlencoded"}, body:new URLSearchParams(values) });
  function isStoredRow(row) { return row.kind === "other" && row.label === label; }
  function connection(user, rows) {
    if (!enabled || !user) return null;
    for (const row of rows) {
      if (!isStoredRow(row) || !row.secret_ciphertext) continue;
      let record;
      try { record = unpack("connection", decrypt(row.secret_ciphertext)); } catch { continue; }
      if (record?.client === client && record.origin === origin && record.owner === user.sub &&
          DIGITS.test(record.accountId) && SLUG.test(record.slug) && ID.test(record.subscriptionId)) return { row, record };
    }
    return null;
  }
  function channel(user, rows) {
    const c = connection(user, rows);
    if (!c) return null;
    const { accountId, slug } = c.record;
    return {
      id:channelUuid("kick", accountId), provider_id:accountId, login:slug, display_name:slug,
      platform:"kick", is_owner:true, sort_order:10000, custom_name:"", readOnly:!(c.record.modBan||c.record.modDelete),chatWrite:c.record.chatWrite===true,modBan:c.record.modBan===true,modDelete:c.record.modDelete===true,
    };
  }
  app.get("/auth/platform/kick", async (req, res) => {
    noStore(res);
    if (!enabled || !sameOrigin(req)) return res.sendStatus(404);
    const user = readSession(req);
    if (!user) return res.redirect(302, "/login?next="+encodeURIComponent("/auth/platform/kick"));
    // One proof per browser, tied to both the authenticated Studio session and mobile handoff when present.
    const state = crypto.randomBytes(32).toString("base64url");
    const verifier = crypto.randomBytes(32).toString("base64url");
    const proof = { state, verifier, sub:user.sub, sid:user.sid, binding:nativeBinding(req,"kick"), until:now()+600000 };
    res.cookie(COOKIE, pack("pkce", proof), { ...COOKIE_OPTIONS, maxAge:600000 });
    const args = new URLSearchParams({
      client_id:client, redirect_uri:callback, response_type:"code", state, scope:SCOPE,
      code_challenge:crypto.createHash("sha256").update(verifier).digest("base64url"), code_challenge_method:"S256",
    });
    return res.redirect(302, AUTH+"/authorize?"+args);
  });
  app.get(CALLBACK, async (req, res) => {
    noStore(res);
    if (!enabled || !sameOrigin(req)) return res.sendStatus(404);
    const user = readSession(req);
    if (!user) return res.status(401).send("Reabra o Studio e inicie a conexão com a Kick novamente.");
    const proof = unpack("pkce", cookieValue(req, COOKIE));
    if (!proof || proof.until <= now() || proof.sub !== user.sub || proof.sid !== user.sid ||
        proof.binding !== nativeBinding(req,"kick") || proof.state !== req.query.state) return res.status(400).send("Autorização Kick inválida ou expirada.");
    res.clearCookie(COOKIE, COOKIE_OPTIONS);
    if (req.query.error) return finish(res,"kick","cancelled");
    const code = req.query.code;
    if (typeof code !== "string" || !TOKEN.test(code)) return finish(res,"kick","error","Código de autorização inválido.");
    try {
      const rows = await listConnections(user);
      const existing = connection(user, rows);
      const token = await request(AUTH+"/token", form({
        client_id:client, client_secret:secret, grant_type:"authorization_code", code,
        redirect_uri:callback, code_verifier:proof.verifier,
      }));
      const access = token.body.access_token;
      const refresh = token.body.refresh_token;
      if (!token.r.ok || typeof access!=="string" || !TOKEN.test(access)) throw new Error("token");
      const accountRequest = await request(API+"/users", { headers:bearer(access) });
      const accountId = String(accountRequest.body.data?.[0]?.user_id || "");
      if (!accountRequest.r.ok || !DIGITS.test(accountId)) throw new Error("account");
      if (existing && existing.record.accountId !== accountId)
        return finish(res,"kick","error","Desconecte o canal Kick atual antes de trocar de conta.");
      const channelRequest = await request(API+"/channels?"+new URLSearchParams({broadcaster_user_id:accountId}), { headers:bearer(access) });
      const slug = channelRequest.body.data?.find?.(row=>String(row.broadcaster_user_id)===accountId)?.slug;
      if (!channelRequest.r.ok || typeof slug!=="string" || !SLUG.test(slug)) throw new Error("channel");
      const list = await request(API+"/events/subscriptions?"+new URLSearchParams({broadcaster_user_id:accountId}), {headers:bearer(access)});
      if (!list.r.ok || !Array.isArray(list.body.data)) throw new Error("list_subscriptions");
      let subscriptionId = list.body.data.find(s=>matchesSubscription(s,accountId))?.id;
      let created = false;
      if (!subscriptionId) {
        const subscription=await request(API+"/events/subscriptions", {
          method:"POST",headers:{...bearer(access),"Content-Type":"application/json"},
          body:JSON.stringify({method:"webhook",events:[{name:CHAT_EVENT,version:1}]}),
        });
        subscriptionId=subscription.body.data?.find?.(s=>s.name===CHAT_EVENT && s.version===1 && !s.error)?.subscription_id;
        if (!subscription.r.ok || !subscriptionId) throw new Error("subscription");
        diagnostic("subscription_created");created=true;
      }
      if (typeof subscriptionId!=="string" || !ID.test(subscriptionId)) throw new Error("subscription_id");
      const refreshable=typeof refresh==="string"&&TOKEN.test(refresh);
      const granted=token.body.scope;
      const has=scope=>granted===undefined||String(granted).split(/[ ,]+/).includes(scope);
      const chatWrite=has("chat:write"),modBan=has("moderation:ban"),modDelete=has("moderation:chat_message:manage");
      const record = { origin, client, owner:user.sub, accountId, slug, subscriptionId,
        revokeToken:refreshable?refresh:access,
        ...(chatWrite||modBan||modDelete?{chatWrite,modBan,modDelete,accessToken:access,refreshable,expiresAt:now()+Math.max(0,Number(token.body.expires_in)||300)*1000}:{}) };
      try {
        const ciphertext=encrypt(pack("connection",record));
        if(ciphertext.length>7500) throw new Error("connection_size");
        const saved=await saveConnection(user,existing?.row?.id||"",label,accountId,ciphertext);
        if (!saved?.id) throw new Error("save_not_confirmed");
      } catch (error) {
        if (created) await request(API+"/events/subscriptions?id="+encodeURIComponent(subscriptionId),{
          method:"DELETE",headers:bearer(access),
        }).catch(()=>{});
        throw error;
      }
      if(created)await verifySubscription(accountId,subscriptionId,access,true);
      return finish(res,"kick","connected");
    } catch { return finish(res,"kick","error","Não foi possível conectar a Kick. Confira se o webhook está habilitado no painel Developer e tente novamente."); }
  });
  app.get("/api/kick/status", async (req,res)=>{
    noStore(res);
    const user = readSession(req);
    if (!user) return res.sendStatus(401);
    if (!enabled || !sameOrigin(req)) return res.json({configured:false});
    try {
      const c = connection(user, await listConnections(user));
      const base={configured:true,connected:Boolean(c),channel:c?.record.slug,...(c?{chatWrite:c.record.chatWrite===true,modBan:c.record.modBan===true,modDelete:c.record.modDelete===true}:{})};
      if(req.query.check==="1"&&c){
        const delivery=deliveryCounts.get(c.record.accountId);
        let subscription="unavailable";
        try{const access=TOKEN.test(c.record.accessToken||"")&&now()<c.record.expiresAt?c.record.accessToken:await monitorToken();subscription=await verifySubscription(c.record.accountId,c.record.subscriptionId,access);
        }catch{diagnostic("subscription_lookup_failed");}
        return res.json({...base,subscription,lastDelivery:delivery?new Date(delivery).toISOString():null});
      }
      return res.json(base);
    } catch { return res.status(502).json({error:"kick_status_unavailable"}); }
  });
  app.post("/api/kick/repair-chat",async(req,res)=>{
    noStore(res);
    const user=readSession(req);
    if(!user)return res.sendStatus(401);
    try{
      const c=connection(user,await listConnections(user));
      if(!c)return res.status(409).json({message:"Conecte a Kick em Conexões."});
      if(!sameOrigin(req)||req.get("origin")!==origin)return res.sendStatus(403);
      const rebuild=req.body?.rebuild===true;
      const result=await withGrant(user,channelUuid("kick",c.record.accountId),req,"chatWrite",async r=>{
        const headers=bearer(r.accessToken);
        const list=await request(API+"/events/subscriptions?"+new URLSearchParams({broadcaster_user_id:r.accountId}),{headers});
        if(!list.r.ok||!Array.isArray(list.body.data))throw new Error("Não foi possível consultar a inscrição na Kick.");
        const matches=list.body.data.filter(row=>matchesSubscription(row,r.accountId));
        let subscriptionId=matches[0]?.id;
        if(rebuild&&subscriptionId){
          for(const item of matches){const removed=await request(API+"/events/subscriptions?id="+encodeURIComponent(item.id),{method:"DELETE",headers});if(!removed.r.ok&&removed.r.status!==404)throw new Error("A Kick não confirmou a remoção da inscrição anterior.");}
          subscriptionId=null;
        }
        if(!subscriptionId){
          const created=await request(API+"/events/subscriptions",{method:"POST",headers:{...headers,"Content-Type":"application/json"},body:JSON.stringify({method:"webhook",events:[{name:CHAT_EVENT,version:1}]})});
          subscriptionId=created.body.data?.find?.(entry=>entry.name===CHAT_EVENT&&entry.version===1&&!entry.error)?.subscription_id;
          if(!created.r.ok||!ID.test(subscriptionId||""))throw new Error("A Kick não confirmou a inscrição. Confira se Ativar webhooks está ligado no painel Developer.");
          diagnostic("subscription_created");
        }
        const ciphertext=encrypt(pack("connection",{...r,subscriptionId}));
        if(ciphertext.length>7500)throw new Error("A inscrição excedeu o limite de configuração.");
        const saved=await saveConnection(user,c.row.id,label,r.accountId,ciphertext);
        if(!saved?.id)throw new Error("Não foi possível salvar a inscrição.");
        let subscription=await verifySubscription(r.accountId,subscriptionId,r.accessToken,true);
        if(subscription==="missing"){await new Promise(resolve=>setTimeout(resolve,750));subscription=await verifySubscription(r.accountId,subscriptionId,r.accessToken,true);}
        return {ok:true,subscription};
      });
      return res.json(result);
    }catch(error){return res.status(502).json({error:"kick_chat_repair_failed",message:error.message});}
  });
  app.delete("/api/kick/connection", async (req,res)=>{
    noStore(res);
    if (!enabled || !sameOrigin(req) || req.get("origin")!==origin) return res.sendStatus(403);
    const user = readSession(req);
    if (!user) return res.sendStatus(401);
    try {
      const c=connection(user,await listConnections(user));
      if (!c) return res.sendStatus(204);
      // Stop this app's one subscription before revoking its user grant.
      const removed=await request(API+"/events/subscriptions?id="+encodeURIComponent(c.record.subscriptionId),{
        method:"DELETE",headers:bearer(await monitorToken()),
      });
      if(!removed.r.ok && removed.r.status!==404) return res.status(502).json({error:"kick_unsubscribe_unconfirmed"});
      // Revoke the provider grant and remove only this authenticated user's binding.
      const { r }=await request(AUTH+"/revoke",{
        ...form({token:c.record.revokeToken}),
        headers:{"Content-Type":"application/x-www-form-urlencoded",
          Authorization:"Basic "+Buffer.from(client+":"+secret).toString("base64")},
      });
      if (!r.ok) return res.status(502).json({error:"kick_revoke_unconfirmed"});
      await deleteConnection(user,c.row.id);closeStreams(c.record.accountId);
      return res.sendStatus(204);
    } catch { return res.status(502).json({error:"kick_disconnect_failed"}); }
  });

  // The router is mounted before the application's JSON parser. Verify the exact bytes.
  function rawWebhook(req,res,next) {
    noStore(res);
    diagnostic("request_received");
    if(!enabled || !sameOrigin(req)){diagnostic("route_rejected");return res.sendStatus(404);}
    if(!req.is("application/json")){diagnostic("content_type_rejected");return res.sendStatus(415);}
    return next();
  }
  async function key() {
    if (pubkey && now()-pubkeyAt < 60_000) return pubkey;
    if (!keyRequest) keyRequest=(async()=>{
      try {
        const result=await request(API+"/public-key");
        if (!result.r.ok || typeof result.body.data?.public_key!=="string" || result.body.data.public_key.length>3500)
          throw new Error("key");
        const next=crypto.createPublicKey(result.body.data.public_key);
        if(next.asymmetricKeyType!=="rsa")throw new Error("key");
        pubkey=next;pubkeyAt=now();
        return pubkey;
      } finally { keyRequest=null; }
    })();
    return keyRequest;
  }
  const parseRaw=express.raw({type:"application/json",limit:"32kb",inflate:false});
  function rawBody(req,res,next){parseRaw(req,res,error=>{if(!error)return next();const status=error.status===413?413:error.status===415?415:400;diagnostic(status===413?"body_too_large":status===415?"content_encoding_rejected":"body_parse_rejected");return res.sendStatus(status);});}
  app.post(WEBHOOK, rawWebhook, rawBody, async (req,res)=>{
    try{
    const id=req.get("Kick-Event-Message-Id"), ts=req.get("Kick-Event-Message-Timestamp"), sig=req.get("Kick-Event-Signature");
    const t=Date.parse(ts||""), received=now();
    if(!id||!ts||!sig){diagnostic("required_header_missing");return res.sendStatus(400);}
    if (typeof id!=="string" || !ID.test(id) || !Buffer.isBuffer(req.body)){diagnostic("headers_or_body_rejected");return res.sendStatus(400);}
    if(!Number.isFinite(t)||Math.abs(received-t)>WINDOW_MS){diagnostic("timestamp_rejected");return res.sendStatus(400);}
    if(typeof sig!=="string"||sig.length>1024||!/^[A-Za-z0-9+/]+={0,2}$/.test(sig)){diagnostic("signature_format_rejected");return res.sendStatus(400);}
    try {
      const signed=Buffer.concat([Buffer.from(id+"."+ts+"."),req.body]);
      if (!crypto.verify("RSA-SHA256", signed, await key(), Buffer.from(sig,"base64"))){diagnostic("signature_rejected");return res.sendStatus(401);}
    } catch { diagnostic("key_unavailable");return res.sendStatus(503); }
    if (req.get("Kick-Event-Type")!==CHAT_EVENT || req.get("Kick-Event-Version")!=="1"){diagnostic("event_ignored_filter");return res.sendStatus(204);}
    let event;try{event=JSON.parse(req.body.toString("utf8"));}catch{diagnostic("payload_parse_rejected");return res.sendStatus(400);}
    const channelId=String(event?.broadcaster?.user_id||"");
    if (!DIGITS.test(channelId) || typeof event.message_id!=="string" || !ID.test(event.message_id) ||
        typeof event.content!=="string" || !event.sender || typeof event.sender!=="object"){diagnostic("payload_rejected");return res.sendStatus(400);}
    // Retain only a short bounded window of text and display names, never tokens or raw deliveries.
    if (seen.has(id)){diagnostic("event_ignored_duplicate");return res.sendStatus(204);}
    const history=histories.get(channelId)||new Map();
    if(history.has(event.message_id)){diagnostic("event_ignored_duplicate_message");return res.sendStatus(204);}
    // Verify the current broadcast before retaining a signed chat delivery.
    // The provider status cache coalesces calls; offline messages are ignored.
    let broadcast;
    try{broadcast=await live({provider_id:channelId,login:""});}catch{diagnostic("live_status_unavailable");return res.sendStatus(503);}
    const started=Date.parse(broadcast.startedAt||"");
    const eventTime=Number.isFinite(Date.parse(event.created_at||""))?Date.parse(event.created_at):t;
    if(broadcast.status!=="live"||!broadcast.streamId||!Number.isFinite(started)||eventTime<started){diagnostic("event_ignored_not_current_live");return res.sendStatus(204);}
    seen.set(id, received);trim(seen,5000,WINDOW_MS,received);
    const currentHistory=histories.get(channelId)||new Map();
    if(currentHistory.has(event.message_id))return res.sendStatus(204);
    currentHistory.set(event.message_id,{
      at:received,
      provider_message_id:event.message_id,
      author_name:event.sender.is_anonymous ? "Anônimo" : String(event.sender.username||"Usuário").slice(0,100),
      author_platform_id:!event.sender.is_anonymous&&DIGITS.test(String(event.sender.user_id||""))?String(event.sender.user_id):"",
      content:event.content.slice(0,2048),
      platform:"kick", kind:"chat",
      received_at:new Date(eventTime).toISOString(),
    });
    trim(currentHistory,HISTORY_LIMIT,HISTORY_MS,received,row=>row.at);
    histories.delete(channelId);histories.set(channelId,currentHistory);
    while(histories.size>64) histories.delete(histories.keys().next().value);
    deliveryCounts.delete(channelId);deliveryCounts.set(channelId,received);
    while(deliveryCounts.size>64)deliveryCounts.delete(deliveryCounts.keys().next().value);
    diagnostic("chat_delivered");
    const delivered=publish(channelId);diagnostic(delivered?"event_accepted_sse_forwarded":"event_accepted_no_sse_listener");
    return res.sendStatus(204);
    }catch{diagnostic("event_internal_error");if(!res.headersSent)return res.sendStatus(503);res.end();}
  });
  function messages(channelId) {
    const history=histories.get(String(channelId)),broadcast=liveCache.get(String(channelId))?.value;
    if (!history||broadcast?.status!=="live"||!broadcast.streamId) return [];
    trim(history,HISTORY_LIMIT,HISTORY_MS,now(),row=>row.at);
    return Array.from(history.values(),({at,...entry})=>entry);
  }
  function snapshot(id){const at=deliveryCounts.get(id),broadcast=liveCache.get(id)?.value;return {messages:messages(id),live:broadcast?.status==="live",streamId:broadcast?.streamId||"",startedAt:broadcast?.startedAt||"",lastDelivery:at?new Date(at).toISOString():null};}
  function writeSnapshot(listener,id){
    if(listener.res.writableEnded||listener.res.destroyed){listener.close();return false;}
    try{if(!listener.res.write("event: messages\ndata: "+JSON.stringify(snapshot(id))+"\n\n")){listener.close();return false;}return true;}
    catch{listener.close();return false;}
  }
  function publish(id){let count=0;for(const listener of listeners.get(String(id))||[])if(writeSnapshot(listener,String(id)))count++;return count;}
  function closeStreams(id){for(const listener of Array.from(listeners.get(String(id))||[]))listener.close();}
  app.get("/api/kick/chat/stream",async(req,res)=>{
    noStore(res);
    if(!enabled||!sameOrigin(req))return res.sendStatus(404);
    const user=readSession(req);if(!user)return res.sendStatus(401);
    try{
      const c=connection(user,await listConnections(user));
      const id=c?.record.accountId;
      if(!id||req.query.channelId!==channelUuid("kick",id))return res.sendStatus(403);
      await live({provider_id:id,login:c.record.login||""});
      const set=listeners.get(id)||new Set();
      if(set.size>=4||Array.from(listeners.values()).reduce((n,group)=>n+group.size,0)>=128)return res.status(429).set("Retry-After","15").end();
      res.status(200).set({"Content-Type":"text/event-stream; charset=utf-8","Cache-Control":"no-cache, no-transform","Connection":"keep-alive","X-Accel-Buffering":"no"});
      res.flushHeaders();
      let heartbeat,deadline,closed=false;
      const listener={res,close:()=>{
        if(closed)return;closed=true;clearInterval(heartbeat);clearTimeout(deadline);set.delete(listener);if(!set.size)listeners.delete(id);
        if(!res.writableEnded)res.end();diagnostic("stream_closed");
      }};
      set.add(listener);listeners.set(id,set);res.on("close",listener.close);
      // Automatic EventSource reconnection periodically revalidates Studio session and ownership.
      res.write("retry: 5000\n\n");writeSnapshot(listener,id);diagnostic("stream_open");
      if(closed)return;
      heartbeat=setInterval(()=>{void live({provider_id:id,login:c.record.login||""}).then(()=>{if(!res.write(": heartbeat\n\n"))listener.close();}).catch(()=>listener.close());},15000);
      deadline=setTimeout(listener.close,90000);heartbeat.unref();deadline.unref();
    }catch{if(!res.headersSent)return res.sendStatus(503);res.end();}
  });
  const scopeFor={chatWrite:"chat:write",modBan:"moderation:ban",modDelete:"moderation:chat_message:manage"};
  async function withGrant(user,channelId,req,permission,operation){
    if(!enabled||!sameOrigin(req)||req.get("origin")!==origin)throw new Error("Origem de ação inválida.");
    const previous=sendLocks.get(user.sub)||Promise.resolve();
    const work=previous.catch(()=>{}).then(async()=>{
      const c=connection(user,await listConnections(user));
      if(!c||channelUuid("kick",c.record.accountId)!==channelId)throw new Error("Canal Kick não pertence à sua conta.");
      const r=c.record;
      if(r[permission]!==true||!TOKEN.test(r.accessToken||""))throw new Error("Autorize novamente a Kick em Conexões para liberar esta ação.");
      if(now()+30000>=r.expiresAt){
        if(!r.refreshable)throw new Error("Autorize Kick novamente para renovar o acesso.");
        const fresh=await request(AUTH+"/token",form({grant_type:"refresh_token",client_id:client,client_secret:secret,refresh_token:r.revokeToken}));
        if(!fresh.r.ok||!TOKEN.test(fresh.body.access_token||""))throw new Error("Autorização Kick expirada. Reconecte em Conexões.");
        if(fresh.body.scope!==undefined){const scopes=String(fresh.body.scope).split(/[ ,]+/);for(const [key,scope] of Object.entries(scopeFor))r[key]=r[key]===true&&scopes.includes(scope);}
        r.accessToken=fresh.body.access_token;r.expiresAt=now()+Math.max(0,Number(fresh.body.expires_in)||300)*1000;
        if(TOKEN.test(fresh.body.refresh_token||""))r.revokeToken=fresh.body.refresh_token;
        const ciphertext=encrypt(pack("connection",r));
        if(ciphertext.length>7500)throw new Error("Não foi possível renovar a autorização da Kick.");
        const saved=await saveConnection(user,c.row.id,label,r.accountId,ciphertext);
        if(!saved?.id)throw new Error("Não foi possível salvar a renovação da Kick.");
        if(r[permission]!==true)throw new Error("Autorize novamente a permissão da Kick.");
      }
      return operation(r);
    });
    sendLocks.set(user.sub,work);
    try{return await work;}finally{if(sendLocks.get(user.sub)===work)sendLocks.delete(user.sub);}
  }
  async function send(user,channelId,message,req) {
    if(typeof message!=="string"||!message.trim()||Buffer.byteLength(message.trim(),"utf8")>2048||
      [...new Intl.Segmenter("pt",{granularity:"grapheme"}).segment(message.trim())].length>500)throw new Error("Mensagem Kick inválida.");
    return withGrant(user,channelId,req,"chatWrite",async r=>{
      const reply=await request(API+"/chat",{method:"POST",headers:{...bearer(r.accessToken),"Content-Type":"application/json"},
        body:JSON.stringify({broadcaster_user_id:Number(r.accountId),content:message.trim(),type:"user"})});
      if(!reply.r.ok||reply.body.data?.is_sent!==true)throw new Error(reply.r.status===401||reply.r.status===403?"Autorize novamente o envio no chat da Kick.":"A Kick não confirmou o envio. Confira o chat antes de repetir.");
      return {sent:true};
    });
  }
  async function removeChat(user,channelId,messageId,req){
    if(!ID.test(messageId))throw new Error("ID de mensagem inválido.");
    return withGrant(user,channelId,req,"modDelete",async r=>{
      // Kick's delete endpoint has no broadcaster argument; require this exact message
      // to have arrived via a verified webhook for the authenticated channel.
      const history=histories.get(r.accountId);
      if(!history?.has(messageId))throw new Error("A mensagem já não está no histórico recente do seu canal.");
      const reply=await request(API+"/chat/"+encodeURIComponent(messageId),{method:"DELETE",headers:bearer(r.accessToken)});
      if(!reply.r.ok)throw new Error("A Kick não confirmou a exclusão. Verifique as permissões.");
      history.delete(messageId);publish(r.accountId);return {deleted:true};
    });
  }
  async function moderate(user,channelId,target,action,duration,reason,req){
    if(!DIGITS.test(target)||!Number.isSafeInteger(Number(target))||!["ban","unban","timeout"].includes(action))throw new Error("Usuário ou ação Kick inválida.");
    return withGrant(user,channelId,req,"modBan",async r=>{
      const body={broadcaster_user_id:Number(r.accountId),user_id:Number(target)};
      if(action!=="unban"){body.reason=String(reason||"Moderado no Studio").slice(0,100);if(action==="timeout")body.duration=Math.min(10080,Math.max(1,Math.ceil((Number(duration)||600)/60)));}
      const reply=await request(API+"/moderation/bans",{method:action==="unban"?"DELETE":"POST",headers:{...bearer(r.accessToken),"Content-Type":"application/json"},body:JSON.stringify(body)});
      if(!reply.r.ok)throw new Error("A Kick recusou a ação. Confirme a permissão de moderação.");
      return {ok:true};
    });
  }
  async function resolveChannel(user,input){
    const c=connection(user,await listConnections(user));if(!c)throw new Error("Conecte a conta Kick antes de adicionar canais.");
    let raw=String(input||"").trim(),slug="",id="";
    if(/^\d+$/.test(raw))id=raw;
    else if(/^(https?:\/\/)?(www\.)?kick\.com\//i.test(raw)){const url=new URL(/^https?:/i.test(raw)?raw:"https://"+raw);if(!["kick.com","www.kick.com"].includes(url.hostname)||url.username||url.password)throw new Error("Use um link oficial da Kick.");slug=url.pathname.split("/").filter(Boolean)[0]||"";}
    else slug=raw.replace(/^@/,"");
    if(id===c.record.accountId||slug.toLowerCase()===c.record.slug.toLowerCase())return {id:c.record.accountId,login:c.record.slug,name:c.record.slug};
    if(!(DIGITS.test(id)||/^[a-z0-9_-]{1,25}$/i.test(slug)))throw new Error("Informe o nome ou o link do canal Kick.");
    const query=new URLSearchParams(id?{broadcaster_user_id:id}:{slug:slug.toLowerCase()});
    const reply=await request(API+"/channels?"+query,{headers:bearer(await monitorToken())});
    const found=reply.body.data?.find(row=>id?String(row.broadcaster_user_id)===id:String(row.slug).toLowerCase()===slug.toLowerCase());
    if(!reply.r.ok||!DIGITS.test(String(found?.broadcaster_user_id||""))||!SLUG.test(found?.slug||""))throw new Error("Canal Kick não encontrado pela API.");
    return {id:String(found.broadcaster_user_id),login:found.slug,name:found.slug};
  }
  async function monitorToken() {
    if(appToken && now()<appTokenUntil)return appToken;
    if(!tokenRequest)tokenRequest=(async()=>{
      try {
        const {r,body}=await request(AUTH+"/token",form({grant_type:"client_credentials",client_id:client,client_secret:secret}));
        if (!r.ok || typeof body.access_token!=="string" || !TOKEN.test(body.access_token)) throw new Error("kick_monitor_token");
        appToken=body.access_token;appTokenUntil=now()+Math.min(3600,Math.max(0,Number(body.expires_in)-60)||0)*1000;
        return appToken;
      } finally {tokenRequest=null;}
    })();
    return tokenRequest;
  }
  async function live(channel) {
    const id=String(channel.provider_id);
    const cached=liveCache.get(id);
    if(cached && now()-cached.at<20_000)return cached.value.status==="live"?{...cached.value,login:channel.login||cached.value.login}:cached.value;
    if(pendingLive.has(id)){const value=await pendingLive.get(id);return value.status==="live"?{...value,login:channel.login||value.login}:value;}
    const pending=(async()=>{
      const result=await request(API+"/users/livestreams?"+new URLSearchParams({user_id:id}), {headers:bearer(await monitorToken())});
      if (!result.r.ok || !Array.isArray(result.body.data)) throw new Error("kick_live_status_unavailable");
      if(result.body.data.some(row=>!DIGITS.test(String(row?.broadcaster_user?.id||""))))
        throw new Error("kick_live_status_unavailable");
      const match=result.body.data.find(row=>String(row.broadcaster_user.id)===id);
      const startedAt=match&&Number.isFinite(Date.parse(match.started_at||""))?match.started_at:"";
      const value=match ? {status:"live",login:channel.login,title:String(match.title||"").slice(0,250),imageUrl:typeof match.thumbnail==="string"?match.thumbnail.slice(0,2048):null,streamId:startedAt?String(match.id||startedAt):"",startedAt} : {status:"offline"};
      const previous=liveCache.get(id)?.value;
      if(value.status!=="live"||!value.streamId||previous?.streamId!==value.streamId){histories.delete(id);deliveryCounts.delete(id);}
      liveCache.set(id,{at:now(),value});trim(liveCache,128,60000,now(),row=>row.at);
      if(previous?.streamId!==value.streamId||previous?.status!==value.status)publish(id);
      return value;
    })();
    pendingLive.set(id,pending);
    try{return await pending;}finally{pendingLive.delete(id);}
  }
  return { enabled, isStoredRow, channel, messages, live, send, removeChat, moderate, resolveChannel };
}

function trim(map, limit, age, time, created = value=>value) {
  for (const [id,value] of map) { if(time-created(value)>age)map.delete(id); else break; }
  while (map.size>limit) map.delete(map.keys().next().value);
}

module.exports = { installKickDeck, CALLBACK, WEBHOOK };
