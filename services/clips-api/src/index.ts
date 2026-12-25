import crypto from "node:crypto";
import path from "node:path";
import express, { type Request, type Response, type NextFunction } from "express";
import cors from "cors";
import helmet from "helmet";
import session from "express-session";
import connectPgSimple from "connect-pg-simple";
import { z } from "zod";
import { config, twitchConfigured, twitchConfigStatus } from "./config.js";
import { pool, initializeDatabase } from "./db.js";
import { authorizationUrl, authorize, connectionStatus, createClip, findClip, disconnectTwitch } from "./twitch.js";

declare module "express-session" {
  interface SessionData { userId?: number; oauthState?: string; oauthStartedAt?: number; studioReturnTo?: string; studioAuth?: { origin: string; nonce: string; direct?: boolean }; }
}
const app=express();
// Render termina HTTPS no proxy; confiar nele permite gravar o cookie Secure da sessão.
app.set("trust proxy",1);
const PgStore=connectPgSimple(session);
app.disable("x-powered-by");
app.use(helmet());
app.use(cors({origin:config.CORS_ORIGIN==="*" ? true : config.CORS_ORIGIN.split(",").map(v=>v.trim()),credentials:true}));
app.use(express.json({limit:"24kb"}));
// A rota administrativa não faz parte do produto público. Bloquear antes dos arquivos estáticos.
app.all(/^\/admin(?:\/.*)?$/i,(_req,res)=>{
  res.status(404).type("text").send("404 - Página não encontrada");
});
app.all(/^\/admin\.html$/i,(_req,res)=>{
  res.status(404).type("text").send("404 - Página não encontrada");
});
// Revalidate app shell and PWA entry assets so installed clients do not keep an
// obsolete login screen after a release. The service worker intentionally does
// not cache API responses or private application data.
app.use((req,res,next)=>{
  if (["/","/index.html","/sw.js","/manifest.webmanifest","/app.js"].includes(req.path)) {
    res.setHeader("Cache-Control","no-cache, must-revalidate");
  }
  next();
});
app.use(express.static(path.resolve("public")));
app.use(session({
  store:new PgStore({pool,createTableIfMissing:true,tableName:"user_sessions",ttl:7*24*60*60}),
  secret:config.SESSION_SECRET,
  resave:false,
  saveUninitialized:false,
  name:"bobclip.twitch.sid",
  cookie:{httpOnly:true,secure:config.NODE_ENV==="production",sameSite:"lax",maxAge:7*24*60*60*1000}
}));

function requireLogin(req:Request,res:Response,next:NextFunction){
  if(!req.session.userId) return res.status(401).json({error:"login_required",message:"Entre na sua conta para continuar."});
  next();
}
function digest(value:string){return crypto.createHash("sha256").update(value).digest("hex");}
function establishSession(req:Request,userId:number):Promise<void>{
  return new Promise((resolve,reject)=>{
    req.session.regenerate(error=>{
      if(error)return reject(error);
      req.session.userId=userId;
      resolve();
    });
  });
}
async function requireUserOrApiKey(req:Request,res:Response,next:NextFunction){
  if(req.session.userId){
    req.apiUserId=req.session.userId;
    return next();
  }
  return requireApiKey(req,res,next);
}
async function requireApiKey(req:Request,res:Response,next:NextFunction){
  try{
    const key=req.header("authorization")?.replace(/^Bearer\s+/i,"") ?? "";
    if(!key.startsWith("blc_")) return res.status(401).json({error:"invalid_api_key"});
    const result=await pool.query("SELECT id,user_id FROM api_keys WHERE key_hash=$1",[digest(key)]);
    if(!result.rowCount) return res.status(401).json({error:"invalid_api_key"});
    req.apiUserId=Number(result.rows[0].user_id);
    req.apiKeyId=Number(result.rows[0].id);
    await pool.query("UPDATE api_keys SET last_used_at=NOW() WHERE id=$1",[result.rows[0].id]);
    next();
  }catch(e){next(e);}
}
declare global { namespace Express { interface Request { apiUserId?:number; apiKeyId?:number; } } }
function requireUrlApiKey(req:Request,res:Response,next:NextFunction){
  const key=typeof req.query.key==="string" ? req.query.key : "";
  if(!key.startsWith("blc_")) return res.status(401).json({error:"invalid_api_key"});
  req.headers.authorization=`Bearer ${key}`;
  return requireApiKey(req,res,next);
}

// Nightbot e StreamElements recebem respostas HTTP 2xx em texto simples.
// Cada rota exclusiva identifica o bot pelo próprio caminho e devolve erros legíveis no chat.
async function authenticateChatApiKey(req:Request,res:Response,next:NextFunction,integration:string){
  res.setHeader("Cache-Control","no-store, no-cache, must-revalidate, proxy-revalidate");
  res.setHeader("Pragma","no-cache");
  res.setHeader("X-BobLost-Integration",integration);
  const key=typeof req.query.key==="string" ? req.query.key : "";
  console.info(JSON.stringify({event:"clip_command_request",integration}));
  if(!key.startsWith("blc_")){
    return res.status(200).type("text").send("BOB LOST CLIPS: chave API ausente ou inválida. Gere uma nova linha em Integrações.");
  }
  try{
    const result=await pool.query("SELECT id,user_id FROM api_keys WHERE key_hash=$1",[digest(key)]);
    if(!result.rowCount){
      console.warn(JSON.stringify({event:"clip_command_auth",integration,outcome:"invalid_api_key"}));
      return res.status(200).type("text").send("BOB LOST CLIPS: chave API inválida ou antiga. Gere uma nova linha em Integrações e atualize o comando.");
    }
    const keyId=Number(result.rows[0].id);
    req.apiUserId=Number(result.rows[0].user_id);
    void pool.query("UPDATE api_keys SET last_used_at=NOW() WHERE id=$1",[keyId])
      .catch(error=>console.error("[clip-command] api-key usage update failed"));
    next();
  }catch(error){
    console.error("[clip-command] api-key validation failed");
    return res.status(200).type("text").send("BOB LOST CLIPS: serviço temporariamente indisponível. Tente novamente em instantes.");
  }
}

function createChatApiKeyMiddleware(integration:string){
  return (req:Request,res:Response,next:NextFunction)=>authenticateChatApiKey(req,res,next,integration);
}
const requireNightbotChatApiKey=createChatApiKeyMiddleware("nightbot");
const requireStreamElementsChatApiKey=createChatApiKeyMiddleware("streamelements");

// Rota legada mantida para comandos antigos e para o Wizebot.
// Nas rotas exclusivas, a identificação vem do caminho e não pode ser sobrescrita por query string.
function requireChatApiKey(req:Request,res:Response,next:NextFunction){
  const raw=typeof req.query.integration==="string"?req.query.integration.toLowerCase():"unknown";
  const integration=["nightbot","streamelements","wizebot"].includes(raw)?raw:"unknown";
  return authenticateChatApiKey(req,res,next,integration);
}

function clipCommandErrorText(error:unknown){
  const err=error as {status?:number;code?:string;message?:string;name?:string;rateLimit?:{reset?:string|null;remaining?:string|null};twitchMessage?:string};
  const message=(err.message??"").toLowerCase();
  if(message.includes("conecte sua twitch")) return "BOB LOST CLIPS: conecte sua conta Twitch no painel antes de usar !clip.";
  if(err.status===401) return "BOB LOST CLIPS: conexão Twitch expirada ou sem autorização. Reconecte a Twitch no painel.";
  if(err.status===403) return "BOB LOST CLIPS: a Twitch bloqueou a criação. Verifique as permissões e se clips estão ativados no canal.";
  if(err.status===404||err.status===409||err.code==="CHANNEL_OFFLINE") return "BOB LOST CLIPS: o canal está offline. Use !clip durante uma live.";
  if(err.status===429) {
    const remaining=Number(err.rateLimit?.remaining);
    const reset=Number(err.rateLimit?.reset);
    const waitSeconds=Number.isFinite(reset)&&reset>0?Math.max(1,reset-Math.floor(Date.now()/1000)):0;
    const detail=(err.twitchMessage??"").slice(0,140);
    // Create Clip pode aplicar um limite próprio, mesmo com saldo no bucket geral.
    if(Number.isFinite(remaining)&&remaining>0) {
      return "BOB LOST CLIPS: limite específico de criação de clipes da Twitch atingido. Aguarde um pouco antes de tentar novamente"+(detail?" ("+detail+")":".");
    }
    return "BOB LOST CLIPS: limite geral da Twitch atingido"+(waitSeconds?" — tente novamente em "+waitSeconds+"s":" — aguarde um pouco")+(detail?" ("+detail+")":".");
  }
  if(err.status===400) return "BOB LOST CLIPS: a Twitch recusou os dados do clip. Tente um nome mais curto e sem caracteres incomuns.";
  if(err.status===504||err.code==="TWITCH_TIMEOUT"||message.includes("timeout")) return "BOB LOST CLIPS: a Twitch demorou para responder. Tente o comando novamente.";
  if(err.name==="TypeError"||message.includes("fetch failed")||message.includes("network")) return "BOB LOST CLIPS: não foi possível alcançar a Twitch agora. Tente novamente em instantes.";
  return "BOB LOST CLIPS: não foi possível criar o clip agora. A equipe técnica registrou o erro; tente novamente.";
}


app.get("/",(_req,res)=>res.sendFile(path.resolve("public/index.html")));
app.get("/health",(_req,res)=>res.json({status:"ok",time:new Date().toISOString(),integrations:{twitch:{configured:twitchConfigured,...twitchConfigStatus,environmentKeys:Object.keys(process.env).filter(key=>key.toUpperCase().includes("TWITCH")).sort()}}}));
app.get("/docs",(_req,res)=>res.type("text").send([
 "POST /api/logout",
 "GET /api/me","GET /auth/twitch (Twitch OAuth login and automatic account creation)","GET /auth/twitch/callback (Twitch identity mapping)",
 "GET /studio-authorize.html (dedicated Studio authorization)","POST /api/studio/authorize (login required; dedicated key shown once)",
 "GET /api/studio/management (Studio API key required)","POST /api/studio/management/revoke (revoke the dedicated Studio key)",
 "GET /api/auth/status (login required)","DELETE /api/auth/twitch",
 "POST /api/keys { label? } (login required; key shown once)","GET /api/keys","DELETE /api/keys/:id",
 "POST /api/clips (Bearer API_KEY; { hasDelay? })","GET /api/clips/nightbot?key=API_KEY (URL fetch exclusivo do Nightbot)", "GET /api/clips/streamelements?key=API_KEY (customapi exclusivo do StreamElements)", "GET /api/clips/wizebot?key=API_KEY (urlcall exclusivo do WizeBot)", "POST /api/clips/wizebot?key=API_KEY (resposta JSON para adv_urlcall)", "GET /api/clips/create?key=API_KEY (rota legada em texto)", "POST /api/clips/create?key=API_KEY (compatibilidade WizeBot)","GET /api/clips (Bearer API_KEY)","GET /api/clips/:id (Bearer API_KEY)"
].join("\n")));

app.post("/api/register",(_req,res)=>res.status(410).json({error:"auth_method_changed",message:"O Bob Lost Clips agora usa exclusivamente o login com Twitch."}));
app.post("/api/login",(_req,res)=>res.status(410).json({error:"auth_method_changed",message:"O Bob Lost Clips agora usa exclusivamente o login com Twitch."}));

app.post("/api/logout",(req,res)=>req.session.destroy(err=>{if(err)return res.status(500).json({error:"logout_failed"});res.clearCookie("bobclip.sid");res.json({ok:true});}));
app.get("/api/me",requireLogin,async(req,res,next)=>{
 try{const r=await pool.query("SELECT u.id,u.email,u.created_at,u.locale,u.country_code,ta.login AS twitch_login,ta.twitch_user_id FROM users u LEFT JOIN twitch_accounts ta ON ta.user_id=u.id WHERE u.id=$1",[req.session.userId]);res.json({user:r.rows[0]??null});}catch(e){next(e);}
});
const localeSchema=z.enum(["pt-BR","en","es","zh-CN","zh-TW","fr","de","it","ja","ko","ru","ar","hi"]);
app.put("/api/preferences",requireLogin,async(req,res,next)=>{
 try{
  const parsed=z.object({locale:localeSchema}).strict().safeParse(req.body);
  if(!parsed.success)return res.status(400).json({error:"invalid_locale"});
  const country=String(req.header("cf-ipcountry")??"").toUpperCase().slice(0,2)||null;
  const saved=await pool.query("UPDATE users SET locale=$1,country_code=COALESCE($2,country_code) WHERE id=$3 RETURNING locale,country_code",[parsed.data.locale,country,req.session.userId]);
  res.json({preferences:saved.rows[0]});
 }catch(e){next(e);}
});

app.get("/auth/twitch",(_req,res,next)=>{
 try{
  if(!twitchConfigured) return res.status(503).json({error:"twitch_not_configured"});
  const state=crypto.randomBytes(32).toString("hex");
  _req.session.oauthState=state;_req.session.oauthStartedAt=Date.now();
  const returnTo=typeof _req.query.return_to==="string"?_req.query.return_to:"";
  if(returnTo){try{const target=new URL(returnTo,"https://bob-lost-studio.onrender.com");if(target.origin==="https://bob-lost-studio.onrender.com"&&target.pathname.startsWith("/studio/"))_req.session.studioReturnTo=target.pathname+target.search;}catch{}}
  const studioOrigin=typeof _req.query.studio_origin==="string"?_req.query.studio_origin:"";
  const studioNonce=typeof _req.query.nonce==="string"?_req.query.nonce:"";
  if(["https://bob-lost-studio.onrender.com","https://bob-lost-studio-staging.onrender.com"].includes(studioOrigin)&&/^[A-Za-z0-9_-]{20,80}$/.test(studioNonce))_req.session.studioAuth={origin:studioOrigin,nonce:studioNonce,direct:_req.query.studio_direct==="1"};
  _req.session.save(err=>{if(err)return next(err);res.redirect(authorizationUrl(state));});
 }catch(e){next(e);}
});
app.get("/auth/twitch/callback",async(req,res,next)=>{
 try{
  if(req.query.error){
   const studioAuth=req.session.studioAuth;delete req.session.studioAuth;
   if(studioAuth)return req.session.save(error=>{if(error)return next(error);if(studioAuth.direct)return res.redirect(studioAuth.origin+"/auth/clips/callback?"+new URLSearchParams({nonce:studioAuth.nonce,error:"denied"}).toString());res.redirect("/studio-authorize.html?"+new URLSearchParams({origin:studioAuth.origin,nonce:studioAuth.nonce,error:"denied"}).toString());});
   return res.status(400).json({error:"authorization_denied",detail:req.query.error_description??req.query.error});
  }
  const state=String(req.query.state??"");
  if(!req.session.oauthState || (state.length!==req.session.oauthState.length || !crypto.timingSafeEqual(Buffer.from(state),Buffer.from(req.session.oauthState))) || Date.now()-(req.session.oauthStartedAt??0)>600000)
   return res.status(400).json({error:"invalid_state",message:"A autorização expirou. Inicie o login com Twitch novamente."});
  const code=String(req.query.code??"");
  if(!code)return res.status(400).json({error:"missing_code"});
  const user=await authorize(code);
  const studioReturnTo=req.session.studioReturnTo;
  const studioAuth=req.session.studioAuth;
  delete req.session.oauthState;delete req.session.oauthStartedAt;delete req.session.studioReturnTo;delete req.session.studioAuth;
  await establishSession(req,user.userId);
  if(studioAuth)req.session.studioAuth=studioAuth;
  req.session.save(async error=>{if(error)return next(error);if(studioAuth){if(studioAuth.direct){try{const result=await createStudioApiKeyForUser(user.userId),ticket=crypto.randomBytes(32).toString("hex");studioAuthTickets.set(ticket,{key:result.key,nonce:studioAuth.nonce,expiresAt:Date.now()+120000});return res.redirect(studioAuth.origin+"/auth/clips/callback?"+new URLSearchParams({nonce:studioAuth.nonce,ticket}).toString());}catch(failure){console.error("[CLIPS STUDIO AUTH] authorization failed");return res.redirect(studioAuth.origin+"/auth/clips/callback?"+new URLSearchParams({nonce:studioAuth.nonce,error:"key_creation_failed"}).toString());}}return res.redirect("/studio-authorize.html?"+new URLSearchParams({origin:studioAuth.origin,nonce:studioAuth.nonce,ready:"1"}).toString());}res.redirect(studioReturnTo?"https://bob-lost-studio.onrender.com"+studioReturnTo:"/?twitch=connected");});
 }catch(e){next(e);}
});
app.get("/api/auth/status",requireLogin,async(req,res,next)=>{try{res.json(await connectionStatus(req.session.userId!));}catch(e){next(e);}});
const studioIntegrationLabels:Record<string,string>={nightbot:"Integração Nightbot",streamelements:"Integração StreamElements",wizebot:"Integração Wizebot",generic:"API HTTP"};
const studioAuthTickets=new Map<string,{key:string;nonce:string;expiresAt:number}>();
app.get("/api/studio/management",requireApiKey,async(req,res,next)=>{try{const results=await Promise.all([pool.query("SELECT login,expires_at FROM twitch_accounts WHERE user_id=$1",[req.apiUserId]),pool.query("SELECT COUNT(*)::int AS total FROM clips WHERE user_id=$1",[req.apiUserId]),pool.query("SELECT id,label,key_prefix,created_at,last_used_at FROM api_keys WHERE user_id=$1 ORDER BY created_at DESC,id DESC",[req.apiUserId])]);res.setHeader("Cache-Control","no-store");res.json({twitch:results[0].rowCount?{connected:true,login:results[0].rows[0].login,expiresAt:results[0].rows[0].expires_at}:{connected:false},clipsCount:results[1].rows[0].total,keys:results[2].rows,currentKeyId:req.apiKeyId||null});}catch(error){next(error);}});
async function createStudioApiKeyForUser(userId:number){
 const client=await pool.connect();
 try{
  const twitch=await client.query("SELECT 1 FROM twitch_accounts WHERE user_id=$1",[userId]);
  if(!twitch.rowCount)throw Object.assign(new Error("Conecte sua conta Twitch antes de autorizar o Studio."),{status:409});
  const raw="blc_"+crypto.randomBytes(32).toString("hex");
  await client.query("BEGIN");
  await client.query("SELECT pg_advisory_xact_lock(hashtext($1))",[`bob-lost-clips:studio-key:${userId}`]);
  const previous=await client.query("SELECT id FROM api_keys WHERE user_id=$1 AND label='BOB LOST STUDIO' FOR UPDATE",[userId]);
  await client.query("DELETE FROM api_keys WHERE user_id=$1 AND label='BOB LOST STUDIO'",[userId]);
  const saved=await client.query("INSERT INTO api_keys(user_id,label,key_hash,key_prefix) VALUES($1,'BOB LOST STUDIO',$2,$3) RETURNING id,label,key_prefix,created_at",[userId,digest(raw),raw.slice(0,12)]);
  await client.query("COMMIT");
  return {key:raw,apiKey:saved.rows[0],replacedKeyId:previous.rows[0]?.id??null};
 }catch(error){await client.query("ROLLBACK").catch(()=>{});throw error;}finally{client.release();}
}
app.post("/api/studio/exchange",async(req,res)=>{
 res.setHeader("Cache-Control","no-store");const ticket=String(req.body?.ticket||""),nonce=String(req.body?.nonce||"");
 if(!/^[a-f0-9]{64}$/.test(ticket)||!/^[A-Za-z0-9_-]{20,80}$/.test(nonce))return res.status(400).json({error:"invalid_ticket"});
 const entry=studioAuthTickets.get(ticket);if(!entry||entry.expiresAt<Date.now()||entry.nonce!==nonce){studioAuthTickets.delete(ticket);return res.status(401).json({error:"ticket_expired"});}
 studioAuthTickets.delete(ticket);return res.json({key:entry.key});
});
app.post("/api/studio/authorize",requireLogin,async(req,res,next)=>{
 try{const result=await createStudioApiKeyForUser(req.session.userId!);res.setHeader("Cache-Control","no-store");res.status(201).json(result);}catch(error){next(error);}
});

app.post("/api/studio/management/keys/:integration/reset",requireApiKey,async(req,res,next)=>{
 const integration=String(req.params.integration||"").toLowerCase();
 if(!Object.prototype.hasOwnProperty.call(studioIntegrationLabels,integration))return res.status(400).json({error:"invalid_integration"});
 const label=studioIntegrationLabels[integration];
 const expected=req.body?.expectedKeyId;
 if(expected!==undefined&&expected!==null&&!(typeof expected==="string"&&/^[1-9][0-9]*$/.test(expected))&&!(typeof expected==="number"&&Number.isSafeInteger(expected)&&expected>0))return res.status(400).json({error:"invalid_key_id"});
 const client=await pool.connect();
 try{
  await client.query("BEGIN");
  // Serialize even the first creation, when there is no key row to lock.
  await client.query("SELECT id FROM users WHERE id=$1 FOR UPDATE",[req.apiUserId]);
  const previous=await client.query("SELECT id FROM api_keys WHERE user_id=$1 AND label=$2 ORDER BY created_at DESC,id DESC FOR UPDATE",[req.apiUserId,label]);
  const current=previous.rows[0]?.id??null;
  if(expected!==undefined&&String(expected)!==String(current)){
   await client.query("ROLLBACK");
   return res.status(409).json({error:"key_changed",message:"A chave já mudou. Atualize o painel antes de continuar."});
  }
  const raw="blc_"+crypto.randomBytes(32).toString("hex");
  await client.query("DELETE FROM api_keys WHERE user_id=$1 AND label=$2",[req.apiUserId,label]);
  const saved=await client.query("INSERT INTO api_keys(user_id,label,key_hash,key_prefix) VALUES($1,$2,$3,$4) RETURNING id,label,key_prefix,created_at",[req.apiUserId,label,digest(raw),raw.slice(0,12)]);
  await client.query("COMMIT");
  res.setHeader("Cache-Control","no-store");
  res.status(201).json({key:raw,apiKey:saved.rows[0],replacedKeyId:current,warning:"A chave anterior desta integração foi invalidada. Copie a nova chave agora."});
 }catch(error){await client.query("ROLLBACK").catch(()=>{});next(error);}
 finally{client.release();}
});
app.delete("/api/studio/management/keys/:id",requireApiKey,async(req,res,next)=>{try{const id=Number(req.params.id);if(!Number.isSafeInteger(id)||id<=0)return res.status(400).json({error:"invalid_key_id"});if(id===req.apiKeyId)return res.status(409).json({error:"active_management_key",message:"Esta é a chave usada pelo Studio. Salve outra chave antes de revogá-la."});const deleted=await pool.query("DELETE FROM api_keys WHERE id=$1 AND user_id=$2 RETURNING id",[id,req.apiUserId]);if(!deleted.rowCount)return res.status(404).json({error:"key_not_found"});res.json({revoked:true});}catch(error){next(error);}});
app.post("/api/studio/management/revoke",requireApiKey,async(req,res,next)=>{
 try{
  const deleted=await pool.query("DELETE FROM api_keys WHERE id=$1 AND user_id=$2 AND label='BOB LOST STUDIO' RETURNING id",[req.apiKeyId,req.apiUserId]);
  if(!deleted.rowCount)return res.status(403).json({error:"studio_key_not_revocable",message:"Esta credencial não foi criada pelo pareamento do BOB LOST STUDIO."});
  res.setHeader("Cache-Control","no-store");res.json({revoked:true});
 }catch(error){next(error);}
});

app.post("/api/studio/management/twitch/disconnect",requireApiKey,async(req,res,next)=>{try{await disconnectTwitch(req.apiUserId!);res.json({disconnected:true});}catch(error){next(error);}});
app.delete("/api/auth/twitch",requireLogin,async(req,res,next)=>{try{await disconnectTwitch(req.session.userId!);res.json({disconnected:true});}catch(e){next(e);}});

app.post("/api/keys",requireLogin,async(req,res,next)=>{
 try{
  const parsed=z.object({label:z.string().trim().min(1).max(60).optional()}).strict().safeParse(req.body??{});
  if(!parsed.success)return res.status(400).json({error:"validation_error",details:parsed.error.flatten()});
  const raw="blc_"+crypto.randomBytes(32).toString("hex");
  const saved=await pool.query("INSERT INTO api_keys(user_id,label,key_hash,key_prefix) VALUES($1,$2,$3,$4) RETURNING id,label,key_prefix,created_at",
   [req.session.userId,parsed.data.label??"Minha API",digest(raw),raw.slice(0,12)]);
  res.status(201).json({key:raw,apiKey:saved.rows[0],warning:"Copie esta chave agora. Ela não poderá ser exibida novamente."});
 }catch(e){next(e);}
});
app.post("/api/keys/reset",requireLogin,async(req,res,next)=>{
 const client=await pool.connect();
 try{
  const parsed=z.object({label:z.string().trim().min(1).max(60),expectedKeyId:z.string().regex(/^[1-9][0-9]*$/).nullable().optional()}).strict().safeParse(req.body??{});
  if(!parsed.success)return res.status(400).json({error:"validation_error",details:parsed.error.flatten()});
  const raw="blc_"+crypto.randomBytes(32).toString("hex");
  await client.query("BEGIN");
  await client.query("SELECT id FROM users WHERE id=$1 FOR UPDATE",[req.session.userId]);
  const previous=await client.query("SELECT id FROM api_keys WHERE user_id=$1 AND label=$2 ORDER BY created_at DESC,id DESC FOR UPDATE",[req.session.userId,parsed.data.label]);
  const expected=parsed.data.expectedKeyId;
  if(expected!==undefined && expected!==(previous.rows[0]?.id??null)){
    await client.query("ROLLBACK");
    return res.status(409).json({error:"key_changed",message:"A chave já mudou. Atualize o painel antes de continuar."});
  }
  await client.query("DELETE FROM api_keys WHERE user_id=$1 AND label=$2",[req.session.userId,parsed.data.label]);
  const saved=await client.query("INSERT INTO api_keys(user_id,label,key_hash,key_prefix) VALUES($1,$2,$3,$4) RETURNING id,label,key_prefix,created_at",
   [req.session.userId,parsed.data.label,digest(raw),raw.slice(0,12)]);
  await client.query("COMMIT");
  res.setHeader("Cache-Control","no-store");
  res.status(201).json({key:raw,apiKey:saved.rows[0],warning:"A chave anterior desta integração foi invalidada. Copie a nova chave agora."});
 }catch(e){await client.query("ROLLBACK").catch(()=>{});next(e);}
 finally{client.release();}
});

app.get("/api/keys",requireLogin,async(req,res,next)=>{
 try{const r=await pool.query("SELECT id,label,key_prefix,created_at,last_used_at FROM api_keys WHERE user_id=$1 ORDER BY created_at DESC,id DESC",[req.session.userId]);res.json({keys:r.rows});}catch(e){next(e);}
});
app.delete("/api/keys/:id",requireLogin,async(req,res,next)=>{
 try{const r=await pool.query("DELETE FROM api_keys WHERE id=$1 AND user_id=$2 RETURNING id",[req.params.id,req.session.userId]);if(!r.rowCount)return res.status(404).json({error:"key_not_found"});res.json({revoked:true});}catch(e){next(e);}
});

const clipSchema=z.object({hasDelay:z.boolean().optional(),name:z.string().trim().max(100).optional()}).strict();
app.post("/api/clips",requireApiKey,async(req,res,next)=>{
 try{
  const parsed=clipSchema.safeParse(req.body??{});
  if(!parsed.success)return res.status(400).json({error:"validation_error",details:parsed.error.flatten()});
  const result=await createClip(req.apiUserId!,parsed.data.hasDelay??false,parsed.data.name);
  const clip=result.data[0]??null;
  if(!clip)return res.status(409).json({status:"not_created",message:"A Twitch não retornou um ID de clip. Confirme se o canal está ao vivo e tente novamente."});
  return res.status(202).json({status:"processing",clip,message:"Clip solicitado. A Twitch pode levar alguns instantes para disponibilizar o vídeo."});
 }catch(e){next(e);}
});

async function wizebotPostHandler(req:Request,res:Response){
 try{
  const result=await createClip(req.apiUserId!,false,typeof req.query.name==="string"?req.query.name:undefined,10_000);
  const clip=result.data[0]??null;
  if(!clip)return res.status(200).json({status:"KO",text_to_return:"BOB LOST CLIPS: não foi possível criar o clip. Confirme se a live está ativa."});
  const name=String(clip.display_name||"Clip da live").replace(/[\\r\\n]+/g," ").trim();
  console.info(JSON.stringify({event:"clip_command",integration:"wizebot",outcome:"created",transport:"POST"}));
  return res.status(200).json({status:"OK",text_to_return:"🎬 BOB LOST CLIPS | Clip capturado: "+name+" | https://clips.twitch.tv/"+clip.id});
 }catch(error){
  const err=error as {status?:number;code?:string;twitchMessage?:string;rateLimit?:{reset?:string|null;remaining?:string|null}};
  console.error(JSON.stringify({event:"clip_command",integration:"wizebot",outcome:"failed",status:typeof err.status==="number"?err.status:500,transport:"POST"}));
  return res.status(200).json({status:"KO",text_to_return:clipCommandErrorText(error)});
 }
}
app.post("/api/clips/create",requireUrlApiKey,wizebotPostHandler);
app.post("/api/clips/wizebot",requireUrlApiKey,wizebotPostHandler);

function createChatClipHandler(integration:string,timeoutMs:number){
 return async(req:Request,res:Response)=>{
  const startedAt=Date.now();
  const userId=req.apiUserId!;
  try{
   const result=await createClip(userId,false,typeof req.query.name==="string"?req.query.name:undefined,timeoutMs);
   const clip=result.data[0]??null;
   if(!clip){
    console.warn(JSON.stringify({event:"clip_command",integration,outcome:"not_created",durationMs:Date.now()-startedAt}));
    return res.status(200).type("text").send("BOB LOST CLIPS: a Twitch não retornou o clip. Confirme se a live está ativa e tente novamente.");
   }
   console.info(JSON.stringify({event:"clip_command",integration,outcome:"created",durationMs:Date.now()-startedAt}));
   return res.status(200).type("text").send("🎬 Clip criado com sucesso: https://clips.twitch.tv/"+clip.id);
  }catch(error){
   const err=error as {status?:number;code?:string;twitchMessage?:string;rateLimit?:{reset?:string|null;remaining?:string|null}};
   console.error(JSON.stringify({event:"clip_command",integration,outcome:"failed",status:typeof err.status==="number"?err.status:500,durationMs:Date.now()-startedAt}));
   return res.status(200).type("text").send(clipCommandErrorText(error));
  }
 };
}

function legacyChatClipHandler(req:Request,res:Response){
 const raw=typeof req.query.integration==="string"?req.query.integration.toLowerCase():"unknown";
 const integration=["nightbot","streamelements","wizebot"].includes(raw)?raw:"unknown";
 const timeoutMs=integration==="streamelements"?11_500:integration==="nightbot"?7_500:10_000;
 return createChatClipHandler(integration,timeoutMs)(req,res);
}

// Rotas independentes: cada bot tem autenticação, identificação e prazo próprios.
// A query string integration é ignorada nestes dois caminhos.
app.get("/api/clips/nightbot",requireNightbotChatApiKey,createChatClipHandler("nightbot",7_500));
app.get("/api/clips/streamelements",requireStreamElementsChatApiKey,createChatClipHandler("streamelements",11_500));
app.get("/api/clips/wizebot",createChatApiKeyMiddleware("wizebot"),createChatClipHandler("wizebot",10_000));

// Compatibilidade com comandos antigos que ainda usam a rota legada.
app.get("/api/clips/create",requireChatApiKey,legacyChatClipHandler);

app.get("/api/clips",requireUserOrApiKey,async(req,res,next)=>{
 try{const r=await pool.query("SELECT twitch_clip_id,edit_url,display_name,created_at FROM clips WHERE user_id=$1 ORDER BY created_at DESC LIMIT 100",[req.apiUserId]);res.json({clips:r.rows});}catch(e){next(e);}
});
app.get("/api/clips/:id",requireUserOrApiKey,async(req,res,next)=>{
 try{const result=await findClip(req.apiUserId!,req.params.id);res.json({ready:result.data.length>0,clips:result.data});}catch(e){next(e);}
});
app.use((error:unknown,_req:Request,res:Response,_next:NextFunction)=>{
 const err=error as {message?:string;status?:number};
 res.status(err.status&&err.status>=400&&err.status<600?err.status:500).json({error:"request_failed",message:err.message??"Erro interno."});
});

initializeDatabase().then(()=>{
 app.listen(config.PORT,config.HOST,()=>console.log(`Bob Lost Clip em http://${config.HOST}:${config.PORT}`));
}).catch(error=>{console.error("Falha ao iniciar banco de dados");process.exit(1);});
