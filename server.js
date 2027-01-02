const express=require("express");
const http=require("http");
const path=require("path");
const WebSocket=require("ws");
const {WebSocketServer}=WebSocket;
const crypto=require("crypto");
const {OAuth2Client}=require("google-auth-library");
const app=express();
const server=http.createServer(app);
const wss=new WebSocketServer({noServer:true,maxPayload:5*1024*1024});
const PORT=process.env.PORT||10000;
const PUBLIC_DIR=path.join(__dirname,"public");
const {resolveStudioEnvironment,blockedStagePath}=require("./studio-environment");
const studioEnvironment=resolveStudioEnvironment(process.env);
// Stage-only aliases are explicit and validated above; main/production keeps its existing env and fallbacks.
if(studioEnvironment.staging)Object.assign(process.env,studioEnvironment.aliases);
const SUPABASE_SYNC_URL=studioEnvironment.sync;
const {productionRollout,createLiveAccess}=require("./server/live-production-rollout");
const liveRollout=productionRollout(process.env,SUPABASE_SYNC_URL);
app.disable("x-powered-by");
app.set("trust proxy",1);
const {installKickDeck,WEBHOOK:KICK_WEBHOOK}=require("./server/kick-deck");
const studioJson=express.json({limit:"1mb"});
app.use((req,res,next)=>req.method==="POST" && [KICK_WEBHOOK,"/privacy/request","/admin/privacy-requests"].includes(req.path.toLowerCase().replace(/\/$/,""))
 ? next() : studioJson(req,res,next));
app.use((req,res,next)=>{res.setHeader("X-Content-Type-Options","nosniff");res.setHeader("Referrer-Policy","strict-origin-when-cross-origin");res.setHeader("Permissions-Policy","camera=(self), microphone=(self), geolocation=()");next();});
app.get(["/health","/healthz"],(_req,res)=>res.status(200).type("text").send("ok"));
if(studioEnvironment.staging)app.use((req,res,next)=>{
 if(!req.secure||req.get("host")!==new URL(studioEnvironment.origin).host)return res.sendStatus(403);
 if(blockedStagePath(req.path)||(req.method==="POST"&&/^\/api\/connections\/?$/i.test(req.path)&&String(req.body?.kind||"").toLowerCase()==="clips"))return res.set("Cache-Control","no-store").sendStatus(404);
 return next();
});

const {getVerifiedAndroidUpdate}=require("./server/android-update");
const {projectSceneLayerFields}=require("./server/scene-layer-fields");
const {renderStudioDocument}=require("./server/studio-console");
const {updateDeckFacecam}=require("./server/deck-facecam");
const {preserveGlobalCamera}=require("./server/global-camera");
const {sceneVersions,applySceneEdit}=require("./server/scene-edit");
const {platformPreviewImage}=require("./server/platform-preview-image");
const androidUpdate=getVerifiedAndroidUpdate(process.env);
app.get("/api/android-update",(req,res)=>{
 res.set("Cache-Control","no-store");
 if(!req.secure||req.get("host")!=="bob-lost-studio.onrender.com")return res.sendStatus(404);
 if(!androidUpdate||!readStudioSession(req))return res.status(204).end();
 return res.json(androidUpdate);
});
// Read-only release verification; publishes only the same metadata offered to the app.
app.get("/api/android-update/status",(req,res)=>{
 res.set("Cache-Control","no-store");
 if(!req.secure||req.get("host")!=="bob-lost-studio.onrender.com")return res.sendStatus(404);
 if(!androidUpdate)return res.status(204).end();
 return res.json(androidUpdate);
});
// Only enabled for a verified repair package when login itself needs updating.
app.get("/api/android-update/login",(req,res)=>{
 res.set("Cache-Control","no-store");
 if(!req.secure||req.get("host")!=="bob-lost-studio.onrender.com")return res.sendStatus(404);
 if(!androidUpdate||process.env.BLS_STUDIO_ANDROID_RELEASE_LOGIN_NOTICE!=="1")return res.status(204).end();
 return res.json(androidUpdate);
});
app.use(async(req,res,next)=>{const ownerPages=["/admin.html","/admin-support.html"];const protectedPath=req.path==="/"||req.path==="/index.html"||req.path==="/admin/support"||req.path==="/support"||req.path==="/support.html"||req.path==="/welcome"||req.path==="/welcome.html"||ownerPages.includes(req.path)||/^\/studio\/[a-zA-Z0-9_-]{4,80}$/.test(req.path);if(!protectedPath)return next();const user=readStudioSession(req);if(!user)return res.redirect(302,"/login?next="+encodeURIComponent(req.originalUrl||"/"));if(req.path==="/"||req.path==="/index.html"||req.path.startsWith("/studio/")){if(req.path==="/index.html")return res.redirect(302,"/");return next();}try{const check=await callSyncFunction({action:"validate-session"},user.sid);if(check.valid!==true){res.clearCookie(GOOGLE_SESSION_COOKIE,{httpOnly:true,secure:true,sameSite:"lax",path:"/"});return res.redirect(302,"/login?next="+encodeURIComponent(req.originalUrl||"/"));}if(ownerPages.includes(req.path)&&check.role!=="owner")return res.status(404).type("text").send("Página não encontrada.");}catch(error){console.error("[AUTH] request validation failed");return res.status(503).type("text").send("Não foi possível validar sua sessão. Tente novamente.");}if(req.path==="/index.html")return res.redirect(302,"/");if(req.path==="/support.html")return res.redirect(302,"/support");if(req.path==="/welcome.html")return res.redirect(302,"/welcome");if(req.path==="/admin-support.html")return res.redirect(302,"/admin/support");next();});
const registerPrivacyPage=require("./server/privacy-page");
const privacySupportReady=process.env.BLS_PRIVACY_SUPPORT_READY==="1";
const privacyContactReady=Boolean(registerPrivacyPage.privacyConfiguration(process.env.BLS_PRIVACY_CONTACT,process.env.BLS_PRIVACY_CONTROLLER_NAME));
const privacyQueueReady=privacySupportReady&&privacyContactReady&&require("./server/privacy-intake-queue").registerConfiguredPrivacyQueue(app,{syncUrl:SUPABASE_SYNC_URL,readStudioSession,validateSession:sid=>callSyncFunction({action:"validate-session"},sid)});
registerPrivacyPage(app,process.env.BLS_PRIVACY_CONTACT,{controllerName:process.env.BLS_PRIVACY_CONTROLLER_NAME,supportReady:privacySupportReady,queueReady:privacyQueueReady});
require("./server/privacy-export")(app,{enabled:process.env.BLS_PRIVACY_EXPORT_ENABLED==="1",readStudioSession,callSyncFunction});
app.use(express.static(PUBLIC_DIR,{etag:true,maxAge:"1h",index:false,setHeaders:(res,filePath)=>{if(/\.(?:html|js|css)$/.test(filePath)||filePath.endsWith("/sw.js")||filePath.endsWith("/pwa-update.js"))res.setHeader("Cache-Control","no-cache, must-revalidate");}}));
app.get("/login",(_req,res)=>res.sendFile(path.join(PUBLIC_DIR,"login.html")));
app.get("/welcome",(req,res)=>{if(!readStudioSession(req))return res.redirect(302,"/login?next=/welcome");return res.sendFile(path.join(PUBLIC_DIR,"welcome.html"));});

const GOOGLE_REDIRECT_URI=process.env.GOOGLE_REDIRECT_URI||"https://bob-lost-studio.onrender.com/auth/google/callback";
const GOOGLE_SESSION_COOKIE="bob_studio_session";
const GOOGLE_TX_COOKIE_PREFIX="bob_google_oauth_tx_";
const GOOGLE_OAUTH_TTL_MS=15*60*1000;
const googleOAuth=new OAuth2Client(process.env.GOOGLE_CLIENT_ID,process.env.GOOGLE_CLIENT_SECRET,GOOGLE_REDIRECT_URI);
function cookieValue(req,name){
 const raw=String(req.headers.cookie||"");
 for(const part of raw.split(";")){const item=part.trim();const at=item.indexOf("=");if(at>0&&item.slice(0,at)===name){try{return decodeURIComponent(item.slice(at+1));}catch{return "";}}}
 return "";
}
function googleTransactionCookieName(id){return GOOGLE_TX_COOKIE_PREFIX+id;}
function googleTransactionCookieOptions(){return {httpOnly:true,secure:true,sameSite:"lax",path:"/auth/google",maxAge:GOOGLE_OAUTH_TTL_MS};}
function clearGoogleTransactionCookie(res,id){if(/^[A-Za-z0-9_-]{22}$/.test(String(id||"")))res.clearCookie(googleTransactionCookieName(id),{httpOnly:true,secure:true,sameSite:"lax",path:"/auth/google"});}

function safeEqual(a,b){
 const left=Buffer.from(String(a||"")),right=Buffer.from(String(b||""));
 return left.length===right.length&&crypto.timingSafeEqual(left,right);
}
function createStudioSession(user){
 const now=Math.floor(Date.now()/1000);
 const payload={sub:user.sub,email:user.email,name:user.name||"",picture:user.picture||"",sid:user.sid,role:user.role||"user",roomKey:user.roomKey||"",iat:now,exp:now+7*24*60*60};
 const encoded=Buffer.from(JSON.stringify(payload)).toString("base64url");
 const signature=crypto.createHmac("sha256",process.env.SESSION_SECRET).update(encoded).digest("base64url");
 return encoded+"."+signature;
}
// SESSION_SECRET must remain stable: it signs sessions and derives the AES-GCM key for stored connection credentials.
function connectionEncryptionKey(){
 const secret=process.env.SESSION_SECRET;
 if(!secret||secret.length<32)throw new Error("Connection encryption is not configured");
 return crypto.createHash("sha256").update("bob-lost-studio-connections-v1:"+secret).digest();
}
function encryptConnectionSecret(value){
 const iv=crypto.randomBytes(12),cipher=crypto.createCipheriv("aes-256-gcm",connectionEncryptionKey(),iv);
 const encrypted=Buffer.concat([cipher.update(String(value),"utf8"),cipher.final()]);
 return ["v1",iv.toString("base64url"),cipher.getAuthTag().toString("base64url"),encrypted.toString("base64url")].join(".");
}
function decryptConnectionSecret(value){
 if(!value)return "";
 const parts=String(value).split(".");
 if(parts.length!==4||parts[0]!=="v1")throw new Error("Stored connection secret has an unsupported format");
 const decipher=crypto.createDecipheriv("aes-256-gcm",connectionEncryptionKey(),Buffer.from(parts[1],"base64url"));
 decipher.setAuthTag(Buffer.from(parts[2],"base64url"));
 return Buffer.concat([decipher.update(Buffer.from(parts[3],"base64url")),decipher.final()]).toString("utf8");
}
function readStudioSession(req){
 try{
  const token=cookieValue(req,GOOGLE_SESSION_COOKIE),parts=token.split(".");
  if(parts.length!==2||!process.env.SESSION_SECRET)return null;
  const expected=crypto.createHmac("sha256",process.env.SESSION_SECRET).update(parts[0]).digest("base64url");
  if(!safeEqual(parts[1],expected))return null;
  const payload=JSON.parse(Buffer.from(parts[0],"base64url").toString("utf8"));
  if(!payload.sub||!payload.email||!payload.sid||!["owner","user"].includes(payload.role)||!Number.isFinite(payload.exp)||payload.exp<=Math.floor(Date.now()/1000))return null;
  if(studioEnvironment.staging&&!studioEnvironment.permitsSubject(payload.sub))return null;
  return payload;
 }catch{return null;}
}
const handoffKey=process.env.STUDIO_HANDOFF_SIGNING_KEY;
const handoffStore=!studioEnvironment.staging&&handoffKey?require("./native-handoff").remoteStore(handoffKey,fetch,studioEnvironment.handoff):undefined;
if(handoffStore)require("./native-handoff").check(handoffStore).then(
 ()=>console.log("[NATIVE AUTH] Shared store verified"),
 ()=>console.error("[NATIVE AUTH] Shared store verification failed")
);
const nativeAuth=studioEnvironment.staging?{flowFor:()=>null,finish:async()=>false}:require("./native-auth")(app,{store:handoffStore,cookieValue,readStudioSession,sessionCookie:GOOGLE_SESSION_COOKIE,kickEnabled:()=>kickDeck.enabled});
if(!studioEnvironment.staging)require("./server/android-google-login")(app,{env:process.env,cookieValue,authorize:authorizeGoogleStudio,verify:async(idToken,audience)=>(await googleOAuth.verifyIdToken({idToken,audience})).getPayload()});
app.get("/auth/google",(req,res)=>{
 res.set("Cache-Control","no-store");
 if(!process.env.GOOGLE_CLIENT_ID||!process.env.GOOGLE_CLIENT_SECRET||!process.env.SESSION_SECRET||process.env.SESSION_SECRET.length<32)return res.status(503).type("text").send("Login Google ainda não configurado no servidor.");
 const transactionId=crypto.randomBytes(16).toString("base64url");
 const state=transactionId+"."+crypto.randomBytes(32).toString("base64url");
 const codeVerifier=crypto.randomBytes(32).toString("base64url");
 const codeChallenge=crypto.createHash("sha256").update(codeVerifier).digest("base64url");
 const requestedNext=String(req.query.next||"/");
 const nativeGoogle=requestedNext==="/auth/native/google"&&nativeAuth.flowFor(req,"google");
 if(requestedNext==="/auth/native/google"&&!nativeGoogle)return googleRetry(res);
 const nextPath=nativeGoogle?"/":requestedNext.startsWith("/")&&!/[\\\x00-\x1f]/.test(requestedNext)&&!requestedNext.startsWith("//")&&!requestedNext.startsWith("/login")?requestedNext:"/";
 res.cookie(googleTransactionCookieName(transactionId),JSON.stringify({state,codeVerifier,nextPath,nativeBinding:nativeGoogle?cookieValue(req,"__Host-bls-browser"):"",createdAt:Date.now()}),googleTransactionCookieOptions());
 const params=new URLSearchParams({client_id:process.env.GOOGLE_CLIENT_ID,redirect_uri:GOOGLE_REDIRECT_URI,response_type:"code",scope:"openid email profile",state,code_challenge:codeChallenge,code_challenge_method:"S256",prompt:"select_account"});
 return res.redirect("https://accounts.google.com/o/oauth2/v2/auth?"+params.toString());
});
function googleRetry(res){
 return res.status(400).set("Referrer-Policy","no-referrer").type("html").send(
  '<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Entrar novamente • Bob Lost Studio</title>'+
  '<body style="font:17px system-ui;background:#091422;color:white;margin:8%"><h2>Bob Lost Studio</h2><p>Não foi possível validar a solicitação de login. Ela pode ter expirado.</p>'+
  '<p>Se estiver no aplicativo, volte a ele e toque em Entrar com Google.</p><a href="/auth/google" style="display:inline-block;padding:14px;background:#ffd568;border-radius:10px;color:#08132a">Tentar novamente no navegador</a></body></html>');
}
app.get("/auth/google/callback",async(req,res)=>{
 res.set("Cache-Control","no-store");
 const receivedState=String(req.query.state||""),code=String(req.query.code||"");
 const match=receivedState.match(/^([A-Za-z0-9_-]{22})\.([A-Za-z0-9_-]{43})$/);
 const transactionId=match?.[1]||"";
 const rawTransaction=transactionId?cookieValue(req,googleTransactionCookieName(transactionId)):"";
 clearGoogleTransactionCookie(res,transactionId);
 let transaction=null;if(rawTransaction){try{transaction=JSON.parse(rawTransaction);}catch{}}
 const failures=[];
 if(!receivedState)failures.push("state ausente");
 if(!rawTransaction)failures.push("cookie ausente");
 if(rawTransaction&&(!transaction||!safeEqual(receivedState,String(transaction.state||""))))failures.push("state divergente");
 if(!code&&!req.query.error)failures.push("code ausente");
 if(failures.length){console.warn("[GOOGLE OAUTH] callback validation failed:",failures.join(", "));return googleRetry(res);}
 if(typeof transaction.codeVerifier!=="string"||!transaction.codeVerifier||!Number.isFinite(transaction.createdAt)||transaction.createdAt>Date.now()||Date.now()-transaction.createdAt>GOOGLE_OAUTH_TTL_MS){console.warn("[GOOGLE OAUTH] callback validation failed: transação inválida ou expirada");return googleRetry(res);}
 if(req.query.error){
  if(transaction.nativeBinding && safeEqual(transaction.nativeBinding,cookieValue(req,"__Host-bls-browser")) && await nativeAuth.finish(req,res,"google","cancelled"))return;
  return res.status(400).type("text").send("A autenticação Google foi cancelada ou recusada.");
 }
 if(transaction.nativeBinding && (!safeEqual(transaction.nativeBinding,cookieValue(req,"__Host-bls-browser")) || !nativeAuth.flowFor(req,"google")))return googleRetry(res);
 const nextPath=typeof transaction.nextPath==="string"&&transaction.nextPath.startsWith("/")&&!/[\\\x00-\x1f]/.test(transaction.nextPath)&&!transaction.nextPath.startsWith("//")?transaction.nextPath:"/";
 if(!process.env.GOOGLE_CLIENT_ID||!process.env.GOOGLE_CLIENT_SECRET||!process.env.SESSION_SECRET||process.env.SESSION_SECRET.length<32)return res.status(503).type("text").send("Login Google ainda não configurado no servidor.");
 try{
  const {tokens}=await googleOAuth.getToken({code,codeVerifier:transaction.codeVerifier,redirect_uri:GOOGLE_REDIRECT_URI});
  if(!tokens.id_token)throw new Error("Google não retornou um ID token.");
  const ticket=await googleOAuth.verifyIdToken({idToken:tokens.id_token,audience:process.env.GOOGLE_CLIENT_ID});
  const identity=ticket.getPayload();
  if(!identity?.sub||!identity.email||identity.email_verified!==true)throw new Error("A conta Google não foi verificada.");
  const {session,destination}=await authorizeGoogleStudio(identity,tokens.id_token,nextPath);
  res.cookie(GOOGLE_SESSION_COOKIE,session,{httpOnly:true,secure:true,sameSite:"lax",path:"/",maxAge:7*24*60*60*1000});
  if(transaction.nativeBinding && safeEqual(transaction.nativeBinding,cookieValue(req,"__Host-bls-browser")) && await nativeAuth.finish(req,res,"google","connected",session))return;
  return res.redirect(destination);
 }catch(error){
  console.error("[GOOGLE OAUTH] callback failed");
  return res.status(401).type("text").send("Não foi possível concluir o login Google. Tente novamente.");
 }
});

async function authorizeGoogleStudio(identity,idToken,nextPath="/"){
  if(typeof studioEnvironment!=="undefined"&&studioEnvironment.staging&&!studioEnvironment.permitsSubject(identity.sub))throw new Error("Staging account not authorized");
  const account=await callSyncFunction({action:"create-session",idToken});
  if(typeof account.sessionToken!=="string"||!account.sessionToken)throw new Error("A conta não foi autorizada para o Studio.");
  let destination=nextPath.startsWith("/")&&!nextPath.startsWith("//")?nextPath:"/";
  let roomKey=destination.match(/^\/studio\/([a-zA-Z0-9_-]{4,80})(?:[/?#]|$)/)?.[1]||"";
  // Never persist or route to a room supplied by a stale/deep link until ownership is verified.
  if(roomKey){
   try{const authorized=await callSyncFunction({action:"authorize-room",roomKey},account.sessionToken);if(authorized.authorized!==true)throw new Error("Room authorization was not confirmed.");}
   catch{
    const owned=await callSyncFunction({action:"get-my-room-key"},account.sessionToken);
    if(owned.ciphertext){roomKey=decryptConnectionSecret(owned.ciphertext);destination="/studio/"+encodeURIComponent(roomKey);}
    else if(account.role!=="owner"){
     const proposedRoomKey=crypto.randomBytes(24).toString("base64url");
     const ensured=await callSyncFunction({action:"ensure-room",roomKey:proposedRoomKey,ciphertext:encryptConnectionSecret(proposedRoomKey)},account.sessionToken);
     roomKey=decryptConnectionSecret(ensured.ciphertext);destination="/studio/"+encodeURIComponent(roomKey);
    }else{roomKey="";destination="/welcome";}
   }
  }
  if(destination==="/"&&!roomKey){
   if(account.role!=="owner"){
    // Provision the room and its encrypted recovery key together. This is safe
    // when Google redirects/callbacks race for the same newly-created account.
    const proposedRoomKey=crypto.randomBytes(24).toString("base64url");
    const ensured=await callSyncFunction({action:"ensure-room",roomKey:proposedRoomKey,ciphertext:encryptConnectionSecret(proposedRoomKey)},account.sessionToken);
    if(typeof ensured.ciphertext==="string"&&ensured.ciphertext)roomKey=decryptConnectionSecret(ensured.ciphertext);
    if(!roomKey)throw new Error("Room provisioning did not return a recoverable key.");
   }else{
    const roomStatus=await callSyncFunction({action:"get-room-status"},account.sessionToken);
    if(!roomStatus.hasRoom&&account.role!=="owner"){
     const created=await callSyncFunction({action:"create-room"},account.sessionToken);
     roomKey=created.roomKey;
    }else{
     const stored=await callSyncFunction({action:"get-my-room-key"},account.sessionToken);
     if(stored.ciphertext)roomKey=decryptConnectionSecret(stored.ciphertext);
     else{
      // Legacy Studio used the fixed public slug; verify ownership before restoring it.
      const legacy=await callSyncFunction({action:"authorize-room",roomKey:"boblost-demo"},account.sessionToken);
      if(legacy.authorized===true)roomKey="boblost-demo";
     }
    }
   }
   destination=roomKey?"/studio/"+encodeURIComponent(roomKey):"/welcome";
  }
  if(roomKey){
   await callSyncFunction({action:"store-room-key",roomKey,ciphertext:encryptConnectionSecret(roomKey)},account.sessionToken);
  }
  const session=createStudioSession({sub:identity.sub,email:String(identity.email).toLowerCase(),name:identity.name,picture:identity.picture,sid:account.sessionToken,role:account.role,roomKey});
  return {destination,session,cookie:GOOGLE_SESSION_COOKIE};
}
app.get("/api/auth/me",async(req,res)=>{
 res.set("Cache-Control","no-store");
 const user=readStudioSession(req);
 if(!user)return res.status(401).json({authenticated:false});
 try{const result=await callSyncFunction({action:"validate-session"},user.sid);if(result.valid!==true){res.clearCookie(GOOGLE_SESSION_COOKIE,{httpOnly:true,secure:true,sameSite:"lax",path:"/"});return res.status(401).json({authenticated:false});}return res.json({authenticated:true,user:{id:user.sub,email:user.email,name:user.name,picture:user.picture,role:result.role}});}catch{return res.status(503).json({authenticated:false,error:"session_check_unavailable"});}
});
app.post("/auth/logout",async(req,res)=>{
 const user=readStudioSession(req);
 res.set("Cache-Control","no-store");
 if(user){try{const result=await callSyncFunction({action:"revoke-session"},user.sid);if(result?.ok!==true)throw new Error("Invalid session revocation response");}catch{console.error("[AUTH] session revoke failed");return res.status(503).json({error:"session_revoke_unavailable"});}}
 res.clearCookie(GOOGLE_SESSION_COOKIE,{httpOnly:true,secure:true,sameSite:"lax",path:"/"});
 return res.status(204).end();
});


app.post("/api/studio-sync",async(req,res)=>{const user=readStudioSession(req);if(!user)return res.status(401).json({error:"authentication_required"});const payload=req.body&&typeof req.body==="object"?req.body:{};if(!["load","create-upload","list-assets","delete-asset"].includes(payload.action))return res.status(400).json({error:"invalid_action"});try{const data=await callSyncFunction({...payload,roomKey:String(payload.roomKey||"")},user.sid);return res.json(data);}catch(error){console.error("Studio sync proxy error");return res.status(502).json({error:"sync_failed",message:"Falha ao acessar os arquivos do Studio."});}});
// Namespace native MOD CENTER records: staging and production share the same Supabase project.
const MOD_CENTER_SCOPE=process.env.STUDIO_STAGING==="true"?"STAGING ":"";
const nativeModLabel=(suffix)=>"MOD CENTER "+MOD_CENTER_SCOPE+suffix;
const nativePlatformLabel=(platform)=>(platform==="twitch"?"Twitch":"YouTube")+(MOD_CENTER_SCOPE?" [STAGING]":"");
function platformOAuthCredentials(platform){if(platform==="twitch")return{clientId:process.env.TWITCH_CLIENT_ID||process.env.TWITCH_OAUTH_CLIENT_ID||process.env.TWITCH_APP_ID||"",clientSecret:process.env.TWITCH_CLIENT_SECRET||process.env.TWITCH_OAUTH_CLIENT_SECRET||process.env.TWITCH_APP_SECRET||""};return{clientId:process.env.YOUTUBE_CLIENT_ID||process.env.GOOGLE_CLIENT_ID||"",clientSecret:process.env.YOUTUBE_CLIENT_SECRET||process.env.GOOGLE_CLIENT_SECRET||""};}
// Native Twitch + YouTube authorization and MOD CENTER API. All platform features run inside Studio.
function platformRedirectUri(req,platform){if(studioEnvironment.staging)return platform==="twitch"?process.env.TWITCH_REDIRECT_URI:process.env.YOUTUBE_REDIRECT_URI;const host=String(req.get("host")||"").toLowerCase(),path="/auth/platform/"+platform+"/callback",configured=platform==="twitch"?process.env.TWITCH_REDIRECT_URI:process.env.YOUTUBE_REDIRECT_URI;try{const candidate=new URL(configured||"");if(candidate.host.toLowerCase()===host&&candidate.pathname===path&&!candidate.search&&!candidate.hash)return candidate.toString();}catch{}return "https://"+host+path;}
function nativeStateBinding(req,platform){
 const binding=cookieValue(req,"__Host-bls-browser");
 return nativeAuth.flowFor(req,platform)?crypto.createHash("sha256").update(binding).digest("base64url"):"";
}
function makePlatformState(platform,user,binding){const payload=Buffer.from(JSON.stringify({platform,email:user.email,binding,nonce:crypto.randomBytes(24).toString("base64url"),exp:Date.now()+600000})).toString("base64url");return payload+"."+crypto.createHmac("sha256",process.env.SESSION_SECRET).update(payload).digest("base64url");}
function readPlatformState(value,platform,user,binding){try{const [payload,sig,...rest]=String(value||"").split(".");if(!payload||!sig||rest.length)return false;const expected=crypto.createHmac("sha256",process.env.SESSION_SECRET).update(payload).digest("base64url");if(!safeEqual(sig,expected))return false;const state=JSON.parse(Buffer.from(payload,"base64url").toString("utf8"));return (state.binding||"")===binding&&state.platform===platform&&state.email===user.email&&state.exp>Date.now()&&typeof state.nonce==="string";}catch{return false;}}
async function saveNativePlatformConnection(user,platform,account,tokens){const data=await callSyncFunction({action:"list-connections"},user.sid),platformLabel=nativePlatformLabel(platform),row=(data.connections||[]).find(item=>item.kind===platform&&item.label===platformLabel);let previous={};if(row?.secret_ciphertext&&String(row.public_value)===String(account.id)){try{previous=JSON.parse(decryptConnectionSecret(row.secret_ciphertext));}catch{}}const mergedTokens={...tokens,refresh_token:tokens.refresh_token||previous.refresh_token||"",scope:tokens.scope?.length?tokens.scope:previous.scope||[]};return callSyncFunction({action:"save-connection",id:row?.id||"",kind:platform,label:platformLabel,endpoint:"",publicValue:account.id,notes:JSON.stringify({accountId:account.id,accountName:account.name,accountLogin:account.login||"",connectedAt:new Date().toISOString()}),secretCiphertext:encryptConnectionSecret(JSON.stringify(mergedTokens))},user.sid);}
async function platformOAuthPopupResult(res,platform,result,reason=""){
  if(await nativeAuth.finish(res.req,res,platform,result))return;
  const payload=JSON.stringify({type:"bob-lost-platform-oauth",platform,result,reason:String(reason||"").slice(0,220)}).replace(/</g,"\\\\u003c");
  const safeReason=String(reason||"erro desconhecido").slice(0,220).replace(/[&<>"']/g,char=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[char]));
  const status=result==="connected"?"Autorização concluída. Volte ao Bob Lost Studio.":result==="cancelled"?"Autorização cancelada. Você pode voltar ao Studio.":"Não foi possível concluir a autorização: "+safeReason;
  const html='<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Bob Lost Studio</title><body style="font:16px system-ui;background:#101a1c;color:#fff;padding:28px"><h2>Bob Lost Studio</h2><p>'+status+'</p><p>Autorização processada. Volte ao aplicativo; esta página pode ser fechada.</p><button onclick="window.close()" style="padding:12px 18px;border:0;border-radius:10px">Fechar esta página</button><script>const result='+payload+';try{const channel=new BroadcastChannel("bob-lost-studio-platform-oauth");channel.postMessage(result);channel.close();}catch(e){}try{localStorage.setItem("bls-platform-oauth-result",JSON.stringify({...result,nonce:Date.now()}));}catch(e){}if(window.opener&&!window.opener.closed){window.opener.postMessage(result,window.location.origin);setTimeout(()=>window.close(),350);}</script></body></html>';
  return res.status(200).type("html").send(html);
}
const kickDeck=installKickDeck(app,{
  readSession:readStudioSession,cookieValue,nativeBinding:nativeStateBinding,finish:platformOAuthPopupResult,
  listConnections:allStudioConnections,channelUuid:stableChannelUuid,
  encrypt:encryptConnectionSecret,decrypt:decryptConnectionSecret,
  saveConnection:(user,id,label,accountId,secretCiphertext)=>callSyncFunction({
    action:"save-connection",id,kind:"other",label,endpoint:"",publicValue:"",notes:"",secretCiphertext,
  },user.sid),
  deleteConnection:(user,id)=>callSyncFunction({action:"delete-connection",id},user.sid),
});
app.get("/auth/platform/:platform",(req,res)=>{const platform=String(req.params.platform||"");if(!["twitch","youtube"].includes(platform))return res.status(404).end();const user=readStudioSession(req);if(!user)return res.redirect(302,"/login?next="+encodeURIComponent(req.originalUrl));const clientId=platform==="twitch"?platformOAuthCredentials("twitch").clientId:platformOAuthCredentials("youtube").clientId,secret=platform==="twitch"?platformOAuthCredentials("twitch").clientSecret:platformOAuthCredentials("youtube").clientSecret;if(!clientId||!secret)return res.status(503).type("text").send("As credenciais OAuth desta plataforma ainda não estão configuradas no Studio.");const state=makePlatformState(platform,user,nativeStateBinding(req,platform)),params=new URLSearchParams({client_id:clientId,redirect_uri:platformRedirectUri(req,platform),response_type:"code",state});if(platform==="twitch"){params.set("scope","user:read:email user:read:chat user:write:chat chat:read chat:edit user:read:moderated_channels moderator:manage:chat_messages moderator:manage:banned_users"+(nativeAuth.flowFor(req,"twitch")?.twitchBroadcast===true?" channel:read:stream_key":""));if(nativeAuth.flowFor(req,"twitch")?.twitchBroadcast===true)params.set("force_verify","true");return res.redirect("https://id.twitch.tv/oauth2/authorize?"+params.toString());}params.set("scope","https://www.googleapis.com/auth/youtube.force-ssl");params.set("access_type","offline");params.set("prompt","consent");return res.redirect("https://accounts.google.com/o/oauth2/v2/auth?"+params.toString());});
app.get("/auth/platform/:platform/callback",async(req,res)=>{res.set("Cache-Control","no-store");const platform=String(req.params.platform||"");if(!["twitch","youtube"].includes(platform))return res.status(404).end();const user=readStudioSession(req);if(!user)return res.status(401).send("Sessão do Studio não encontrada. Entre novamente no Studio.");
if(!readPlatformState(req.query.state,platform,user,nativeStateBinding(req,platform)))return res.status(400).send("Solicitação OAuth inválida ou expirada. Volte ao Studio e tente novamente.");
if(req.query.error)return platformOAuthPopupResult(res,platform,"cancelled","Autorização cancelada pelo usuário.");
const code=String(req.query.code||"");if(!code)return platformOAuthPopupResult(res,platform,"error","A plataforma não retornou o código de autorização.");try{const redirectUri=platformRedirectUri(req,platform),clientId=platform==="twitch"?platformOAuthCredentials("twitch").clientId:platformOAuthCredentials("youtube").clientId,clientSecret=platform==="twitch"?platformOAuthCredentials("twitch").clientSecret:platformOAuthCredentials("youtube").clientSecret,params=new URLSearchParams({client_id:clientId,client_secret:clientSecret,code,grant_type:"authorization_code",redirect_uri:redirectUri});const tokenUrl=platform==="twitch"?"https://id.twitch.tv/oauth2/token":"https://oauth2.googleapis.com/token";const tokenResponse=await fetch(tokenUrl,{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},body:params,signal:AbortSignal.timeout(15000)}),rawTokenBody=await tokenResponse.text();let tokens={};try{tokens=JSON.parse(rawTokenBody)}catch{}if(!tokenResponse.ok||!tokens.access_token)throw new Error("Troca OAuth falhou.");let account;if(platform==="twitch"){const response=await fetch("https://api.twitch.tv/helix/users",{headers:{"Client-ID":clientId,Authorization:"Bearer "+tokens.access_token},signal:AbortSignal.timeout(15000)}),result=await response.json();account=result.data?.[0]?{id:result.data[0].id,name:result.data[0].display_name||result.data[0].login,login:String(result.data[0].login||"").toLowerCase()}:null;}else{const response=await fetch("https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true",{headers:{Authorization:"Bearer "+tokens.access_token},signal:AbortSignal.timeout(15000)}),result=await response.json();account=result.items?.[0]?{id:result.items[0].id,name:result.items[0].snippet?.title||"YouTube"}:null;}if(!account?.id)throw new Error("Não foi possível identificar o canal autorizado.");if(platform==="twitch"&&nativeAuth.flowFor(req,"twitch")?.twitchBroadcast===true){const scopes=Array.isArray(tokens.scope)?tokens.scope:String(tokens.scope||"").split(/\s+/);const previous=(await allStudioConnections(user)).find(row=>row.kind==="twitch"&&row.label===nativePlatformLabel("twitch")&&row.secret_ciphertext);if(!scopes.includes("channel:read:stream_key")||(previous&&String(previous.public_value)!==String(account.id)))return platformOAuthPopupResult(res,platform,"error","Autorize a transmissão respeitando a mesma conta Twitch já conectada.");}await saveNativePlatformConnection(user,platform,account,{...tokens,refresh_token:tokens.refresh_token||"",expires_at:Date.now()+Number(tokens.expires_in||3600)*1000,scope:tokens.scope||[],token_type:tokens.token_type||"Bearer"});if(user.roomKey)publicChatConfigCache.delete(user.roomKey);await recordNativeEvent(user,platform,"connection","Conta "+platform+" conectada ao Bob Lost Studio.");return platformOAuthPopupResult(res,platform,"connected");}catch{console.error("[PLATFORM OAUTH]",platform,"authorization_failed");return platformOAuthPopupResult(res,platform,"error","Falha ao conectar a conta. Tente novamente.");}});
app.get("/api/platform-connections",async(req,res)=>{res.set("Cache-Control","no-store");const user=readStudioSession(req);if(!user)return res.status(401).json({error:"authentication_required"});try{const data=await callSyncFunction({action:"list-connections"},user.sid);return res.json({connections:(data.connections||[]).filter(row=>["twitch","youtube"].includes(row.kind)&&row.label===nativePlatformLabel(row.kind)).map(row=>{let meta={};try{meta=JSON.parse(row.notes||"{}");}catch{}return {platform:row.kind,connected:Boolean(row.secret_ciphertext),accountId:meta.accountId||row.public_value||"",accountName:meta.accountName||row.label||""};})});}catch{return res.status(502).json({error:"platform_connections_unavailable"});}});
// Only the specific Twitch access token is eligible for automatic revocation.
// Google may invalidate every grant for a Cloud project, including Studio login.
async function revokeTwitchAccessToken(row){
 if(!row?.secret_ciphertext)return false;
 try{
  const tokens=JSON.parse(decryptConnectionSecret(row.secret_ciphertext));
  const clientId=platformOAuthCredentials("twitch").clientId;
  if(typeof tokens.access_token!=="string"||!tokens.access_token||!clientId)return false;
  const response=await fetch("https://id.twitch.tv/oauth2/revoke",{
   method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},
   body:new URLSearchParams({client_id:clientId,token:tokens.access_token}),
   redirect:"error",signal:AbortSignal.timeout(10000)
  });
  return response.status===200;
 }catch{return false;}
}
app.delete("/api/platform-connections/:platform",async(req,res)=>{
 res.set("Cache-Control","no-store");
 const user=readStudioSession(req);
 if(!user)return res.status(401).json({error:"authentication_required"});
 const platform=String(req.params.platform||"");
 if(!["twitch","youtube"].includes(platform))return res.status(400).json({error:"invalid_platform"});
 let row;
 try{
  const rows=await allStudioConnections(user);
  row=rows.find(item=>item.kind===platform&&item.label===nativePlatformLabel(platform));
  if(!row)return res.json({disconnected:true,providerRevoked:null,providerRevocation:"not_attempted",
   message:"Conexão local já ausente. Confira as permissões na conta da plataforma."});
  // Only delete the owner-scoped revision just read. Never call a provider if it changed.
  await changePlatformConnection(user,row,"disconnect");
 }catch(error){
  if(error?.code==="connection_changed")return res.status(409).json({error:"connection_changed",message:"A conexão mudou. Atualize e tente novamente."});
  return res.status(502).json({error:"platform_disconnect_failed",message:"Não foi possível confirmar a desconexão local. Atualize o status e tente novamente."});
 }
 const stagingTwitch=platform==="twitch"&&row.label==="Twitch [STAGING]";
 // CAS protects the removed revision, but OAuth callbacks/refreshes can overlap
 // after deletion. Recheck the owner/provider namespace before any provider call.
 if(platform==="twitch"&&!stagingTwitch){
  let connectionReplaced;
  try{
   const {connections:latest}=await callSyncFunction({action:"list-connections"},user.sid);
   if(!Array.isArray(latest))throw new Error("Invalid connection list");
   connectionReplaced=latest.some(item=>item.kind===platform&&item.label===nativePlatformLabel(platform));
  }catch{
   const message="Conexão anterior da Twitch removida do Studio, mas não foi possível verificar se houve reconexão. Revogação externa não solicitada; atualize o status.";
   await recordNativeEvent(user,platform,"connection",message);
   return res.json({disconnected:true,providerRevoked:null,providerRevocation:"not_attempted",message});
  }
  if(connectionReplaced){
   const message="Conexão anterior da Twitch removida, mas uma nova conexão foi detectada. Revogação externa não solicitada; confira a nova conexão.";
   await recordNativeEvent(user,platform,"connection",message);
   return res.json({disconnected:true,connectionReplaced:true,providerRevoked:null,providerRevocation:"not_attempted",message});
  }
 }
 const providerRevoked=platform==="twitch"&&!stagingTwitch?await revokeTwitchAccessToken(row):null;
 const providerRevocation=stagingTwitch?"not_attempted":platform==="youtube"?"manual_required":providerRevoked?"confirmed":"unconfirmed";
 const message=stagingTwitch
  ?"Twitch desconectada da homologação somente no Studio. Revogação externa não solicitada para evitar afetar a produção."
  :platform==="youtube"
  ?"YouTube desconectado somente do Studio. Para revogar o acesso no Google, confira as permissões da conta Google; isso pode remover também a autorização de login do Studio."
  :providerRevoked
   ?"Twitch desconectada do Studio. A Twitch confirmou a revogação do token de acesso. Confira as conexões da Twitch se quiser remover a autorização do aplicativo."
   :"Twitch desconectada do Studio, mas a revogação do token de acesso não foi confirmada. Confira as conexões da sua conta Twitch.";
 await recordNativeEvent(user,platform,"connection",message);
 return res.json({disconnected:true,providerRevoked,providerRevocation,message});
});
const nativeChatHistory=require("./server/transient-chat").createTransientChat();
function stableChannelUuid(platform,providerId){const h=crypto.createHash("sha256").update(platform+":"+providerId).digest("hex").slice(0,32);return h.slice(0,8)+"-"+h.slice(8,12)+"-5"+h.slice(13,16)+"-a"+h.slice(17,20)+"-"+h.slice(20,32);}
async function allStudioConnections(user){const data=await callSyncFunction({action:"list-connections"},user.sid);return data.connections||[];}
async function changePlatformConnection(user,row,operation,fields={}){
 const result=await callSyncFunction({action:"change-platform-connection",operation,id:row.id,
  kind:row.kind,label:row.label,accountId:String(row.public_value||""),revision:row.updated_at,...fields},user.sid);
 if(result?.ok!==true||result.id!==row.id)throw new Error("Alteração da conexão não confirmada.");
 if(user.roomKey)publicChatConfigCache.delete(user.roomKey);
}
async function persistNativePlatformTokens(user,platform,row,accountId,currentTokens,next){
 const tokens={...currentTokens,...next,refresh_token:next.refresh_token||currentTokens.refresh_token||"",expires_at:Date.now()+Number(next.expires_in||3600)*1000};
 await changePlatformConnection(user,row,"refresh",{secretCiphertext:encryptConnectionSecret(JSON.stringify(tokens))});
 Object.assign(currentTokens,tokens);
 return currentTokens;
}
const nativeRefreshInFlight=new Map();
async function refreshNativePlatformToken(user,platform,row,accountId,tokens){
 const key=JSON.stringify([platform,row.id,user.sub,user.email,accountId]);
 const matchesAccount=item=>item.id===row.id&&item.kind===platform&&item.label===row.label&&String(item.public_value)===String(accountId);
 const authorizedRows=await allStudioConnections(user);
 if(!authorizedRows.some(item=>matchesAccount(item)&&item.secret_ciphertext))throw new Error("Conexão indisponível. Reconecte a conta.");
 let pending=nativeRefreshInFlight.get(key);
 if(!pending){
  pending=(async()=>{
   const rows=await allStudioConnections(user);
   const latest=rows.find(matchesAccount);
   if(!latest?.secret_ciphertext)throw new Error("Conexão indisponível. Reconecte a conta.");
   const current=JSON.parse(decryptConnectionSecret(latest.secret_ciphertext));
   if(current.access_token!==tokens.access_token&&Number(current.expires_at)>Date.now()+60000)return current;
   return performNativePlatformRefresh(user,platform,latest,accountId,current);
  })();
  nativeRefreshInFlight.set(key,pending);
 }
 try{const updated=await pending;Object.assign(tokens,updated);return tokens;}
 finally{if(nativeRefreshInFlight.get(key)===pending)nativeRefreshInFlight.delete(key);}
}
async function performNativePlatformRefresh(user,platform,row,accountId,tokens){if(!tokens.refresh_token)throw new Error("A autorização "+platform+" expirou. Reconecte a conta.");const credentials=platformOAuthCredentials(platform);if(!credentials.clientId||!credentials.clientSecret)throw new Error("Credenciais OAuth "+platform+" ausentes no Render.");const params=new URLSearchParams({client_id:credentials.clientId,client_secret:credentials.clientSecret,refresh_token:tokens.refresh_token,grant_type:"refresh_token"}),url=platform==="twitch"?"https://id.twitch.tv/oauth2/token":"https://oauth2.googleapis.com/token",response=await fetch(url,{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},body:params,signal:AbortSignal.timeout(15000)}),raw=await response.text();let next={};try{next=JSON.parse(raw);}catch{}if(!response.ok||!next.access_token)throw new Error("Falha ao renovar OAuth "+platform+" (HTTP "+response.status+").");return persistNativePlatformTokens(user,platform,row,accountId,tokens,next);}
// A supplied list is a current-request snapshot only. Refresh/revocation still
// use fresh owner-scoped reads and revision-checked connection writes.
async function getNativePlatform(user,platform,connectionRows){const rows=connectionRows??await allStudioConnections(user),row=rows.find(item=>item.kind===platform&&item.label===nativePlatformLabel(platform)&&item.secret_ciphertext);if(!row)throw new Error("Conecte a conta "+(platform==="twitch"?"Twitch":"YouTube")+" na aba Conexões.");let tokens;try{tokens=JSON.parse(decryptConnectionSecret(row.secret_ciphertext));}catch{throw new Error("Credencial "+platform+" inválida. Reconecte a conta.");}let meta={};try{meta=JSON.parse(row.notes||"{}");}catch{}const accountId=String(meta.accountId||row.public_value||"");if(!accountId)throw new Error("Canal "+platform+" não identificado.");if(Number(tokens.expires_at||0)<Date.now()+60000)await refreshNativePlatformToken(user,platform,row,accountId,tokens);Object.defineProperty(tokens,"_refreshAfterUnauthorized",{enumerable:false,value:async()=>refreshNativePlatformToken(user,platform,row,accountId,tokens)});let accountLogin=String(meta.accountLogin||"");if(platform==="twitch"&&!accountLogin){const data=await nativeFetch("twitch",tokens,"users?"+new URLSearchParams({id:accountId}));const twitchUser=data.data?.[0];if(!twitchUser?.login)throw new Error("A Twitch não retornou o login canônico da conta autorizada.");accountLogin=String(twitchUser.login).toLowerCase();meta={...meta,accountLogin,accountName:twitchUser.display_name||meta.accountName||accountLogin};try{await changePlatformConnection(user,row,"metadata",{notes:JSON.stringify(meta)});}catch{console.warn("[PLATFORM] Metadata cache update skipped");}}return {row,tokens,accountId,accountName:String(meta.accountName||row.label||platform),accountLogin:accountLogin||String(meta.accountName||"").toLowerCase()};}
async function nativeFetch(platform,tokens,pathName,options={}){const url=(platform==="twitch"?"https://api.twitch.tv/helix/":"https://www.googleapis.com/youtube/v3/")+pathName,request=async()=>{const headers={Authorization:"Bearer "+tokens.access_token,...(platform==="twitch"?{"Client-ID":platformOAuthCredentials("twitch").clientId}:{}),...(options.body?{"Content-Type":"application/json"}:{})};const response=await fetch(url,{...options,headers,signal:AbortSignal.timeout(15000)}),data=await response.json().catch(()=>({}));return {response,data};};let result=await request();if(["twitch","youtube"].includes(platform)&&result.response.status===401&&typeof tokens._refreshAfterUnauthorized==="function"){await tokens._refreshAfterUnauthorized();result=await request();}if(!result.response.ok)throw new Error(result.data.message||result.data.error?.message||("A API "+platform+" retornou "+result.response.status+"."));return result.data;}
const nativeYouTubeSearchCache=new Map(),nativeYouTubeSearchPending=new Map();
async function findNativeYouTubeLive(account,channel){
 const cacheKey=JSON.stringify([account.accountId,channel.provider_id]),cached=nativeYouTubeSearchCache.get(cacheKey);
 if(cached&&cached.until>Date.now())return cached.result;
 if(nativeYouTubeSearchPending.has(cacheKey))return nativeYouTubeSearchPending.get(cacheKey);
 const pending=fetchNativeYouTubeLive(account,channel,cacheKey);
 nativeYouTubeSearchPending.set(cacheKey,pending);
 try{return await pending;}finally{if(nativeYouTubeSearchPending.get(cacheKey)===pending)nativeYouTubeSearchPending.delete(cacheKey);}
}
async function fetchNativeYouTubeLive(account,channel,cacheKey){let result=null;if(String(channel.provider_id)===String(account.accountId)){const active=await nativeFetch("youtube",account.tokens,"liveBroadcasts?"+new URLSearchParams({part:"id,snippet,status,contentDetails",broadcastStatus:"active",broadcastType:"all",maxResults:"5"}));if(!Array.isArray(active.items))throw new Error("Resposta inválida do YouTube.");const broadcast=active.items.find(item=>item.id&&(!item.snippet?.channelId||item.snippet.channelId===account.accountId));if(broadcast)result={videoId:broadcast.id,liveChatId:broadcast.snippet?.liveChatId||"",title:broadcast.snippet?.title||channel.display_name,embeddable:broadcast.contentDetails?.enableEmbed!==false,privacy:broadcast.status?.privacyStatus||"",startedAt:broadcast.snippet?.actualStartTime||"",thumbnails:broadcast.snippet?.thumbnails};}else{const searchQuery=new URLSearchParams({part:"snippet",type:"video",eventType:"live",channelId:channel.provider_id,maxResults:"5"}),search=await nativeFetch("youtube",account.tokens,"search?"+searchQuery.toString()),ids=search.items.map(item=>item.id?.videoId).filter(Boolean);if(ids.length){const videos=await nativeFetch("youtube",account.tokens,"videos?"+new URLSearchParams({part:"snippet,liveStreamingDetails,status",id:ids.join(",")})),live=videos.items.find(item=>!item.liveStreamingDetails?.actualEndTime&&(item.snippet?.liveBroadcastContent==="live"||item.liveStreamingDetails?.actualStartTime));if(live)result={videoId:live.id,liveChatId:live.liveStreamingDetails?.activeLiveChatId||"",title:live.snippet?.title||channel.display_name,embeddable:live.status?.embeddable!==false,privacy:live.status?.privacyStatus||"",startedAt:live.liveStreamingDetails?.actualStartTime||"",thumbnails:live.snippet?.thumbnails};}}nativeYouTubeSearchCache.delete(cacheKey);nativeYouTubeSearchCache.set(cacheKey,{until:Date.now()+(result?30000:15000),result});while(nativeYouTubeSearchCache.size>256)nativeYouTubeSearchCache.delete(nativeYouTubeSearchCache.keys().next().value);return result;}
async function saveOtherConnection(user,row,existing){return callSyncFunction({action:"save-connection",id:existing?.id||"",kind:"other",label:row.label,endpoint:"",publicValue:String(row.publicValue||""),notes:JSON.stringify(row.notes||{}).slice(0,1000)},user.sid);}
async function recordNativeEvent(user,platform,kind,description){try{const rows=await allStudioConnections(user),events=rows.filter(row=>row.kind==="other"&&String(row.label||"").startsWith(nativeModLabel("EVENT "))).sort((a,b)=>String(a.label).localeCompare(String(b.label)));if(events.length>=100)await Promise.all(events.slice(0,events.length-99).map(row=>callSyncFunction({action:"delete-connection",id:row.id},user.sid)));const id=nativeModLabel("EVENT ")+Date.now()+"-"+crypto.randomBytes(3).toString("hex");await saveOtherConnection(user,{label:id,notes:{platform,kind,description,created_at:new Date().toISOString()}},null);}catch(error){console.warn("[MOD CENTER EVENT]");}}
async function getNativeChannels(user,connectionRows,accounts){const rows=connectionRows??await allStudioConnections(user),connectedPlatforms=new Set(rows.filter(row=>["twitch","youtube"].includes(row.kind)&&row.label===nativePlatformLabel(row.kind)&&row.secret_ciphertext).map(row=>row.kind));const kick=kickDeck.channel(user,rows);if(kick)connectedPlatforms.add("kick");let saved=rows.filter(row=>row.kind==="other"&&String(row.label||"").startsWith(nativeModLabel("CHANNEL "))&&!String(row.label||"").startsWith(nativeModLabel("CHANNEL REMOVED "))).map(row=>{let m={};try{m=JSON.parse(row.notes||"{}");}catch{}return {id:m.id||row.label.slice(nativeModLabel("CHANNEL ").length),platform:m.platform,provider_id:row.public_value,login:m.login||"",display_name:m.display_name||"",custom_name:m.custom_name||"",favorite:Boolean(m.favorite),sort_order:Number(m.sort_order||0),last_accessed_at:m.last_accessed_at||null,_connectionId:row.id};}).filter(row=>["twitch","youtube","kick"].includes(row.platform)&&connectedPlatforms.has(row.platform));const unique=new Map();for(const channel of saved){const key=channel.platform+":"+String(channel.provider_id||"");if(!channel.provider_id)continue;const current=unique.get(key);if(!current||channel.sort_order<current.sort_order)unique.set(key,channel);}saved=Array.from(unique.values());for(const platform of ["twitch","youtube"]){try{const account=await getNativePlatform(user,platform,rows);const own=saved.find(row=>row.platform===platform&&String(row.provider_id)===String(account.accountId));if(!own){const id=stableChannelUuid(platform,account.accountId),row={id,platform,provider_id:account.accountId,login:platform==="twitch"?account.accountLogin:"",display_name:account.accountName,custom_name:"",favorite:false,sort_order:saved.length,last_accessed_at:null};const record=await saveOtherConnection(user,{label:nativeModLabel("CHANNEL ")+id,publicValue:row.provider_id,notes:row},null);row._connectionId=record.id;saved.push(row);}else if(platform==="twitch"&&(own.login!==account.accountLogin||own.display_name!==account.accountName)){own.login=account.accountLogin;own.display_name=account.accountName;await saveNativeChannel(user,own);}accounts?.set(platform,account);}catch(error){if(!String(error.message).includes("Conecte a conta"))console.warn("[MOD CENTER CHANNELS]",platform,"provider_unavailable");}}const ownerIds=new Map();for(const row of rows.filter(item=>["twitch","youtube"].includes(item.kind)&&item.label===nativePlatformLabel(item.kind))){let meta={};try{meta=JSON.parse(row.notes||"{}");}catch{}ownerIds.set(row.kind,String(meta.accountId||row.public_value||""));}for(const channel of saved)channel.is_owner=Boolean(ownerIds.get(channel.platform)&&String(channel.provider_id)===ownerIds.get(channel.platform));if(kick){const own=saved.find(c=>c.platform==="kick"&&String(c.provider_id)===String(kick.provider_id));if(own)Object.assign(own,{login:kick.login,display_name:kick.display_name,is_owner:true,readOnly:kick.readOnly,chatWrite:kick.chatWrite,modBan:kick.modBan,modDelete:kick.modDelete});else saved.push(kick);for(const c of saved.filter(c=>c.platform==="kick"&&!c.is_owner))Object.assign(c,{previewOnly:true,readOnly:true,chatWrite:false,modBan:false,modDelete:false});}return saved.sort((a,b)=>a.sort_order-b.sort_order);}
async function saveNativeChannel(user,channel){const rows=await allStudioConnections(user),existing=rows.find(row=>row.kind==="other"&&row.label===nativeModLabel("CHANNEL ")+channel.id);const { _connectionId,...meta }=channel;const saved=await saveOtherConnection(user,{label:nativeModLabel("CHANNEL ")+channel.id,publicValue:channel.provider_id,notes:meta},existing);return {...channel,_connectionId:saved.id};}
// Only read-only monitoring routes opt in to account reuse. Moderation/send
// routes keep their fresh target credential lookup after channel resolution.
async function nativeChannelContext(user,id,kickReadOnly=false,reuseAccount=false){const accounts=new Map(),channels=await getNativeChannels(user,undefined,reuseAccount?accounts:undefined),channel=channels.find(item=>item.id===id);if(!channel)throw new Error("Canal não encontrado na lista do Studio.");if(channel.platform==="kick"){if(!kickReadOnly)throw new Error("O chat Kick é somente leitura.");return {channel,account:null};}return {channel,account:(reuseAccount?accounts.get(channel.platform):undefined)??await getNativePlatform(user,channel.platform)};}
function normalizeModCenterPreferences(value,fallback={highlight_links:false,highlight_caps:false,notifications:false,show_events:false,auto_moderation:false,blocked_words:[],trusted_users:[]}){const source=value&&typeof value==="object"&&!Array.isArray(value)?value:{},defaults=fallback&&typeof fallback==="object"&&!Array.isArray(fallback)?fallback:{highlight_links:false,highlight_caps:false,notifications:false,show_events:false,auto_moderation:false,blocked_words:[],trusted_users:[]};const read=(key)=>{const candidate=source[key];if(typeof candidate==="boolean")return candidate;if(candidate===1||candidate==="true")return true;if(candidate===0||candidate==="false")return false;return defaults[key]===true;};return{highlight_links:read("highlight_links"),highlight_caps:read("highlight_caps"),notifications:read("notifications"),show_events:read("show_events"),auto_moderation:read("auto_moderation"),blocked_words:Array.isArray(source.blocked_words)?source.blocked_words.filter(item=>typeof item==="string").slice(0,500):Array.isArray(defaults.blocked_words)?defaults.blocked_words:[],trusted_users:Array.isArray(source.trusted_users)?source.trusted_users.filter(item=>typeof item==="string").slice(0,500):Array.isArray(defaults.trusted_users)?defaults.trusted_users:[]};}
async function getNativeSetting(user,label,fallback,connectionRows){const scopedLabel=nativeModLabel(label.replace(/^MOD CENTER /,"")),rows=connectionRows??await allStudioConnections(user),row=rows.find(item=>item.kind==="other"&&item.label===scopedLabel);if(!row)return fallback;try{const parsed=JSON.parse(row.notes||"{}");return label.includes("PREFERENCES")?normalizeModCenterPreferences(parsed,fallback):parsed??fallback;}catch{return fallback;}}
async function saveNativeSetting(user,label,value){const scopedLabel=nativeModLabel(label.replace(/^MOD CENTER /,"")),rows=await allStudioConnections(user),existing=rows.find(item=>item.kind==="other"&&item.label===scopedLabel);return saveOtherConnection(user,{label:scopedLabel,notes:value},existing);}
// Live identity is obtained from the provider, not from client-supplied values.
// Cache only short-lived status metadata after fresh session/channel authorization.
const nativeTwitchLiveCache=new Map(),nativeTwitchLivePending=new Map();
async function findNativeTwitchLive(user,account,channel){
 const key=JSON.stringify([user.email,account.accountId,channel.provider_id||channel.login]),now=Date.now(),cached=nativeTwitchLiveCache.get(key);
 if(cached&&cached.until>now)return cached.result;
 if(nativeTwitchLivePending.has(key))return nativeTwitchLivePending.get(key);
 const pending=(async()=>{
 const query=new URLSearchParams(/^\d+$/.test(channel.provider_id)?{user_id:channel.provider_id}:{user_login:channel.login});
 const data=await nativeFetch("twitch",account.tokens,"streams?"+query.toString());
 if(!Array.isArray(data.data))throw new Error("Resposta inválida da Twitch.");
 const result=data.data[0]||null;
 nativeTwitchLiveCache.delete(key);nativeTwitchLiveCache.set(key,{until:Date.now()+15000,result});
 while(nativeTwitchLiveCache.size>256)nativeTwitchLiveCache.delete(nativeTwitchLiveCache.keys().next().value);
 return result;
 })();nativeTwitchLivePending.set(key,pending);try{return await pending;}finally{if(nativeTwitchLivePending.get(key)===pending)nativeTwitchLivePending.delete(key);}
}
function youtubeChatIdentity(active){return active?.liveChatId&&active?.videoId?{id:String(active.videoId)+":"+String(active.liveChatId),startedAt:active.startedAt||""}:null;}
function twitchChatIdentity(stream){return stream?.id&&Number.isFinite(Date.parse(stream.started_at))?{id:String(stream.id),startedAt:stream.started_at}:null;}
async function nativeChatIdentity(user,channel,account){
 if(channel.platform==="twitch")return twitchChatIdentity(await findNativeTwitchLive(user,account,channel));
 if(channel.platform==="youtube")return youtubeChatIdentity(await findNativeYouTubeLive(account,channel));
 return null;
}

async function nativeWorkspace(user){const rows=await allStudioConnections(user),channels=await getNativeChannels(user,rows),events=rows.filter(row=>row.kind==="other"&&String(row.label||"").startsWith(nativeModLabel("EVENT "))).map(row=>{try{return JSON.parse(row.notes||"{}");}catch{return null;}}).filter(Boolean).sort((a,b)=>String(b.created_at).localeCompare(String(a.created_at))).slice(0,100),connections=rows.filter(row=>["twitch","youtube"].includes(row.kind)&&row.label===nativePlatformLabel(row.kind)).map(row=>{let meta={};try{meta=JSON.parse(row.notes||"{}");}catch{}return {platform:row.kind,status:row.secret_ciphertext?"connected":"disconnected",account_name:meta.accountName||row.label};});const kick=channels.find(channel=>channel.platform==="kick"&&channel.is_owner);if(kick)connections.push({platform:"kick",status:"connected",account_name:kick.login});return {isAdmin:user.role==="owner",kickConfigured:kickDeck.enabled,channels,events,connections,preferences:normalizeModCenterPreferences(await getNativeSetting(user,"MOD CENTER PREFERENCES",{highlight_links:false,highlight_caps:false,notifications:false,show_events:false,auto_moderation:false,blocked_words:[],trusted_users:[]},rows)),profile:await getNativeSetting(user,"MOD CENTER PROFILE",{display_name:user.name||"Bob Lost"},rows)};}
app.get("/api/mod-center/workspace",async(req,res)=>{const user=readStudioSession(req);if(!user)return res.status(401).json({error:"authentication_required"});try{return res.json(await nativeWorkspace(user));}catch(error){return res.status(502).json({error:"workspace_unavailable",message:error.message});}});
app.get("/api/mod-center/credentials",(req,res)=>{const user=readStudioSession(req);if(!user)return res.status(401).json({error:"authentication_required"});if(user.role!=="owner")return res.status(403).json({error:"forbidden"});return res.json({twitchConfigured:Boolean(platformOAuthCredentials("twitch").clientId&&platformOAuthCredentials("twitch").clientSecret),youtubeConfigured:Boolean(platformOAuthCredentials("youtube").clientId&&platformOAuthCredentials("youtube").clientSecret),youtubeClientId:platformOAuthCredentials("youtube").clientId||"",twitchRedirect:platformRedirectUri(req,"twitch"),youtubeRedirect:platformRedirectUri(req,"youtube")});});
app.get("/api/mod-center/channels",async(req,res)=>{const user=readStudioSession(req);if(!user)return res.status(401).json({error:"authentication_required"});try{return res.json({channels:await getNativeChannels(user)});}catch(error){return res.status(409).json({error:"channels_unavailable",message:error.message});}});
function deckAccountScope(user,channels){
 const ids=channels.map(c=>String(c.id)).sort();
 return crypto.createHash("sha256").update(JSON.stringify([MOD_CENTER_SCOPE,user.email,ids])).digest("hex").slice(0,32);
}
function validDeckOptions(value,channels){
 if(!value||!Array.isArray(value.chat)||!channels.length)return null;
 const ids=new Set(channels.map(c=>String(c.id)));
 if(!ids.has(value.preview)||value.chat.some(id=>!ids.has(id)))return null;
 return {preview:value.preview,chat:[...new Set(value.chat)],badges:value.badges!==false,
  emotes:value.emotes!==false,time:value.time===true,scroll:value.scroll!==false,...(channels.some(c=>c.platform==="kick")&&value.kickChatInitialized===true?{kickChatInitialized:true}:{})};
}
app.get("/api/mod-center/channels/owned",async(req,res)=>{
 const user=readStudioSession(req);
 if(!user)return res.status(401).json({error:"authentication_required",message:"Sua sessão expirou. Entre novamente no Bob Lost Studio."});
 try{
  const rows=await allStudioConnections(user);
  const channels=(await getNativeChannels(user,rows)).filter(channel=>channel.is_owner===true);
  const scope=deckAccountScope(user,channels);
  let deck=null;
  if(channels.length){
   const stored=await getNativeSetting(user,"DECK "+scope,null,rows).catch(()=>null);
   const options=validDeckOptions(stored?.options,channels);
   if(options)deck={options,revision:stored.revision};
   else if(!stored&&channels.some(c=>c.platform==="kick")){
     const previous=channels.filter(c=>c.platform!=="kick");
     if(previous.length){
       const prior=await getNativeSetting(user,"DECK "+deckAccountScope(user,previous),null,rows).catch(()=>null);
       const restored=validDeckOptions(prior?.options,previous);
       if(restored)deck={options:{...restored,chat:[...restored.chat,...channels.filter(c=>c.platform==="kick").map(c=>c.id)]},revision:null};
     }
   }
  }
  return res.set("Cache-Control","no-store").json({channels,scope,deck});
 }catch(error){return res.status(409).json({error:"owned_channels_unavailable",message:error.message});}
});
const deckWrites=new Map();
async function serializeDeckWrite(scope,write){
 const previous=deckWrites.get(scope)||Promise.resolve();
 const current=previous.catch(()=>{}).then(write);
 deckWrites.set(scope,current);
 try{return await current;}finally{if(deckWrites.get(scope)===current)deckWrites.delete(scope);}
}
app.post("/api/mod-center/deck",async(req,res)=>{
 const user=readStudioSession(req);
 if(!user)return res.status(401).json({error:"authentication_required"});
 try{
  const channels=(await getNativeChannels(user)).filter(channel=>channel.is_owner===true);
  const scope=deckAccountScope(user,channels);
  const options=validDeckOptions(req.body?.options,channels);
  if(!options||req.body?.scope!==scope)return res.status(409).json({message:"A conta ou os canais mudaram. Atualize o MOD CENTER."});
  return await serializeDeckWrite(scope,async()=>{
   const current=await getNativeSetting(user,"DECK "+scope,null);
   if((req.body.revision??null)!==(current?.revision??null)){
    return res.status(409).json({message:"Outro aparelho já salvou uma alteração. Atualize o MOD CENTER e confira as escolhas antes de salvar novamente."});
   }
   const deck={options,revision:crypto.randomUUID()};
   if(JSON.stringify(deck).length>1000)return res.status(400).json({message:"Seleção muito grande."});
   await saveNativeSetting(user,"DECK "+scope,deck);
   return res.set("Cache-Control","no-store").json({saved:true,deck});
  });
 }catch{return res.status(502).json({message:"Falha ao salvar na conta. Tente novamente."});}
});
async function resolveNativeTwitchChannel(account,input){
 let raw=String(input||"").trim(),login="",id="";
 const urlLike=/^(?:https?:\/\/)?(?:www\.)?twitch\.tv(?:\/|$)/i.test(raw);
 if(urlLike){const parsed=new URL(/^https?:\/\//i.test(raw)?raw:"https://"+raw);if(!["twitch.tv","www.twitch.tv"].includes(parsed.hostname.toLowerCase()))throw new Error("Use um endereço oficial twitch.tv.");login=parsed.pathname.split("/").filter(Boolean)[0]||"";}
 else if(/^\d{5,}$/.test(raw))id=raw;
 else login=raw.replace(/^@/,"").split(/[/?#]/)[0].trim();
 if(id){const data=await nativeFetch("twitch",account.tokens,"users?"+new URLSearchParams({id}));const user=data.data?.[0];if(!user)throw new Error("A Twitch não encontrou o ID informado.");return {id:user.id,login:user.login,name:user.display_name};}
 if(/^[a-z0-9_]{1,25}$/i.test(login)){const direct=await nativeFetch("twitch",account.tokens,"users?"+new URLSearchParams({login:login.toLowerCase()}));const user=direct.data?.[0];if(user)return {id:user.id,login:user.login,name:user.display_name};}
 if(!raw||raw.length>100)throw new Error("Informe um login, nome, ID ou link válido da Twitch.");
 let cursor="",matches=[],pages=0;
 do{const query=new URLSearchParams({query:raw.replace(/^@/,""),first:"100"});if(cursor)query.set("after",cursor);const data=await nativeFetch("twitch",account.tokens,"search/channels?"+query);matches.push(...(data.data||[]));cursor=data.pagination?.cursor||"";pages++;}while(cursor&&pages<20);
 const normalized=raw.replace(/^@/,"").toLocaleLowerCase();
 const exact=matches.filter(item=>String(item.broadcaster_login||"").toLocaleLowerCase()===normalized||String(item.display_name||"").toLocaleLowerCase()===normalized);
 const chosen=exact.length===1?exact[0]:exact.length>1?null:matches.length===1?matches[0]:null;
 if(!chosen){if(exact.length>1||matches.length>1)throw new Error("Há mais de um canal correspondente na Twitch. Informe o link direto ou o ID do canal para evitar selecionar o canal errado.");throw new Error('A Twitch não encontrou um canal correspondente a "'+raw+'". Confira o nome, @login, link ou ID.');}
 return {id:chosen.id,login:chosen.broadcaster_login,name:chosen.display_name};
}
async function resolveNativeYouTubeChannel(account,input){
 let raw=String(input||"").trim(),segments=[],channelId="",handle="",urlLike=false;
 if(/^\d{20,}$/.test(raw))throw new Error("O ID do YouTube deve ser o ID de canal iniciado por UC, não um ID numérico.");
 urlLike=/^(?:https?:\/\/)?(?:(?:www|m)\.)?(?:youtube\.com|youtu\.be)(?:\/|$)/i.test(raw);
 if(urlLike){const parsed=new URL(/^https?:\/\//i.test(raw)?raw:"https://"+raw);if(!["youtube.com","www.youtube.com","m.youtube.com","youtu.be","www.youtu.be"].includes(parsed.hostname.toLowerCase()))throw new Error("Use um endereço oficial youtube.com ou youtu.be.");segments=parsed.pathname.split("/").filter(Boolean);}
 else if(/^UC[a-zA-Z0-9_-]{20,}$/.test(raw))channelId=raw;
 else if(raw.startsWith("@"))handle=raw.slice(1);
 else segments=raw.split("/").filter(Boolean);
 if(!channelId){const ci=segments.indexOf("channel");if(ci>=0)channelId=segments[ci+1]||"";}
 if(!handle)handle=segments.find(part=>part.startsWith("@"))?.slice(1)||"";
 let item=null;
 if(channelId){if(!/^UC[a-zA-Z0-9_-]{20,}$/.test(channelId))throw new Error("O ID do canal do YouTube deve começar com UC.");const details=await nativeFetch("youtube",account.tokens,"channels?"+new URLSearchParams({part:"snippet",id:channelId}));item=details.items?.[0]||null;}
 else if(handle){const details=await nativeFetch("youtube",account.tokens,"channels?"+new URLSearchParams({part:"snippet",forHandle:handle}));item=details.items?.[0]||null;}
 else{
  const query=urlLike?(segments[0]==="c"||segments[0]==="user"?segments[1]:segments[0]):raw;
  if(!query)throw new Error("Informe o nome, @handle, ID ou link do canal do YouTube.");
  let pageToken="",matches=[],pages=0;
  do{const params=new URLSearchParams({part:"snippet",type:"channel",maxResults:"50",q:query});if(pageToken)params.set("pageToken",pageToken);const data=await nativeFetch("youtube",account.tokens,"search?"+params);matches.push(...(data.items||[]));pageToken=data.nextPageToken||"";pages++;}while(pageToken&&pages<20);
  const normalized=query.replace(/^@/,"").toLocaleLowerCase();
  const exact=matches.filter(entry=>String(entry.snippet?.title||"").trim().toLocaleLowerCase()===normalized||String(entry.snippet?.customUrl||"").replace(/^@/,"").toLocaleLowerCase()===normalized);
  const chosen=exact.length===1?exact[0]:exact.length>1?null:matches.length===1?matches[0]:null;
  if(!chosen){if(exact.length>1||matches.length>1)throw new Error("Há mais de um canal correspondente no YouTube. Use o link /@handle ou o ID UC do canal.");throw new Error('O YouTube não encontrou um canal correspondente a "'+query+'". Confira o nome, handle, link ou ID.');}
  item=chosen;
 }
 if(!item)throw new Error("O YouTube não encontrou o canal solicitado ou a API não retornou acesso a ele.");
 return {id:item.id?.channelId||item.id,login:item.snippet?.customUrl||"",name:item.snippet?.title||"YouTube"};
}
async function getNativeModeratedChannels(account){
 let cursor="",channels=[],pages=0;
 do{const params=new URLSearchParams({user_id:account.accountId,first:"100"});if(cursor)params.set("after",cursor);const data=await nativeFetch("twitch",account.tokens,"moderation/channels?"+params);channels.push(...(data.data||[]));cursor=data.pagination?.cursor||"";pages++;}while(cursor&&pages<20);
 return channels.map(item=>({id:String(item.broadcaster_id),login:item.broadcaster_login,name:item.broadcaster_name})).filter(item=>item.id);
}
app.get("/api/mod-center/channels/moderated",async(req,res)=>{
 const user=readStudioSession(req);if(!user)return res.status(401).json({error:"authentication_required",message:"Sua sessão expirou. Entre novamente no Bob Lost Studio."});
 try{const account=await getNativePlatform(user,"twitch");const channels=await getNativeModeratedChannels(account);return res.json({channels});}
 catch(error){const message=String(error.message||"Falha ao consultar canais moderados.");return res.status(400).json({error:"moderated_channels_unavailable",message:message.toLowerCase().includes("scope")||message.toLowerCase().includes("oauth")?"A Twitch recusou a consulta. Desconecte e autorize novamente a Twitch para conceder o escopo de canais moderados. Detalhe: "+message:message});}
});
app.post("/api/mod-center/channels/import-moderated",async(req,res)=>{
 const user=readStudioSession(req);if(!user)return res.status(401).json({error:"authentication_required",message:"Sua sessão expirou. Entre novamente no Bob Lost Studio."});
 try{const account=await getNativePlatform(user,"twitch"),moderated=await getNativeModeratedChannels(account),existing=await getNativeChannels(user),known=new Set(existing.filter(item=>item.platform==="twitch").map(item=>String(item.provider_id))),added=[];
 for(const item of moderated){if(known.has(item.id))continue;const channel={id:stableChannelUuid("twitch",item.id),platform:"twitch",provider_id:item.id,login:item.login,display_name:item.name,custom_name:"",favorite:false,sort_order:existing.length+added.length,last_accessed_at:null};added.push(await saveNativeChannel(user,channel));}
 await recordNativeEvent(user,"twitch","channel","Importados "+added.length+" canal(is) em que a conta atua como moderadora.");
 return res.json({ok:true,added:added.length,channels:added,message:added.length+" canal(is) moderado(s) importado(s)."});
 }catch(error){const message=String(error.message||"Falha ao importar canais moderados.");return res.status(400).json({error:"moderated_channels_import_failed",message:message.includes("scope")||message.includes("OAuth")?"A Twitch recusou a importação. Reconecte a Twitch e aceite o acesso a canais moderados. Detalhe: "+message:message});}
});
app.post("/api/mod-center/channels/add",async(req,res)=>{
 const user=readStudioSession(req);if(!user)return res.status(401).json({error:"authentication_required",message:"Sua sessão expirou. Entre novamente no Bob Lost Studio."});
 const body=req.body&&typeof req.body==="object"?req.body:{},platform=String(body.platform||"").trim().toLowerCase(),input=String(body.input||"").trim(),custom=String(body.custom_name||"").trim().slice(0,80);
 if(!["twitch","youtube","kick"].includes(platform))return res.status(400).json({error:"invalid_platform",message:"Selecione Twitch, YouTube ou Kick."});
 if(!input)return res.status(400).json({error:"missing_channel",message:"Informe o nome, @handle, ID ou link do canal."});
 if(input.length>500)return res.status(400).json({error:"invalid_channel",message:"O endereço do canal ultrapassa 500 caracteres."});
 try{const account=platform==="kick"?null:await getNativePlatform(user,platform),found=platform==="kick"?await kickDeck.resolveChannel(user,input):platform==="twitch"?await resolveNativeTwitchChannel(account,input):await resolveNativeYouTubeChannel(account,input);
 if(!found?.id)throw new Error("A plataforma não retornou um identificador válido para o canal.");
 const channels=await getNativeChannels(user);const prior=channels.find(item=>item.platform===platform&&String(item.provider_id)===String(found.id));if(prior){if(platform!=="kick")throw new Error("Este canal já está na sua lista.");if(custom)prior.custom_name=custom;const channel=await saveNativeChannel(user,prior);return res.status(200).json({ok:true,channel,message:"Canal Kick cadastrado."});}
 const channel={id:stableChannelUuid(platform,found.id),platform,provider_id:String(found.id),login:found.login||"",display_name:found.name||found.login||"Canal",custom_name:custom,favorite:false,sort_order:channels.length,last_accessed_at:null,...(platform==="kick"?{previewOnly:true,readOnly:true}:{} )};
 const saved=await saveNativeChannel(user,channel);await recordNativeEvent(user,platform,"channel","Canal "+(custom||found.name)+" adicionado.");
 return res.status(201).json({ok:true,channel:saved,message:"Canal adicionado com sucesso."});
 }catch(error){const message=String(error?.message||"Não foi possível adicionar o canal.");console.warn("[MOD CENTER CHANNEL ADD]");return res.status(400).json({error:"channel_add_failed",message});}
});
app.post("/api/mod-center/channels/update",async(req,res)=>{const user=readStudioSession(req);if(!user)return res.status(401).json({error:"authentication_required"});const body=req.body||{};try{const channels=await getNativeChannels(user),channel=channels.find(item=>item.id===String(body.id||""));if(!channel)return res.status(404).json({error:"channel_not_found"});if(body.custom_name!==undefined)channel.custom_name=String(body.custom_name).trim().slice(0,80);if(body.favorite!==undefined)channel.favorite=Boolean(body.favorite);if(body.visit===true)channel.last_accessed_at=new Date().toISOString();await saveNativeChannel(user,channel);return res.json({ok:true});}catch(error){return res.status(400).json({error:"channel_update_failed",message:error.message});}});
app.post("/api/mod-center/channels/remove",async(req,res)=>{const user=readStudioSession(req);if(!user)return res.status(401).json({error:"authentication_required"});const id=String(req.body?.id||"");try{const channels=await getNativeChannels(user),channel=channels.find(item=>item.id===id);if(!channel)return res.status(404).json({error:"channel_not_found"});if(channel.platform==="kick"&&channel.is_owner)return res.status(409).json({message:"Desconecte a Kick em Conexões para retirar seu canal."});const rows=await allStudioConnections(user),row=rows.find(item=>item.kind==="other"&&item.label===nativeModLabel("CHANNEL ")+id);if(row)await callSyncFunction({action:"delete-connection",id:row.id},user.sid);await saveOtherConnection(user,{label:nativeModLabel("CHANNEL REMOVED ")+channel.platform+" "+channel.provider_id,publicValue:channel.provider_id,notes:{platform:channel.platform,provider_id:channel.provider_id,removed_at:new Date().toISOString()}},null);await recordNativeEvent(user,"studio","channel","Canal removido da lista do Studio.");return res.json({removed:true});}catch(error){return res.status(400).json({error:"channel_remove_failed",message:error.message});}});
app.post("/api/mod-center/channels/reorder",async(req,res)=>{const user=readStudioSession(req);if(!user)return res.status(401).json({error:"authentication_required"});const ids=req.body?.ids;if(!Array.isArray(ids)||ids.length>100)return res.status(400).json({error:"invalid_order"});try{const channels=await getNativeChannels(user);for(let i=0;i<ids.length;i++){const channel=channels.find(item=>item.id===ids[i]);if(channel){channel.sort_order=i;await saveNativeChannel(user,channel);}}return res.json({ok:true});}catch(error){return res.status(400).json({error:"channel_reorder_failed",message:error.message});}});
app.post("/api/mod-center/preferences",async(req,res)=>{const user=readStudioSession(req);if(!user)return res.status(401).json({error:"authentication_required"});const body=req.body&&typeof req.body==="object"&&!Array.isArray(req.body)?req.body:{};try{const current=normalizeModCenterPreferences(await getNativeSetting(user,"MOD CENTER PREFERENCES",{highlight_links:true,highlight_caps:true,notifications:true}));const value=normalizeModCenterPreferences({...current,...body},current);await saveNativeSetting(user,"MOD CENTER PREFERENCES",value);return res.json({saved:true,preferences:value});}catch(error){console.warn("[MOD CENTER PREFERENCES]");return res.status(502).json({error:"preferences_save_failed",message:"Não foi possível salvar as preferências do MOD CENTER."});}});
app.post("/api/mod-center/profile",async(req,res)=>{const user=readStudioSession(req);if(!user)return res.status(401).json({error:"authentication_required"});const name=String(req.body?.display_name||"").trim().slice(0,80);if(!name)return res.status(400).json({error:"invalid_profile"});try{await saveNativeSetting(user,"MOD CENTER PROFILE",{display_name:name});return res.json({saved:true});}catch(error){return res.status(502).json({error:"profile_save_failed"});}});
app.get("/api/mod-center/chat/messages",async(req,res)=>{res.set("Cache-Control","no-store");const user=readStudioSession(req);if(!user)return res.status(401).json({error:"authentication_required"});const id=String(req.query.channelId||"");if(!/^[0-9a-f-]{36}$/i.test(id))return res.status(400).json({error:"invalid_channel"});try{const {channel,account}=await nativeChannelContext(user,id,true,true);if(channel.platform==="kick"){const live=await kickDeck.live(channel);return res.json({messages:channel.is_owner&&live.status==="live"?kickDeck.messages(channel.provider_id):[],live:live.status==="live",streamId:live.streamId||"",startedAt:live.startedAt||""});}const live=await nativeChatIdentity(user,channel,account),messages=nativeChatHistory.read(user.email,id,live);return res.json({messages:messages.slice(-Math.max(1,Math.min(500,Number(req.query.limit)||250))),live:Boolean(live),streamId:live?.id||"",startedAt:live?.startedAt||""});}catch(error){return res.status(409).json({error:"channel_unavailable",message:error.message});}});
function nativeTwitchMessage(m,channel){
 const item={provider_message_id:String(m.id||"").slice(0,128),author_name:String(m.author||"").slice(0,100),content:String(m.content||"").slice(0,1000),author_platform_id:String(m.userId||m.author_platform_id||"").slice(0,128),received_at:String(m.time||new Date().toISOString()),platform:channel.platform,kind:String(m.kind||"chat").slice(0,40),badges:Array.isArray(m.badges)?m.badges.slice(0,12).filter(b=>b&&typeof b==="object").map(b=>({name:String(b.name||"").slice(0,80),version:String(b.version||"").slice(0,80)})):[],bits:Math.max(0,Number(m.bits)||0)};
 // Bound the optional emote tag to keep each volatile message small.
 if(channel.platform==="twitch"&&typeof m.emotes==="string"&&m.emotes.length<=512&&/^[A-Za-z0-9_:/,-]+$/.test(m.emotes)){
  if(JSON.stringify([{...item,emotes:m.emotes}]).length<=1900)item.emotes=m.emotes;
 }
 return item;
}
app.post("/api/mod-center/chat/ingest",async(req,res)=>{res.set("Cache-Control","no-store");const user=readStudioSession(req);if(!user)return res.status(401).json({error:"authentication_required"});const body=req.body||{};if(!/^[0-9a-f-]{36}$/i.test(String(body.channelId||""))||!Array.isArray(body.messages)||body.messages.length>100)return res.status(400).json({error:"invalid_messages"});try{const {channel,account}=await nativeChannelContext(user,body.channelId,false,true);if(channel.platform!=="twitch")return res.status(400).json({error:"wrong_platform"});const live=await nativeChatIdentity(user,channel,account);if(!live||body.streamId&&body.streamId!==live.id){nativeChatHistory.read(user.email,channel.id,live);return res.json({ok:true,live:Boolean(live),streamId:live?.id||"",accepted:false});}const incoming=body.messages.filter(m=>m?.id&&typeof m.time==="string").map(m=>nativeTwitchMessage(m,channel));nativeChatHistory.append(user.email,channel.id,live,incoming);return res.json({ok:true,live:true,streamId:live.id,accepted:true});}catch(error){return res.status(409).json({error:"channel_unavailable",message:error.message});}});
app.get("/api/mod-center/chat/poll",async(req,res)=>{res.set("Cache-Control","no-store");const user=readStudioSession(req);if(!user)return res.status(401).json({error:"authentication_required"});const id=String(req.query.channelId||""),pageToken=String(req.query.pageToken||"");if(!/^[0-9a-f-]{36}$/i.test(id)||pageToken.length>4096)return res.status(400).json({error:"invalid_channel"});try{const {channel,account}=await nativeChannelContext(user,id,false,true);if(channel.platform!=="youtube")return res.status(400).json({error:"wrong_platform"});const active=await findNativeYouTubeLive(account,channel);const identity=youtubeChatIdentity(active);if(!identity){nativeChatHistory.read(user.email,id,null);return res.json({live:false,videoId:active?.videoId||"",streamId:"",messages:[],nextPageToken:"",pollingIntervalMillis:15000});}const query=new URLSearchParams({liveChatId:active.liveChatId,part:"snippet,authorDetails",maxResults:"200"});if(pageToken&&(!req.query.videoId||req.query.videoId===active.videoId))query.set("pageToken",pageToken);const data=await nativeFetch("youtube",account.tokens,"liveChat/messages?"+query.toString()),messages=(data.items||[]).map(item=>{const author=item.authorDetails||{},badges=[];if(author.isChatOwner)badges.push({name:"owner"});if(author.isChatModerator)badges.push({name:"moderator"});if(author.isChatSponsor)badges.push({name:"member"});if(author.isVerified)badges.push({name:"verified"});return {id:item.id,userId:author.channelId||"",author:author.displayName||"Usuário",content:item.snippet?.textMessageDetails?.messageText||item.snippet?.displayMessage||"",time:item.snippet?.publishedAt||new Date().toISOString(),kind:item.snippet?.type||"chat",badges};});// Ordinary chat messages and provider chat events are never written to Supabase.
const latest=nativeYouTubeSearchCache.get(JSON.stringify([account.accountId,channel.provider_id]));
if(latest&&youtubeChatIdentity(latest.result)?.id!==identity.id)return res.status(409).json({error:"chat_broadcast_changed"});
const accepted=messages.filter(m=>m.id&&Number.isFinite(Date.parse(m.time))&&(!identity.startedAt||Date.parse(m.time)>=Date.parse(identity.startedAt)));
nativeChatHistory.append(user.email,id,identity,accepted.map(m=>({provider_message_id:m.id,author_name:m.author,content:m.content,author_platform_id:m.userId,received_at:m.time,platform:"youtube",kind:m.kind,badges:m.badges||[]})));
return res.json({live:true,videoId:active.videoId,streamId:identity.id,startedAt:identity.startedAt,messages:accepted,nextPageToken:data.nextPageToken||"",pollingIntervalMillis:Math.max(Number(data.pollingIntervalMillis||5000),3000)});}catch(error){return res.status(502).json({error:"youtube_chat_poll_failed",message:error.message});}});
app.post("/api/mod-center/chat/send",async(req,res)=>{const user=readStudioSession(req);if(!user)return res.status(401).json({error:"authentication_required"});const body=req.body||{};if(!/^[0-9a-f-]{36}$/i.test(String(body.channelId||""))||typeof body.message!=="string"||!body.message.trim()||body.message.length>500)return res.status(400).json({error:"invalid_message"});try{const {channel,account}=await nativeChannelContext(user,body.channelId,true);if(channel.platform==="kick"){const result=await kickDeck.send(user,channel.id,body.message,req);await recordNativeEvent(user,"kick","chat","Mensagem enviada no canal "+channel.display_name+".");return res.json(result);}if(channel.platform==="twitch"){const receipt=await nativeFetch("twitch",account.tokens,"chat/messages",{method:"POST",body:JSON.stringify({broadcaster_id:channel.provider_id,sender_id:account.accountId,message:body.message.trim()})});
if(receipt?.data?.[0]?.is_sent!==true)return res.status(502).json({error:"twitch_send_unconfirmed",message:receipt?.data?.[0]?.is_sent===false?"A Twitch recusou a mensagem. Verifique as restrições do chat.":"A Twitch não confirmou o envio. Confira o chat antes de tentar novamente."});
}else{const active=await findNativeYouTubeLive(account,channel);if(!active?.liveChatId)throw new Error("Este canal não possui transmissão ao vivo com chat ativo.");const receipt=await nativeFetch("youtube",account.tokens,"liveChat/messages?part=snippet",{method:"POST",body:JSON.stringify({snippet:{liveChatId:active.liveChatId,type:"textMessageEvent",textMessageDetails:{messageText:body.message.trim()}}})});
if(!receipt?.id)return res.status(502).json({error:"youtube_send_unconfirmed",message:"O YouTube não confirmou o envio. Confira o chat antes de tentar novamente."});
}await recordNativeEvent(user,channel.platform,"chat","Mensagem enviada no canal "+(channel.custom_name||channel.display_name)+".");return res.json({sent:true});}catch(error){return res.status(502).json({error:"chat_send_failed",message:error.message});}});
app.post("/api/mod-center/chat/delete",async(req,res)=>{const user=readStudioSession(req);if(!user)return res.status(401).json({error:"authentication_required"});const body=req.body||{};if(!/^[0-9a-f-]{36}$/i.test(String(body.channelId||""))||typeof body.messageId!=="string"||!body.messageId.trim())return res.status(400).json({error:"invalid_message"});try{const {channel,account}=await nativeChannelContext(user,body.channelId,true);if(channel.platform==="kick"){const result=await kickDeck.removeChat(user,channel.id,body.messageId,req);await recordNativeEvent(user,"kick","moderation","Mensagem excluída no canal "+channel.display_name+".");return res.json(result);}if(channel.platform==="twitch")await nativeFetch("twitch",account.tokens,"moderation/chat?"+new URLSearchParams({broadcaster_id:channel.provider_id,moderator_id:account.accountId,message_id:body.messageId}),{method:"DELETE"});else await nativeFetch("youtube",account.tokens,"liveChat/messages?id="+encodeURIComponent(body.messageId),{method:"DELETE"});nativeChatHistory.remove(user.email,channel.id,body.messageId);await recordNativeEvent(user,channel.platform,"moderation","Mensagem excluída no canal "+(channel.custom_name||channel.display_name)+".");return res.json({deleted:true});}catch(error){return res.status(502).json({error:"chat_delete_failed",message:error.message});}});
app.get("/api/mod-center/live",async(req,res)=>{res.set("Cache-Control","no-store");const user=readStudioSession(req);if(!user)return res.status(401).json({status:"error",error:"authentication_required",message:"Sua sessão expirou. Entre novamente."});const id=String(req.query.channelId||"");if(!/^[0-9a-f-]{36}$/i.test(id))return res.status(400).json({status:"error",error:"invalid_channel",message:"Canal inválido."});try{const {channel,account}=await nativeChannelContext(user,id,true,true);if(channel.platform==="kick")return res.json(await kickDeck.live(channel));if(channel.platform==="twitch"){const stream=await findNativeTwitchLive(user,account,channel),identity=twitchChatIdentity(stream);nativeChatHistory.read(user.email,id,identity);return res.json(stream?{status:"live",login:stream.user_login,title:stream.title,platform:"twitch",streamId:identity?.id||"",startedAt:identity?.startedAt||"",imageUrl:platformPreviewImage("twitch",stream)}:{status:"offline",platform:"twitch"});}const live=await findNativeYouTubeLive(account,channel),identity=youtubeChatIdentity(live);nativeChatHistory.read(user.email,id,identity);return res.json(live?{status:"live",title:live.title,videoId:live.videoId,streamId:identity?.id||"",startedAt:identity?.startedAt||"",platform:"youtube",embeddable:live.embeddable,privacy:live.privacy,imageUrl:platformPreviewImage("youtube",live)}:{status:"offline",platform:"youtube"});}catch(error){const message=String(error.message||"Falha desconhecida na verificação.").slice(0,240);console.warn("[LIVE STATUS]");return res.status(502).json({status:"error",error:"live_status_failed",message});}});
app.post("/api/mod-center/moderation/action",async(req,res)=>{const user=readStudioSession(req);if(!user)return res.status(401).json({error:"authentication_required"});const body=req.body||{},id=String(body.channelId||""),targetUserId=String(body.targetUserId||"").trim(),action=String(body.action||""),reason=String(body.reason||"Moderado pelo Bob Lost Studio").trim().slice(0,500);if(!/^[0-9a-f-]{36}$/i.test(id)||!targetUserId||targetUserId.length>128||!["timeout","ban","unban"].includes(action))return res.status(400).json({error:"invalid_moderation_request"});try{const {channel,account}=await nativeChannelContext(user,id,true);if(channel.platform==="kick"){const result=await kickDeck.moderate(user,channel.id,targetUserId,action,body.duration,reason,req);await recordNativeEvent(user,"kick","moderation","Ação "+action+" concluída no canal "+channel.display_name+".");return res.json(result);}if(channel.platform==="twitch"){const query=new URLSearchParams({broadcaster_id:channel.provider_id,moderator_id:account.accountId}),data={user_id:targetUserId,reason};if(action==="timeout")data.duration=Math.max(1,Math.min(1209600,Number(body.duration)||600));if(action==="unban"){query.set("user_id",targetUserId);await nativeFetch("twitch",account.tokens,"moderation/bans?"+query.toString(),{method:"DELETE"});}else{await nativeFetch("twitch",account.tokens,"moderation/bans?"+query.toString(),{method:"POST",body:JSON.stringify({data})});}}else{const active=await findNativeYouTubeLive(account,channel);if(!active?.liveChatId)throw new Error("O canal não possui chat ao vivo ativo.");if(action==="unban"){const list=await nativeFetch("youtube",account.tokens,"liveChat/bans?"+new URLSearchParams({liveChatId:active.liveChatId,part:"snippet"}));const ban=(list.items||[]).find(item=>item.snippet?.bannedUserDetails?.channelId===targetUserId);if(!ban)throw new Error("Usuário não está banido neste chat.");await nativeFetch("youtube",account.tokens,"liveChat/bans?id="+encodeURIComponent(ban.id),{method:"DELETE"});}else{const snippet={liveChatId:active.liveChatId,type:action==="timeout"?"temporary":"permanent",bannedUserDetails:{channelId:targetUserId}};if(action==="timeout")snippet.banDurationSeconds=Math.max(1,Math.min(1209600,Number(body.duration)||600));await nativeFetch("youtube",account.tokens,"liveChat/bans?part=snippet",{method:"POST",body:JSON.stringify({snippet})});}}await recordNativeEvent(user,channel.platform,"moderation",action+" aplicado em "+targetUserId+" no canal "+(channel.custom_name||channel.display_name)+".");return res.json({ok:true,action});}catch(error){return res.status(502).json({error:"moderation_action_failed",message:error.message});}});
app.post("/api/mod-center/moderation/clear",async(req,res)=>{const user=readStudioSession(req);if(!user)return res.status(401).json({error:"authentication_required"});const id=String(req.body?.channelId||"");if(!/^[0-9a-f-]{36}$/i.test(id))return res.status(400).json({error:"invalid_channel"});try{const {channel,account}=await nativeChannelContext(user,id,true);if(channel.platform!=="twitch")return res.status(501).json({error:"unsupported_platform",message:"A limpeza total por este recurso está disponível apenas na Twitch."});const query=new URLSearchParams({broadcaster_id:channel.provider_id,moderator_id:account.accountId});await nativeFetch("twitch",account.tokens,"moderation/chat?"+query.toString(),{method:"DELETE"});await recordNativeEvent(user,"twitch","moderation","Chat limpo no canal "+(channel.custom_name||channel.display_name)+".");return res.json({ok:true});}catch(error){return res.status(502).json({error:"moderation_clear_failed",message:error.message});}});
app.post("/api/mod-center/revoke",async(req,res)=>{const user=readStudioSession(req);if(!user)return res.status(401).json({error:"authentication_required"});try{const rows=await allStudioConnections(user);for(const row of rows.filter(item=>["twitch","youtube"].includes(item.kind)&&item.label===nativePlatformLabel(item.kind)))await changePlatformConnection(user,row,"disconnect");return res.json({revoked:true});}catch{return res.status(502).json({error:"disconnect_failed"});}});
function clipsOAuthSignature(nonce,user,origin,binding){return crypto.createHmac("sha256",process.env.SESSION_SECRET).update(nonce+"|"+user.email+"|"+origin+(binding?"|"+binding:"")).digest("base64url");}
function validClipsOAuthCookie(value,nonce,user,origin,binding){const parts=String(value||"").split(".");if(parts.length!==2||parts[0]!==nonce)return false;return safeEqual(parts[1],clipsOAuthSignature(nonce,user,origin,binding));}
const CLIPS_SERVICE_ORIGIN="https://bob-lost-clip.onrender.com";
app.get("/auth/clips",(req,res)=>{
 const user=readStudioSession(req);if(!user)return res.redirect(302,"/login?next=/auth/clips");
 const host=String(req.get("host")||"").toLowerCase(),origin="https://"+host;
 if(!["bob-lost-studio.onrender.com","bob-lost-studio-staging.onrender.com"].includes(host))return res.status(400).type("text").send("Origem do Studio não autorizada.");
 const nonce=crypto.randomBytes(24).toString("base64url"),signature=clipsOAuthSignature(nonce,user,origin,nativeStateBinding(req,"clips"));
 res.setHeader("Set-Cookie","bls_clips_oauth="+nonce+"."+signature+"; Max-Age=600; Path=/; HttpOnly; Secure; SameSite=Lax");
 const target=new URL("/auth/twitch",CLIPS_SERVICE_ORIGIN);target.searchParams.set("studio_origin",origin);target.searchParams.set("nonce",nonce);target.searchParams.set("studio_direct","1");
 return res.redirect(302,target.toString());
});
app.get("/auth/clips/callback",async(req,res)=>{
 res.set("Cache-Control","no-store");const user=readStudioSession(req),nonce=String(req.query.nonce||""),ticket=String(req.query.ticket||""),origin="https://"+String(req.get("host")||"").toLowerCase();

 if(!user)return res.status(401).type("text").send("Entre novamente no Bob Lost Studio e repita a autorização do CLIPS.");
 if(!/^[A-Za-z0-9_-]{20,80}$/.test(nonce)||!validClipsOAuthCookie(cookieValue(req,"bls_clips_oauth"),nonce,user,origin,nativeStateBinding(req,"clips")))return res.status(400).type("text").send("A autorização do CLIPS expirou ou não pertence a esta sessão do Studio.");
 res.append("Set-Cookie","bls_clips_oauth=; Max-Age=0; Path=/; HttpOnly; Secure; SameSite=Lax");
 if(req.query.error&&await nativeAuth.finish(req,res,"clips","cancelled"))return;
 if(req.query.error)return res.redirect(302,"/?clipsAuth="+(req.query.error==="denied"?"cancelled":"error"));
 if(!/^[a-f0-9]{64}$/.test(ticket))return res.redirect(302,"/?clipsAuth=error");
 try{
  const exchange=await fetch(CLIPS_SERVICE_ORIGIN+"/api/studio/exchange",{method:"POST",headers:{"Content-Type":"application/json","Accept":"application/json"},body:JSON.stringify({ticket,nonce}),signal:AbortSignal.timeout(15000),cache:"no-store",redirect:"error"});
  const data=await exchange.json().catch(()=>({}));if(!exchange.ok||typeof data.key!=="string"||!/^blc_[a-f0-9]{64}$/.test(data.key))throw new Error("O Bob Lost Clips não confirmou a credencial.");
  const connections=await callSyncFunction({action:"list-connections"},user.sid),existing=(connections.connections||[]).find(item=>item.kind==="clips");
  await callSyncFunction({action:"save-connection",id:existing?.id||"",kind:"clips",label:"BOB LOST CLIPS",endpoint:CLIPS_SERVICE_ORIGIN+"/api/clips/streamelements",publicValue:"studio-oauth",notes:"Credencial dedicada autorizada pelo fluxo nativo do Bob Lost Studio.",secretCiphertext:encryptConnectionSecret(data.key)},user.sid);
  await recordNativeEvent(user,"studio","clips","Bob Lost Clips conectado ao Studio.");
  if(await nativeAuth.finish(req,res,"clips","connected"))return;
  return res.redirect(302,"/?clipsAuth=connected");
 }catch(error){console.error("[CLIPS OAUTH CALLBACK]");if(await nativeAuth.finish(req,res,"clips","error"))return;return res.redirect(302,"/?clipsAuth=error");}
});
app.get("/api/connections",async(req,res)=>{const user=readStudioSession(req);res.set("Cache-Control","no-store");if(!user)return res.status(401).json({error:"authentication_required"});try{const data=await callSyncFunction({action:"list-connections"},user.sid);const connections=(data.connections||[]).filter(item=>!kickDeck.isStoredRow(item)).map(item=>{let secret="",secretInvalid=false,endpoint=item.endpoint||"",legacyKey="";try{secret=decryptConnectionSecret(item.secret_ciphertext);}catch{secretInvalid=true;}if(item.kind==="clips"&&endpoint){try{const parsed=new URL(endpoint);legacyKey=parsed.searchParams.get("key")||"";parsed.searchParams.delete("key");endpoint=parsed.toString();}catch{endpoint="";}}const {secret_ciphertext,...safe}=item;const effectiveSecret=secret||legacyKey;return {...safe,endpoint,secretConfigured:Boolean(effectiveSecret)||secretInvalid,secretMasked:effectiveSecret?"••••"+effectiveSecret.slice(-4):secretInvalid?"Chave inválida":""};});return res.json({connections});}catch(error){console.error("[CONNECTIONS] list failed");return res.status(502).json({error:"connections_unavailable"});}});
app.post("/api/connections",async(req,res)=>{const user=readStudioSession(req);res.set("Cache-Control","no-store");if(!user)return res.status(401).json({error:"authentication_required"});const body=req.body&&typeof req.body==="object"?req.body:{};try{let endpoint=String(body.endpoint||""),legacyKey="";if(String(body.kind||"")==="clips"&&endpoint){let parsed;try{parsed=new URL(endpoint);}catch{return res.status(400).json({error:"invalid_clip_endpoint",message:"Use uma URL HTTPS válida."});}if(parsed.protocol!=="https:")return res.status(400).json({error:"invalid_clip_endpoint",message:"Use uma URL HTTPS válida."});try{safeClipEndpoint(parsed.toString());}catch{return res.status(400).json({error:"invalid_clip_endpoint",message:"O endereço da API de clips não é permitido."});}legacyKey=parsed.searchParams.get("key")||"";parsed.searchParams.delete("key");endpoint=parsed.toString();}const payload={action:"save-connection",id:String(body.id||""),kind:String(body.kind||""),label:String(body.label||""),endpoint,publicValue:String(body.publicValue||""),notes:String(body.notes||""),clearSecret:body.clearSecret===true};if(typeof body.secret==="string"&&body.secret.length)payload.secretCiphertext=encryptConnectionSecret(body.secret);else if(body.clearSecret!==true&&String(body.kind||"")==="clips"){if(legacyKey)payload.secretCiphertext=encryptConnectionSecret(legacyKey);else if(body.id){const current=await callSyncFunction({action:"list-connections"},user.sid);const existing=(current.connections||[]).find(item=>item.id===String(body.id)&&item.kind==="clips");if(existing?.endpoint&&!existing.secret_ciphertext){try{const oldUrl=new URL(existing.endpoint),oldKey=oldUrl.searchParams.get("key")||"";if(oldKey)payload.secretCiphertext=encryptConnectionSecret(oldKey);}catch{}}}}const saved=await callSyncFunction(payload,user.sid);if(user.roomKey)publicChatConfigCache.delete(user.roomKey);return res.json(saved);}catch(error){console.error("[CONNECTIONS] save failed");return res.status(400).json({error:"connection_save_failed",message:"Não foi possível salvar essa conexão."});}});
app.post("/api/connections/:id/reveal",async(req,res)=>{const user=readStudioSession(req);res.set("Cache-Control","no-store");if(!user)return res.status(401).json({error:"authentication_required"});try{const data=await callSyncFunction({action:"get-connection",id:req.params.id},user.sid);if(data.connection?.kind!=="clips")return res.status(403).json({error:"secret_reveal_not_allowed"});return res.json({secret:decryptConnectionSecret(data.connection?.secret_ciphertext)});}catch(error){return res.status(404).json({error:"connection_not_found"});}});
app.delete("/api/connections/:id",async(req,res)=>{const user=readStudioSession(req);if(!user)return res.status(401).json({error:"authentication_required"});try{const deleted=await callSyncFunction({action:"delete-connection",id:req.params.id},user.sid);if(user.roomKey)publicChatConfigCache.delete(user.roomKey);return res.json(deleted);}catch(error){return res.status(404).json({error:"connection_not_found"});}});
app.get("/support",(req,res)=>{if(!readStudioSession(req))return res.redirect(302,"/login?next=/support");return res.sendFile(path.join(PUBLIC_DIR,"support.html"));});
app.get("/admin/support",async(req,res)=>{const user=readStudioSession(req);if(!user)return res.redirect(302,"/login?next=/admin/support");try{const access=await callSyncFunction({action:"validate-session"},user.sid);if(access.role!=="owner")return res.status(403).type("text").send("A Central de Suporte é exclusiva do proprietário.");return res.sendFile(path.join(PUBLIC_DIR,"admin-support.html"));}catch{return res.status(503).type("text").send("Não foi possível validar sua conta.");}});
app.post("/api/support/upload",express.raw({type:"application/octet-stream",limit:"3mb"}),async(req,res)=>{const user=readStudioSession(req);if(!user)return res.status(401).json({error:"authentication_required"});const mime=String(req.headers["x-file-type"]||"").toLowerCase();if(!Buffer.isBuffer(req.body)||!req.body.length||req.body.length>3*1024*1024)return res.status(400).json({error:"invalid_support_image"});try{return res.json(await callSyncFunction({action:"upload-support-image",mime,data:req.body.toString("base64")},user.sid));}catch(error){console.error("[SUPPORT] image upload failed");return res.status(502).json({error:"support_upload_failed",message:"Não foi possível anexar a captura de tela."});}});
app.post("/api/support",async(req,res)=>{const user=readStudioSession(req);if(!user)return res.status(401).json({error:"authentication_required"});const payload=req.body&&typeof req.body==="object"?req.body:{};const allowed=["create-ticket","list-my-tickets","list-tickets","get-ticket","reply-ticket","update-ticket-status"];if(!allowed.includes(payload.action))return res.status(400).json({error:"invalid_action"});try{return res.json(await callSyncFunction(payload,user.sid));}catch(error){console.error("[SUPPORT] request failed");return res.status(502).json({error:"support_request_failed",message:"Não foi possível concluir a solicitação de suporte."});}});
app.post("/api/studio/room",async(req,res)=>{const user=readStudioSession(req);if(!user)return res.status(401).json({error:"authentication_required"});try{const created=await callSyncFunction({action:"create-room"},user.sid);await callSyncFunction({action:"store-room-key",roomKey:created.roomKey,ciphertext:encryptConnectionSecret(created.roomKey)},user.sid);const refreshed=createStudioSession({...user,roomKey:created.roomKey});res.cookie(GOOGLE_SESSION_COOKIE,refreshed,{httpOnly:true,secure:true,sameSite:"lax",path:"/",maxAge:7*24*60*60*1000});return res.status(201).json({ok:true,url:"/studio/"+encodeURIComponent(created.roomKey)});}catch(error){return res.status(409).json({error:"room_create_failed",message:"Não foi possível criar a sala. Verifique se sua conta já possui um Studio."});}});
app.post("/api/studio/room/recover",async(req,res)=>{const user=readStudioSession(req);if(!user)return res.status(401).json({error:"authentication_required"});try{const stored=await callSyncFunction({action:"get-my-room-key"},user.sid);if(!stored.ciphertext)return res.status(404).json({error:"room_key_not_stored",message:"Abra uma vez o link antigo do seu Studio para registrar a recuperação segura."});const roomKey=decryptConnectionSecret(stored.ciphertext);const refreshed=createStudioSession({...user,roomKey});res.cookie(GOOGLE_SESSION_COOKIE,refreshed,{httpOnly:true,secure:true,sameSite:"lax",path:"/",maxAge:7*24*60*60*1000});return res.json({ok:true,url:"/studio/"+encodeURIComponent(roomKey)});}catch(error){return res.status(503).json({error:"room_recovery_failed",message:"Não foi possível recuperar o endereço do Studio."});}});


const clipRate=new Map(),clipInFlight=new Set();
app.get("/health",(_req,res)=>res.json({ok:true,service:"bob-lost-studio",audioRelay:"one-way-studio-to-audio-pcm16-24000"}));
if(liveRollout){
 const access=createLiveAccess(liveRollout,readStudioSession,sid=>callSyncFunction({action:"validate-session"},sid));
 require("./server/live-routes").mount(app,{readStudioSession,callSyncFunction,encryptConnectionSecret,decryptConnectionSecret,getNativePlatform,nativeFetch,recordNativeEvent},{secureIngestOnly:true,multiEnabled:process.env.BLS_STUDIO_MULTISTREAM_PILOT==="1",multiTargets:process.env.BLS_STUDIO_MULTISTREAM_TARGETS!=="0",recordingFacecam:process.env.BLS_STUDIO_RECORDING_FACECAM_PILOT==="1",access,nativePlatformLabel});
}
const CLIP_API_BASE="https://bob-lost-clip.onrender.com/api/clips/streamelements";
async function getClipApiCredential(user){
 const data=await callSyncFunction({action:"list-connections"},user.sid);
 const connection=(data.connections||[]).find(item=>item.kind==="clips");
 const custom=Boolean(connection?.endpoint);
 const endpointUrl=new URL(connection?.endpoint||CLIP_API_BASE);
 let key="";
 if(connection?.secret_ciphertext){
  try{key=decryptConnectionSecret(connection.secret_ciphertext);}
  catch{throw new Error("A chave da API de clips está inválida. Salve uma nova chave na conexão.");}
 }
 // Compatibilidade: chaves antigas podem estar na query da URL. Elas são migradas
 // para o campo criptografado quando a conexão for salva novamente.
 const legacyKey=endpointUrl.searchParams.get("key")||"";
 if(!key&&legacyKey)key=legacyKey;
 endpointUrl.searchParams.delete("key");
 // A legacy key can belong only to the verified Studio owner. A disconnected
 // personal integration must not silently become a different account.
 if(!connection && user.role==="owner" && process.env.BOB_LOST_CLIPS_API_KEY){
  const access=await callSyncFunction({action:"validate-session"},user.sid);
  if(access.valid===true && access.role==="owner" && access.email &&
     access.email.toLowerCase()===user.email.toLowerCase())key=process.env.BOB_LOST_CLIPS_API_KEY;
 }
 return {key,endpoint:endpointUrl.toString(),source:custom?"custom":"default",custom,connection};
}
function safeClipEndpoint(value){
 const url=new URL(value||CLIP_API_BASE);
 const host=url.hostname.toLowerCase();
 const privateHost=host==="localhost"||host.endsWith(".local")||host.endsWith(".internal")||host==="::1"||host.includes(":")||/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)||/^127\./.test(host)||/^10\./.test(host)||/^192\.168\./.test(host)||/^169\.254\./.test(host)||/^172\.(1[6-9]|2[0-9]|3[01])\./.test(host);
 if(url.protocol!=="https:"||url.username||url.password||url.hash||privateHost)throw new Error("Endpoint de clipes inválido.");
 return url;
}
function clipsApiOrigin(endpoint){
 const configured=safeClipEndpoint(endpoint);
 const standard=new URL(CLIP_API_BASE);
 if(configured.hostname!==standard.hostname)throw new Error("O histórico só está disponível para o Bob Lost Clips.");
 return configured.origin;
}
async function requestClipsApi(user,path,options={}){
 const credential=await getClipApiCredential(user);
 if(!credential.key)throw new Error("Configure uma chave individual do Bob Lost Clips para acessar o histórico.");
 const origin=clipsApiOrigin(credential.endpoint);
 const response=await fetch(new URL(path,origin),{
  method:options.method||"GET",
  headers:{"Accept":"application/json","Authorization":"Bearer "+credential.key,...(options.body?{"Content-Type":"application/json"}:{})},
  ...(options.body?{body:JSON.stringify(options.body)}:{}),
  signal:AbortSignal.timeout(20000),
  cache:"no-store",
  redirect:"error"
 });
 const data=await response.json().catch(()=>({}));
 return {response,data};
}
app.get("/api/clips/history",async(req,res)=>{
 res.set("Cache-Control","no-store");
 const user=readStudioSession(req);if(!user)return res.status(401).json({error:"authentication_required"});
 try{const {response,data}=await requestClipsApi(user,"/api/clips");return res.status(response.status).json(response.ok?data:{error:"clips_history_unavailable",message:"Não foi possível carregar o histórico de clips."});}
 catch(error){return res.status(502).json({error:"clips_history_unavailable",message:"Não foi possível carregar o histórico de clips."});}
});
app.get("/api/clips/:id",async(req,res)=>{
 res.set("Cache-Control","no-store");
 const user=readStudioSession(req);if(!user)return res.status(401).json({error:"authentication_required"});
 const id=String(req.params.id||"");if(!/^[A-Za-z0-9_-]{1,128}$/.test(id))return res.status(400).json({error:"invalid_clip_id"});
 try{const {response,data}=await requestClipsApi(user,"/api/clips/"+encodeURIComponent(id));return res.status(response.status).json(response.ok?data:{error:"clip_lookup_failed",message:"Não foi possível consultar este clip."});}
 catch(error){return res.status(502).json({error:"clip_lookup_failed",message:"Não foi possível consultar este clip."});}
});
app.get("/api/clip/management",async(req,res)=>{res.set("Cache-Control","no-store");const user=readStudioSession(req);if(!user)return res.status(401).json({error:"authentication_required"});try{const result=await requestClipsApi(user,"/api/studio/management");return res.status(result.response.status).json(result.data);}catch(error){return res.status(502).json({error:"clips_management_unavailable",message:error.message||"Não foi possível carregar o gerenciamento de clips."});}});
app.post("/api/clip/management/keys/:integration/reset",async(req,res)=>{res.set("Cache-Control","no-store");const user=readStudioSession(req);if(!user)return res.status(401).json({error:"authentication_required"});const integration=String(req.params.integration||"").toLowerCase();if(!["nightbot","streamelements","wizebot","generic"].includes(integration))return res.status(400).json({error:"invalid_integration"});try{const before=await requestClipsApi(user,"/api/studio/management");if(!before.response.ok)return res.status(before.response.status).json(before.data);const result=await requestClipsApi(user,"/api/studio/management/keys/"+integration+"/reset",{method:"POST",body:{expectedKeyId:req.body?.expectedKeyId}});if(!result.response.ok)return res.status(result.response.status).json(result.data);const credential=await getClipApiCredential(user);let studioCredentialUpdated=true;if(result.data.replacedKeyId&&Number(result.data.replacedKeyId)===Number(before.data.currentKeyId)){if(!credential.connection||!credential.connection.id){studioCredentialUpdated=false;}else{const current=credential.connection;try{await callSyncFunction({action:"save-connection",id:String(current.id),kind:"clips",label:String(current.label||"Bob Lost Clips API"),endpoint:String(credential.endpoint||CLIP_API_BASE),publicValue:String(current.public_value||""),notes:String(current.notes||""),secretCiphertext:encryptConnectionSecret(result.data.key)},user.sid);}catch(saveError){studioCredentialUpdated=false;console.error("[CLIPS] rotated key could not be saved to Studio connection");}}}return res.status(201).json({...result.data,studioCredentialUpdated});}catch(error){console.error("[CLIPS] key reset failed");return res.status(502).json({error:"clips_key_reset_failed",message:"Não foi possível reiniciar esta API. A conexão do Studio foi mantida."});}});
app.delete("/api/clip/management/keys/:id",async(req,res)=>{res.set("Cache-Control","no-store");const user=readStudioSession(req);if(!user)return res.status(401).json({error:"authentication_required"});const id=String(req.params.id||"");if(!/^[0-9]+$/.test(id))return res.status(400).json({error:"invalid_key_id"});try{const result=await requestClipsApi(user,"/api/studio/management/keys/"+encodeURIComponent(id),{method:"DELETE"});return res.status(result.response.status).json(result.data);}catch{return res.status(502).json({error:"clips_key_revoke_failed",message:"Não foi possível revogar esta chave."});}});
app.post("/api/clip/management/twitch/disconnect",async(req,res)=>{res.set("Cache-Control","no-store");const user=readStudioSession(req);if(!user)return res.status(401).json({error:"authentication_required"});try{const result=await requestClipsApi(user,"/api/studio/management/twitch/disconnect",{method:"POST"});return res.status(result.response.status).json(result.data);}catch{return res.status(502).json({error:"clips_twitch_disconnect_failed"});}});
app.post("/api/clip/management/revoke",async(req,res)=>{res.set("Cache-Control","no-store");const user=readStudioSession(req);if(!user)return res.status(401).json({error:"authentication_required"});try{const result=await requestClipsApi(user,"/api/studio/management/revoke",{method:"POST"});return res.status(result.response.status).json(result.data);}catch(error){return res.status(502).json({error:"clips_connection_revoke_failed",message:error.message||"Não foi possível revogar a conexão do CLIPS."});}});
app.get("/api/clip/service-health",async(req,res)=>{const user=readStudioSession(req);if(!user)return res.status(401).json({error:"authentication_required"});try{const response=await fetch("https://bob-lost-clip.onrender.com/health",{cache:"no-store",signal:AbortSignal.timeout(8000)});const data=await response.json().catch(()=>({}));return res.status(response.ok?200:502).json({online:response.ok,service:data.service||"bob-lost-clip",checkedAt:new Date().toISOString()});}catch{return res.status(502).json({online:false,checkedAt:new Date().toISOString()});}});
app.get("/api/clip/status",async(req,res)=>{
 res.set("Cache-Control","no-store");
 const user=readStudioSession(req);if(!user)return res.status(401).json({configured:false,error:"authentication_required"});
 try{const credential=await getClipApiCredential(user);return res.json({configured:credential.custom||Boolean(credential.key),source:credential.source||null});}
 catch(error){console.error("[CLIPS] status failed");return res.status(502).json({configured:false,error:"clip_status_unavailable"});}
});
app.post("/api/clip",async(req,res)=>{
 res.set("Cache-Control","no-store");
 const user=readStudioSession(req);if(!user)return res.status(401).json({ok:false,error:"authentication_required"});
 const accountKey=String(user.email||"").toLowerCase();
 const now=Date.now(),last=clipRate.get(accountKey)||0;
 if(now-last<30000)return res.status(429).json({ok:false,error:"rate_limited",message:"Aguarde 30 segundos antes de criar outro clipe."});
 if(clipInFlight.has(accountKey))return res.status(429).json({ok:false,error:"clip_in_progress",message:"Já existe uma solicitação de clipe em andamento."});
 clipRate.set(accountKey,now);clipInFlight.add(accountKey);
 try{
  const clipName=typeof req.body?.name==="string"?req.body.name.trim().slice(0,100):"";
  const credential=await getClipApiCredential(user);
  if(!credential.custom&&!credential.key)return res.status(503).json({ok:false,error:"clip_api_not_configured",message:"O serviço padrão de clips está indisponível no momento."});
  const url=safeClipEndpoint(credential.endpoint);
  const standardHost=new URL(CLIP_API_BASE).hostname;
  if(credential.key&&url.hostname===standardHost){
   const {response:clipResponse,data:clipData}=await requestClipsApi(user,"/api/clips",{method:"POST",body:{hasDelay:false,...(clipName?{name:clipName}:{})}});
   const clipId=String(clipData?.clip?.id||"");
   const ok=clipResponse.status===202&&/^[A-Za-z0-9_-]{1,128}$/.test(clipId);
   return res.status(ok?200:502).json({ok,clipId:ok?clipId:null,clipUrl:ok?"https://clips.twitch.tv/"+clipId:null,message:clipData?.message||"A API não confirmou a criação do clip."});
  }
  if(credential.key)url.searchParams.set("key",credential.key);
  const response=await fetch(url,{method:"GET",headers:{"Accept":"text/plain"},signal:AbortSignal.timeout(45000),cache:"no-store",redirect:"error"});
  const message=(await response.text()).slice(0,2000);
  const match=message.match(/https?:\/\/clips\.twitch\.tv\/[A-Za-z0-9_-]+/i);
  const ok=response.ok&&Boolean(match)&&/clip criado com sucesso/i.test(message);
  return res.status(ok?200:502).json({ok,clipUrl:match?.[0]||null,message:message||"A API não retornou uma resposta."});
 }catch(error){
  console.error("Bob Lost Clips integration error");
  return res.status(502).json({ok:false,error:"clip_api_unavailable",message:"Não foi possível alcançar a API de clips. Verifique a conexão e tente novamente."});
 }finally{clipInFlight.delete(accountKey);}
});
app.get("/chat-view-room/:key",async(req,res)=>{const key=String(req.params.key||"");if(!/^[a-zA-Z0-9_-]{4,80}$/.test(key))return res.status(400).type("text").send("Chave de sala inválida.");try{await getPublicChatConfig(key);res.set("Cache-Control","no-store, no-cache, must-revalidate");res.set("X-Frame-Options","SAMEORIGIN");return res.sendFile(path.join(PUBLIC_DIR,"chat.html"));}catch{return res.status(404).type("text").send("Sala de chat não encontrada.");}});
app.get("/chat-view/:channel",(req,res)=>{const channel=String(req.params.channel||"").toLowerCase();if(!/^[a-z0-9_]{1,25}$/.test(channel))return res.status(400).type("text").send("Canal inválido.");res.set("Cache-Control","no-store, no-cache, must-revalidate");res.set("X-Frame-Options","SAMEORIGIN");return res.sendFile(path.join(PUBLIC_DIR,"chat.html"));});
const youtubeChatCache=new Map();
function cachePublicYoutube(key,value){youtubeChatCache.delete(key);youtubeChatCache.set(key,value);while(youtubeChatCache.size>128)youtubeChatCache.delete(youtubeChatCache.keys().next().value);}
function extractJsonObject(source,marker){
 const at=source.indexOf(marker);if(at<0)return null;const start=source.indexOf("{",at+marker.length);if(start<0)return null;
 let depth=0,inString=false,escaped=false;
 for(let i=start;i<source.length;i++){const c=source[i];if(inString){if(escaped)escaped=false;else if(c==="\\")escaped=true;else if(c==='"')inString=false;continue;}if(c==='"'){inString=true;continue;}if(c==="{")depth++;else if(c==="}"&&--depth===0){try{return JSON.parse(source.slice(start,i+1));}catch{return null;}}}
 return null;
}
function findLiveChatContinuation(value,inChat=false){
 if(!value||typeof value!=="object")return "";
 if(Array.isArray(value)){for(const item of value){const found=findLiveChatContinuation(item,inChat);if(found)return found;}return "";}
 for(const [key,item] of Object.entries(value)){
  if(inChat&&key==="continuation"&&typeof item==="string"&&item)return item;
  const found=findLiveChatContinuation(item,inChat||key==="liveChatRenderer");if(found)return found;
 }
 return "";
}
function collectYoutubeMessages(actions){
 const out=[];
 for(const action of actions||[]){const item=action?.addChatItemAction?.item||action?.addChatItemAction?.replacementItem;
  const r=item?.liveChatTextMessageRenderer||item?.liveChatPaidMessageRenderer||item?.liveChatMembershipItemRenderer;
  if(!r)continue;
  const text=Array.isArray(r.message?.runs)?r.message.runs.map(x=>x.text||x.emoji?.shortcuts?.[0]||"").join(""):(r.message?.simpleText||r.headerSubtext?.simpleText||"");
  if(text)out.push({user:r.authorName?.simpleText||"usuário",text,color:""});
 }
 return out;
}
async function sendYoutubeChat({handle="",channelId="",videoId:requestedVideoId=""},continuation,cursorVideoId,res){
 try{
  if((handle&&!/^[A-Za-z0-9._-]{1,100}$/.test(handle))||(channelId&&!/^UC[A-Za-z0-9_-]{22}$/.test(channelId))||(requestedVideoId&&!/^[A-Za-z0-9_-]{11}$/.test(requestedVideoId))||(!handle&&!channelId&&!requestedVideoId))return res.status(400).json({status:"error",error:"invalid_channel"});
  const cacheKey=JSON.stringify([handle,channelId,requestedVideoId]);
  let meta=youtubeChatCache.get(cacheKey);
  if(!meta||Date.now()-meta.at>(meta.status==="offline"||meta.chatAvailable===false?30000:45000)){
   const pageUrl=requestedVideoId?"https://www.youtube.com/watch?v="+encodeURIComponent(requestedVideoId):channelId?"https://www.youtube.com/channel/"+encodeURIComponent(channelId)+"/live":"https://www.youtube.com/@"+encodeURIComponent(handle)+"/live";
   const page=await fetch(pageUrl,{redirect:"follow",headers:{"User-Agent":"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36","Accept-Language":"pt-BR,pt;q=0.9,en;q=0.8"},signal:AbortSignal.timeout(15000),cache:"no-store"});
   const pageText=await page.text();
   if(!page.ok)throw new Error("Não consegui abrir a página da live do YouTube (HTTP "+page.status+").");
   const playerResponse=extractJsonObject(pageText,"ytInitialPlayerResponse =")||extractJsonObject(pageText,'"ytInitialPlayerResponse":');
   const details=playerResponse?.microformat?.playerMicroformatRenderer?.liveBroadcastDetails,video=playerResponse?.videoDetails;
   const videoId=String(video?.videoId||new URL(page.url).searchParams.get("v")||requestedVideoId||"");
   // No evidence is not an offline result. Replay/upcoming/non-live
   // responses must never create a live chat session.
   const liveConfirmed=details?.isLiveNow===true||video?.isLive===true;
   if(liveConfirmed&&(details?.isLiveNow===false||playerResponse?.playabilityStatus?.status==="LIVE_STREAM_OFFLINE"))throw new Error("O YouTube devolveu sinais contraditórios de transmissão.");
   if(details?.isLiveNow===false||playerResponse?.playabilityStatus?.status==="LIVE_STREAM_OFFLINE"||(video?.isLiveContent===false&&!liveConfirmed)){
    meta={at:Date.now(),status:"offline",live:false,videoId:"",continuation:"",messages:[],pollingIntervalMillis:15000};cachePublicYoutube(cacheKey,meta);
    const {at,...result}=meta;return res.json(result);
   }
   if(!liveConfirmed||!videoId||!/^[A-Za-z0-9_-]{11}$/.test(videoId))throw new Error("Não foi possível confirmar uma transmissão ao vivo do YouTube.");
   if(channelId&&video?.channelId!==channelId)throw new Error("O YouTube retornou uma transmissão de outro canal.");
   const key=pageText.match(/"INNERTUBE_API_KEY":"([^"]+)"/)?.[1];
   const context=extractJsonObject(pageText,'"INNERTUBE_CONTEXT":');
   const initial=extractJsonObject(pageText,"ytInitialData =")||extractJsonObject(pageText,'"ytInitialData":');
   const nextContinuation=findLiveChatContinuation(initial);
   if(!pageText.includes("liveChatRenderer")||!key||!context||!nextContinuation){
    meta={at:Date.now(),status:"live",live:true,chatAvailable:false,videoId,continuation:"",messages:[],pollingIntervalMillis:15000,message:"A live está ativa, mas não disponibiliza chat público."};cachePublicYoutube(cacheKey,meta);
    const {at,...result}=meta;return res.json(result);
   }
   meta={at:Date.now(),status:"live",live:true,chatAvailable:true,videoId,key,context,continuation:nextContinuation};cachePublicYoutube(cacheKey,meta);
  }
  if(meta.status==="offline"||meta.chatAvailable===false){const {at,...result}=meta;return res.json(result);}
  const nextToken=String(cursorVideoId===meta.videoId&&continuation?continuation:meta.continuation).slice(0,5000);
  const response=await fetch("https://www.youtube.com/youtubei/v1/live_chat/get_live_chat?key="+encodeURIComponent(meta.key),{method:"POST",headers:{"Content-Type":"application/json","User-Agent":"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36","Origin":"https://www.youtube.com","Referer":"https://www.youtube.com/watch?v="+meta.videoId},body:JSON.stringify({context:meta.context,continuation:nextToken}),signal:AbortSignal.timeout(15000),cache:"no-store"});
  if(!response.ok)throw new Error("YouTube respondeu HTTP "+response.status);
  const data=await response.json(),live=data.continuationContents?.liveChatContinuation;
  if(!live){youtubeChatCache.delete(cacheKey);throw new Error("O YouTube não confirmou a continuidade do chat ao vivo.");}
  const next=(live.continuations||[]).map(x=>x.invalidationContinuationData?.continuation||x.timedContinuationData?.continuation||x.reloadContinuationData?.continuation).find(Boolean)||nextToken;
  return res.json({status:"live",live:true,chatAvailable:true,videoId:meta.videoId,continuation:next,messages:collectYoutubeMessages(live.actions)});
 }catch(error){console.error("[YOUTUBE CHAT]");return res.status(502).json({status:"error",error:"youtube_chat_unavailable",message:error.message||"Chat do YouTube indisponível."});}
}
const publicChatConfigCache=new Map();
async function getPublicChatConfig(roomKey){const cached=publicChatConfigCache.get(roomKey);if(cached&&Date.now()-cached.at<30000)return cached.data;const data=await callSyncFunction({action:"get-public-chat-config",roomKey});publicChatConfigCache.delete(roomKey);publicChatConfigCache.set(roomKey,{at:Date.now(),data});while(publicChatConfigCache.size>256)publicChatConfigCache.delete(publicChatConfigCache.keys().next().value);return data;}
app.get("/api/chat/config/:key",async(req,res)=>{
 res.set("Cache-Control","no-store");const key=String(req.params.key||"");
 if(!/^[a-zA-Z0-9_-]{4,80}$/.test(key))return res.status(400).json({error:"invalid_room_key"});
 try{return res.json(await getPublicChatConfig(key));}
 catch(error){return res.status(404).json({error:"chat_config_not_found"});}
});
app.get("/api/chat/youtube-room/:key",async(req,res)=>{
 res.set("Cache-Control","no-store");const key=String(req.params.key||"");
 if(!/^[a-zA-Z0-9_-]{4,80}$/.test(key))return res.status(400).json({error:"invalid_room_key"});
 try{
  const config=await getPublicChatConfig(key);
  let handle=String(config.youtubeHandle||""),channelId=String(config.youtubeChannelId||"");const videoId=String(config.youtubeVideoId||"");
  // Accept the old Edge schema during the web-first rollout: an OAuth UC ID
  // mislabeled as a handle must still be resolved through /channel/.
  if(!channelId&&/^UC[A-Za-z0-9_-]{22}$/.test(handle)){channelId=handle;handle="";}
  if(!handle&&!channelId&&!videoId)return res.json({status:"unconfigured",live:false,messages:[],message:"Canal do YouTube não configurado para esta conta."});
  // The room capability selects the provider, never a caller-supplied target.
  return sendYoutubeChat({handle,channelId,videoId},String(req.query.continuation||""),String(req.query.cursorVideoId||""),res);
 }catch(error){return res.status(404).json({error:"chat_config_not_found",message:"Não foi possível localizar a configuração de chat desta sala."});}
});
app.get("/api/chat/youtube/:handle",async(req,res)=>{
 res.set("Cache-Control","no-store");
 const handle=String(req.params.handle||"").toLowerCase(),requestedVideoId=String(req.query.videoId||"").trim();
 if(handle!=="ttv_boblost")return res.status(400).json({error:"invalid_channel"});
 if(requestedVideoId&&!/^[A-Za-z0-9_-]{11}$/.test(requestedVideoId))return res.status(400).json({error:"invalid_video_id"});
 // Keep the existing explicitly allowlisted legacy URL, without opening an unrestricted public proxy.
 return sendYoutubeChat({handle,videoId:requestedVideoId},String(req.query.continuation||""),String(req.query.cursorVideoId||""),res);
});
app.get("/countdown/:key",(_req,res)=>res.sendFile(path.join(PUBLIC_DIR,"countdown.html")));
app.get("/studio/:key",async(req,res)=>{const user=readStudioSession(req);if(!user)return res.redirect(302,"/login?next="+encodeURIComponent(req.originalUrl));const roomKey=String(req.params.key||"");if(!/^[a-zA-Z0-9_-]{4,80}$/.test(roomKey))return res.status(400).type("text").send("Sala inválida.");res.set("Cache-Control","no-store, no-cache, must-revalidate");res.set("Pragma","no-cache");const activeLive=Boolean(liveRollout?.accepts(req)&&liveRollout.permits(user));
 const consoleEnabled=process.env.BLS_STUDIO_CONSOLE_LAYOUT!=="0";
 if(!activeLive&&!consoleEnabled)return res.sendFile(path.join(PUBLIC_DIR,"index.html"));
 const html=await require("fs/promises").readFile(path.join(PUBLIC_DIR,"index.html"),"utf8").catch(()=>null);
 if(!html)return res.sendStatus(503);
 return res.type("html").send(renderStudioDocument(html,{activeLive,consoleEnabled,recordingFacecam:process.env.BLS_STUDIO_RECORDING_FACECAM_PILOT==='1'}));
});

app.get("/output/:key",async(req,res)=>{
 const key=String(req.params.key||"");
 console.log("[OUTPUT] page requested");
 res.set("Cache-Control","no-store, no-cache, must-revalidate");
 res.set("Pragma","no-cache");
 if(!/^[a-zA-Z0-9_-]{4,80}$/.test(key))return res.status(400).send("Invalid output key");
 try{
  // Entrega a cena salva no próprio HTML: o Browser Source não precisa esperar WebSocket.
  const state=await ensureRoomLoaded(key);
  const html=await require("fs/promises").readFile(path.join(PUBLIC_DIR,"index.html"),"utf8");
  const safeState=JSON.stringify(state).replace(/</g,"\\u003c");
  const boot='<script>window.__BOB_LOST_OUTPUT_BOOT__='+safeState+';</script>';
  return res.type("html").send(html.replace("</head>",boot+"</head>"));
 }catch(error){
  console.error("[OUTPUT] initial state load failed");
  return res.status(503).type("text").send("BOB LOST STUDIO: não foi possível carregar a cena salva. Atualize a fonte após a conexão ser restabelecida.");
 }
});
app.get("/audio/:key",(_req,res)=>res.sendFile(path.join(PUBLIC_DIR,"index.html")));
app.get("/",(req,res)=>{const user=readStudioSession(req);if(user?.roomKey&&/^[a-zA-Z0-9_-]{4,80}$/.test(user.roomKey))return res.redirect(302,"/studio/"+encodeURIComponent(user.roomKey));return res.redirect(302,"/welcome");});
const defaultState=()=>({currentScene:null,scenes:[],deck:[],cameraUrl:"",layers:[],settings:{stinger:{type:"slide",duration:4200,entryMs:850,holdMs:2500,exitMs:850,cut:50,volume:.7,imageUrl:"",audioUrl:""}},updatedAt:Date.now()});
const rooms=new Map(),clients=new Map(),roomLoads=new Map(),updateQueues=new Map();
// Transporte de voz 1:1 por sala: impede sessões/fontes duplicadas de somarem a mesma voz.
const audioPublishers=new Map(),audioReceivers=new Map();
const countdownStates=new Map();
const activeSceneTransitions=new Map();
async function callSyncFunction(payload,sessionToken){
 const queryPayload=payload.action==="list-connections"?{...payload,excludeChatHistory:true}:payload;
 const body=sessionToken?{...queryPayload,sessionToken}:queryPayload;
 const response=await fetch(SUPABASE_SYNC_URL,{...(typeof studioEnvironment!=="undefined"&&studioEnvironment.staging?{redirect:"error"}:{}),method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body),signal:AbortSignal.timeout(15000)});
 const raw=await response.text();let data={};try{data=raw?JSON.parse(raw):{};}catch{}
 if(payload.action==="validate-session"){
  if((response.status===401&&data?.error==="session_invalid")||
     (response.status===403&&data?.error==="account_not_authorized"))return {valid:false};
  if(response.ok&&typeof data?.valid!=="boolean")throw new Error("Invalid session validation response");
 }
 if(payload.action==="revoke-session"&&response.status===401&&data?.error==="session_invalid")return {ok:true};
 if(!response.ok&&payload.action==="change-platform-connection"){
  const changed=response.status===409&&data?.error==="connection_changed";
  const error=new Error(changed?"A conexão mudou. Atualize e tente novamente.":"Não foi possível alterar a conexão.");
  if(changed)error.code="connection_changed";
  throw error;
 }
 if(!response.ok)throw new Error("Supabase "+payload.action+" failed: HTTP "+response.status);
 if(payload.action==="list-connections"&&Array.isArray(data.connections))data.connections=data.connections.filter(row=>!(row.kind==="other"&&/^MOD CENTER (?:STAGING )?CHAT /.test(String(row.label||"")))&&!(typeof studioEnvironment!=="undefined"&&studioEnvironment.staging&&row.kind==="clips"));
 return data;
}
async function loadPersistentState(key){
 const data=await callSyncFunction({action:"load",roomKey:key});
 if(!data.state||!Array.isArray(data.state.scenes)||!Array.isArray(data.state.layers))throw new Error("Supabase returned an invalid room state");
 return data.state;
}
async function ensureRoomLoaded(key){
 if(rooms.has(key))return rooms.get(key);
 if(!roomLoads.has(key)){
  const loading=loadPersistentState(key).then(state=>{rooms.set(key,state);return state;}).finally(()=>roomLoads.delete(key));
  roomLoads.set(key,loading);
 }
 return roomLoads.get(key);
}
app.get("/api/state/:key",async(req,res)=>{
 const key=String(req.params.key||"");
 res.set("Cache-Control","no-store, no-cache, must-revalidate");
 res.set("Pragma","no-cache");
 if(!/^[a-zA-Z0-9_-]{4,80}$/.test(key))return res.status(400).json({error:"invalid_room_key"});
 try{
  const state=await ensureRoomLoaded(key);
  const active=activeSceneTransitions.get(key);
  const elapsedMs=active?Date.now()-active.startedAt:0;
  const transition=active&&elapsedMs<active.config.duration?{...active,elapsedMs}:null;
  return res.json({state,...(transition?{transition}:{})});
 }catch(error){
  console.error("Output state endpoint error");
  return res.status(503).json({error:"state_unavailable"});
 }
});
async function savePersistentState(key,state,sessionToken){
 const data=await callSyncFunction({action:"save",roomKey:key,state},sessionToken);
 if(data.ok!==true)throw new Error("Supabase did not confirm the save");
}
function sanitizeState(incoming){
 const rawScenes=Array.isArray(incoming.scenes)?incoming.scenes.slice(0,20):[];
 const seenScenes=new Set();
 const scenes=rawScenes.map((scene,index)=>{
  let id=String(scene?.id||"scene-"+index).slice(0,64);
  if(seenScenes.has(id))id=(id.slice(0,54)+"-"+index).slice(0,64);
  seenScenes.add(id);
  return {id,name:String(scene?.name||"Cena").trim().slice(0,40)||"Cena",orientation:scene?.orientation==="portrait"?"portrait":"landscape",defaultLayers:Array.isArray(scene?.defaultLayers)?scene.defaultLayers.slice(0,80):undefined};
 });
 const sceneIds=new Set(scenes.map(scene=>scene.id));
 const requestedScene=String(incoming.currentScene||"");
 const currentScene=sceneIds.has(requestedScene)?requestedScene:null;
 const safeHttps=value=>{
  if(typeof value!=="string"||!value.trim())return "";
  try{const url=new URL(value);return url.protocol==="https:"?value.slice(0,2048):"";}catch{return "";}
 };
 const safeChatHttps=value=>{
  if(typeof value!=="string")return "";
  const exact=value.trim();
  if(!exact)return "";
  try{const url=new URL(exact);if(url.protocol!=="https:")return "";return url.toString().slice(0,4096);}catch{return "";}
 };
 const cameraUrl=safeHttps(incoming.cameraUrl);
 const seenLayers=new Set(),screenScenes=new Set();
 const layers=(Array.isArray(incoming.layers)?incoming.layers.slice(0,80):[]).map((layer,index)=>{
  let id=String(layer?.id||"layer-"+index).slice(0,50);
  if(seenLayers.has(id))id=(id.slice(0,38)+"-"+index).slice(0,50);
  seenLayers.add(id);
  const type=["image","iframe","text","camera","countdown","screen"].includes(layer?.type)?layer.type:"image";
  const sceneId=String(layer?.sceneId||"");
  if(!sceneIds.has(sceneId))return null;
  if(type==="screen"){if(screenScenes.has(sceneId))return null;screenScenes.add(sceneId);}
  const rawSrc=typeof layer?.src==="string"?layer.src:"";const isImageData=type==="image"&&rawSrc.length<=700000&&/^data:image\/(?:webp|png|jpeg|gif);base64,[A-Za-z0-9+/=]+$/.test(rawSrc);const src=(type==="text"||type==="camera"||type==="screen")?"":(isImageData?rawSrc:(type==="iframe"?safeChatHttps(rawSrc):safeHttps(rawSrc)));
  const text=typeof layer?.text==="string"?layer.text.slice(0,500):"";
  if(!["text","camera","countdown","screen"].includes(type)&&!src)return null;
  if(type==="text"&&!text.trim())return null;
  const durationMinutes=type==="countdown"?Math.max(1,Math.min(1440,Number(layer?.durationMinutes)||5)):undefined;const timerStatus=type==="countdown"&&["idle","running","paused","finished"].includes(layer?.timerStatus)?layer.timerStatus:"idle";const remainingSeconds=type==="countdown"?Math.max(0,Math.min(86400,Math.floor(Number(layer?.remainingSeconds??(durationMinutes*60))||0))):undefined;const endsAt=type==="countdown"&&timerStatus==="running"&&Number.isFinite(Number(layer?.endsAt))?Math.max(0,Math.min(Date.now()+86400000,Number(layer.endsAt))):null;const finishedAt=type==="countdown"&&timerStatus==="finished"&&Number.isFinite(Number(layer?.finishedAt))?Math.max(0,Math.min(Date.now(),Number(layer.finishedAt))):null;return {id,type,sceneId,src,text:type==="screen"?"":text,...(type==="countdown"?{durationMinutes,timerStatus,remainingSeconds,endsAt,finishedAt}:{}),name:String(layer?.name||"Camada").slice(0,100),color:/^#[0-9a-f]{6}$/i.test(layer?.color||"")?layer.color:"#ffffff",fontSize:Math.max(8,Math.min(240,Number(layer?.fontSize)||56)),cameraDeviceId:type==="camera"?String(layer?.cameraDeviceId||"").slice(0,256):"",cameraStreamId:type==="camera"?String(layer?.cameraStreamId||"camera").slice(0,64):"",mirror:type==="camera"&&layer?.mirror===true,visible:type==="screen"?true:layer?.visible!==false,locked:layer?.locked===true,...projectSceneLayerFields(layer,type),x:Math.max(0,Math.min(100,Number(layer?.x)||0)),y:Math.max(0,Math.min(100,Number(layer?.y)||0)),width:Math.max(1,Math.min(100,Number(layer?.width)||30)),height:Math.max(1,Math.min(200,Number(layer?.height)||20))};
 }).filter(Boolean);
 const rawDeck=Array.isArray(incoming.deck)?incoming.deck:[];
 const deck=[...new Set(rawDeck.map(id=>String(id)).filter(id=>sceneIds.has(id)))].slice(0,20);
 const rawSettings=incoming.settings&&typeof incoming.settings==="object"?incoming.settings:{};const rawStinger=rawSettings.stinger&&typeof rawSettings.stinger==="object"?rawSettings.stinger:{};const rawCountdown=rawSettings.countdown&&typeof rawSettings.countdown==="object"?rawSettings.countdown:{};const entryMs=Math.max(250,Math.min(3000,Number(rawStinger.entryMs)||850)),holdMs=Math.max(1000,Math.min(10000,Number(rawStinger.holdMs)||2500)),exitMs=Math.max(250,Math.min(3000,Number(rawStinger.exitMs)||850));const stinger={type:["slide","wipe","flash"].includes(rawStinger.type)?rawStinger.type:"slide",duration:entryMs+holdMs+exitMs,entryMs,holdMs,exitMs,cut:Math.max(10,Math.min(90,Number(rawStinger.cut)||50)),volume:Math.max(0,Math.min(1,Number(rawStinger.volume??0.7))),imageUrl:safeHttps(rawStinger.imageUrl),audioUrl:safeHttps(rawStinger.audioUrl)};const countdownStatus=["idle","running","paused","finished"].includes(rawCountdown.status)?rawCountdown.status:"idle";const countdown={status:countdownStatus,remainingSeconds:Math.max(0,Math.min(86400,Math.floor(Number(rawCountdown.remainingSeconds??300)||0))),endsAt:countdownStatus==="running"&&Number.isFinite(Number(rawCountdown.endsAt))?Math.max(0,Math.min(Date.now()+86400000,Number(rawCountdown.endsAt))):null,finishedAt:countdownStatus==="finished"&&Number.isFinite(Number(rawCountdown.finishedAt))?Math.max(0,Math.min(Date.now(),Number(rawCountdown.finishedAt))):null};return {currentScene,scenes,deck,cameraUrl,layers:scenes.length?layers:[],settings:{stinger,countdown},updatedAt:Date.now()};
}
const cameraPublishers=new Map();
function send(ws,payload){if(ws.readyState===WebSocket.OPEN)ws.send(JSON.stringify(payload));}
function sendRoomState(ws,state){
 send(ws,ws.sceneEditor?{type:"state",state,sceneVersions:sceneVersions(state)}:{type:"state",state});
}
function broadcast(key){const state=rooms.get(key);if(state)for(const client of clients.get(key)||[])sendRoomState(client,state);}
function broadcastAudioListeners(key){
 const roomClients=clients.get(key)||[];
 const receiver=audioReceivers.get(key);
 const count=receiver&&receiver.readyState===WebSocket.OPEN?1:0;
 for(const client of roomClients)if(client.clientType==="studio")send(client,{type:"audio-listeners",count});
}

const heartbeat=setInterval(()=>{
 for(const ws of wss.clients){
  if(ws.isAlive===false){ws.terminate();continue;}
  ws.isAlive=false;
  ws.ping();
 }
},30000);
wss.on("close",()=>clearInterval(heartbeat));
wss.on("connection",ws=>{
 ws.isAlive=true;
 ws.on("pong",()=>{ws.isAlive=true;});
});
server.on("upgrade",async(request,socket,head)=>{
 if(studioEnvironment.staging&&(request.headers.host!==new URL(studioEnvironment.origin).host||request.headers["x-forwarded-proto"]!=="https"))return socket.destroy();
 const url=new URL(request.url,"http://localhost"),match=url.pathname.match(/^\/ws\/([a-zA-Z0-9_-]{4,80})$/);
 if(!match)return socket.destroy();
 const key=match[1],requestedType=url.searchParams.get("type"),clientType=["output","audio","countdown"].includes(requestedType)?requestedType:"studio";if(clientType==="output"||clientType==="audio")console.log("[OUTPUT] websocket upgrade requested",clientType);
 let session=null;
 if(clientType==="studio"){
  session=readStudioSession(request);
  if(!session){socket.write("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");return socket.destroy();}
  try{const access=await callSyncFunction({action:"authorize-room",roomKey:key},session.sid);if(access.authorized!==true){socket.write("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");return socket.destroy();}}catch{socket.write("HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n");return socket.destroy();}
 }
 const roomClients=clients.get(key)||new Set();if(roomClients.size>=8)return socket.destroy();
 wss.handleUpgrade(request,socket,head,ws=>{ws.roomKey=key;ws.clientType=clientType;ws.sessionToken=session?.sid||"";ws.sceneEditor=clientType==="studio"&&url.searchParams.get("editor")==="scene";console.log("[WS] connected",clientType);wss.emit("connection",ws);});
});
wss.on("connection",ws=>{
 ws._socket?.setNoDelay(true);
 const key=ws.roomKey;
 if(!clients.has(key))clients.set(key,new Set());
 clients.get(key).add(ws);
 const ready=ensureRoomLoaded(key);
 ready.then(state=>sendRoomState(ws,state)).catch(error=>{console.error("Persistent load error");send(ws,{type:"error",error:"persistence_unavailable"});ws.close(1011,"Persistent storage unavailable");});
 if(ws.clientType==="countdown"||ws.clientType==="studio"){ready.then(state=>{const timer=state.settings?.countdown||countdownStates.get(key)||{status:"idle",remainingSeconds:300,endsAt:null,finishedAt:null};countdownStates.set(key,timer);send(ws,{type:"countdown-state",timer});}).catch(()=>{});}
 if(ws.clientType==="audio"){
  const previousReceiver=audioReceivers.get(key);
  if(previousReceiver&&previousReceiver!==ws)previousReceiver.audioReceiver=false;
  audioReceivers.set(key,ws);ws.audioReceiver=true;
  send(ws,{type:"audio-transport",status:"ready",sampleRate:24000});
 }
 if(ws.clientType==="studio")for(const peer of clients.get(key)||[])if(peer!==ws&&peer.clientType==="output"&&peer.readyState===WebSocket.OPEN)send(ws,{type:"rtc-ready",from:"output"});
 broadcastAudioListeners(key);
 ws.on("message",(raw,isBinary)=>{
  if(isBinary){
   if(ws.clientType!=="studio"||raw.length>64*1024)return;
   const currentPublisher=audioPublishers.get(key);
   if(currentPublisher&&currentPublisher!==ws&&currentPublisher.readyState===WebSocket.OPEN&&Date.now()-(currentPublisher.lastAudioPacketAt||0)<5000)return;
   audioPublishers.set(key,ws);
   ws.lastAudioPacketAt=Date.now();
   const receiver=audioReceivers.get(key);
   if(receiver?.audioReceiver===true&&receiver.readyState===WebSocket.OPEN){
    if(receiver.bufferedAmount>192*1024){
     receiver.terminate();
    }else if(receiver.bufferedAmount>48*1024){
     if(!receiver.audioBackpressureSince)receiver.audioBackpressureSince=Date.now();
     if(Date.now()-receiver.audioBackpressureSince>1200)receiver.terminate();
    }else{
     receiver.audioBackpressureSince=0;
     try{receiver.send(raw,{binary:true},error=>{if(error)receiver.terminate();});}catch{receiver.terminate();}
    }
   }
   return;
  }
  let message;try{message=JSON.parse(raw.toString());}catch{return;}
  if(!message||typeof message!=="object")return;
  if(ws.clientType==="studio"&&message.type==="countdown-state"){
   const timer=message.timer&&typeof message.timer==="object"?message.timer:{};
   const status=["idle","running","paused","finished"].includes(timer.status)?timer.status:"idle";
   const remainingSeconds=Math.max(0,Math.min(10800,Math.floor(Number(timer.remainingSeconds)||0)));
   const endsAt=status==="running"?Math.max(Date.now(),Math.min(Date.now()+10800000,Number(timer.endsAt)||Date.now())):null;
   const finishedAt=status==="finished"?Math.max(0,Math.min(Date.now(),Number(timer.finishedAt)||Date.now())):null;
   const safeTimer={status,remainingSeconds,endsAt,finishedAt};
   countdownStates.set(key,safeTimer);
   const previous=updateQueues.get(key)||Promise.resolve();
   const next=previous.catch(()=>{}).then(async()=>{await ready;const current=rooms.get(key)||defaultState();const updated={...current,settings:{...(current.settings||{}),countdown:safeTimer},updatedAt:Date.now()};await savePersistentState(key,updated,ws.sessionToken);rooms.set(key,updated);broadcast(key);});
   updateQueues.set(key,next);
   next.catch(error=>console.error("[COUNTDOWN] Persistent save error")).finally(()=>{if(updateQueues.get(key)===next)updateQueues.delete(key);});
   for(const peer of clients.get(key)||[])if(peer!==ws&&peer.readyState===WebSocket.OPEN)send(peer,{type:"countdown-state",timer:safeTimer});
   send(ws,{type:"countdown-state",timer:safeTimer});
   return;
  }

  if(ws.clientType==="studio"&&message.type==="camera-publisher-claim"){
   const requestId=typeof message.requestId==="string"?message.requestId.slice(0,64):"";
   if(!requestId)return;
   const current=cameraPublishers.get(key);
   const ok=!current||current===ws||current.readyState!==WebSocket.OPEN;
   if(ok)cameraPublishers.set(key,ws);
   send(ws,{type:"camera-publisher-result",requestId,ok});
   return;
  }
  if(ws.clientType==="studio"&&message.type==="camera-publisher-release"){
   if(cameraPublishers.get(key)===ws)cameraPublishers.delete(key);
   return;
  }
  if(message.type==="rtc"&&["studio","output"].includes(ws.clientType)){
   let publisher=cameraPublishers.get(key);
   if(ws.clientType==="studio"){
    if(!publisher&&message.signal?.description?.type==="offer"){cameraPublishers.set(key,ws);publisher=ws;}
    if(publisher!==ws)return;
    for(const peer of clients.get(key)||[])if(peer.clientType==="output"&&peer.readyState===WebSocket.OPEN)send(peer,{type:"rtc",from:"studio",signal:message.signal});
   }else if(publisher?.readyState===WebSocket.OPEN)send(publisher,{type:"rtc",from:"output",signal:message.signal});
   return;
  }
  if(message.type==="rtc-ready"&&ws.clientType==="output"){
   const current=cameraPublishers.get(key);
   for(const peer of clients.get(key)||[])if(peer.clientType==="studio"&&(!current||peer===current)&&peer.readyState===WebSocket.OPEN)send(peer,{type:"rtc-ready",from:"output"});
   return;
  }
  if(ws.clientType==="studio"&&message.type==="deck-facecam"){
   const requestId=typeof message.requestId==="string"?message.requestId.slice(0,64):"";
   if(!requestId)return;
   const reply=(ok)=>send(ws,{type:"deck-facecam-result",requestId,ok});
   const now=Date.now();
   if(now-(ws.lastDeckFacecamAt||0)<500){reply(false);return;}
   ws.lastDeckFacecamAt=now;
   const previous=updateQueues.get(key)||Promise.resolve();
   const next=previous.catch(()=>{}).then(async()=>{
    await ready;
    const updated=updateDeckFacecam(rooms.get(key),message);
    if(!updated){reply(false);return;}
    await savePersistentState(key,updated,ws.sessionToken);
    rooms.set(key,updated);
    broadcast(key);
    reply(true);
   });
   updateQueues.set(key,next);
   next.catch(()=>reply(false)).finally(()=>{if(updateQueues.get(key)===next)updateQueues.delete(key);});
   return;
  }
  if(ws.clientType==="studio"&&message.type==="scene-switch"){
   const incoming=message.state,nextSceneId=String(message.nextSceneId||"");
   console.log("[SCENE] switch received",Boolean(incoming));
   const cfg=message.config&&typeof message.config==="object"?message.config:{};
   const safeImage=typeof message.imageUrl==="string"&&/^https:\/\//i.test(message.imageUrl)?message.imageUrl.slice(0,2048):"";
   const safeAudio=typeof message.audioUrl==="string"&&/^https:\/\//i.test(message.audioUrl)?message.audioUrl.slice(0,2048):"";
   if(!incoming||!Array.isArray(incoming.scenes)||!Array.isArray(incoming.layers))return;
   const previous=updateQueues.get(key)||Promise.resolve();
   const next=previous.catch(()=>{}).then(async()=>{
    await ready;
    const nextState=preserveGlobalCamera(sanitizeState(incoming),rooms.get(key));
    if(nextState.currentScene!==nextSceneId||!nextState.scenes.some(scene=>scene.id===nextSceneId))throw new Error("Invalid target scene");
    const entryMs=Math.max(250,Math.min(3000,Number(cfg.entryMs)||850));
    const holdMs=Math.max(1000,Math.min(10000,Number(cfg.holdMs)||2500));
    const exitMs=Math.max(250,Math.min(3000,Number(cfg.exitMs)||850));
    const total=entryMs+holdMs+exitMs;
    const transition={type:"transition",nextSceneId,config:{type:["slide","wipe","flash"].includes(cfg.type)?cfg.type:"slide",duration:total,entryMs,holdMs,exitMs,cut:Math.max(10,Math.min(90,Number(cfg.cut)||50)),volume:Math.max(0,Math.min(1,Number(cfg.volume)||0))},imageUrl:safeImage,audioUrl:safeAudio};
    // Keep database latency outside the visible animation. Publish at the configured cut.
    await savePersistentState(key,nextState,ws.sessionToken);
    transition.id=crypto.randomUUID();transition.startedAt=Date.now();
    activeSceneTransitions.set(key,transition);
    for(const peer of clients.get(key)||[])if((peer.clientType==="output"||peer.clientType==="audio")&&peer.readyState===WebSocket.OPEN)send(peer,transition);
    const cutMs=Math.round(total*transition.config.cut/100);
    const started=performance.now();
    await new Promise(resolve=>setTimeout(resolve,cutMs));
    rooms.set(key,nextState);
    console.log("[SCENE] persisted scene published at cut","outputClients",[...(clients.get(key)||[])].filter(client=>client.clientType==="output"&&client.readyState===WebSocket.OPEN).length);
    send(ws,{type:"saved",updatedAt:nextState.updatedAt});
    broadcast(key);
    await new Promise(resolve=>setTimeout(resolve,Math.max(0,total-(performance.now()-started))));
    if(activeSceneTransitions.get(key)===transition)activeSceneTransitions.delete(key);
   });
   updateQueues.set(key,next);
   next.catch(error=>{console.error("[SCENE] switch failed");send(ws,{type:"error",error:"scene_switch_failed"});if(rooms.has(key))send(ws,{type:"state",state:rooms.get(key)});}).finally(()=>{if(updateQueues.get(key)===next)updateQueues.delete(key);});
   return;
  }
  if(ws.clientType==="studio"&&message.type==="transition"){const nextSceneId=String(message.nextSceneId||"");const cfg=message.config&&typeof message.config==="object"?message.config:{};const safeImage=typeof message.imageUrl==="string"&&/^https:\/\//i.test(message.imageUrl)?message.imageUrl.slice(0,2048):"";const safeAudio=typeof message.audioUrl==="string"&&/^https:\/\//i.test(message.audioUrl)?message.audioUrl.slice(0,2048):"";if((rooms.get(key)?.scenes||[]).some(scene=>scene.id===nextSceneId)){for(const peer of clients.get(key)||[])if((peer.clientType==="output"||peer.clientType==="audio")&&peer.readyState===WebSocket.OPEN)send(peer,{type:"transition",nextSceneId,config:{type:["slide","wipe","flash"].includes(cfg.type)?cfg.type:"slide",duration:5000,cut:Math.max(10,Math.min(90,Number(cfg.cut)||50)),volume:Math.max(0,Math.min(1,Number(cfg.volume)||0))},imageUrl:safeImage,audioUrl:safeAudio});}return;}
  if(message.type==="scene-edit"){
   if(!ws.sceneEditor||!ws.sessionToken)return;
   const requestId=message.requestId;
   if(typeof requestId!=="string"||!/^[A-Za-z0-9_-]{1,64}$/.test(requestId))return;
   const reply=(error,state=rooms.get(key))=>send(ws,{type:"scene-edit-result",requestId,ok:!error,
    ...(error?{error}:{}),...(state?{state,sceneVersions:sceneVersions(state)}:{})});
   const now=Date.now();
   if(ws.sceneEditInFlight||now-(ws.lastSceneEditAt||0)<120){reply("scene_rate_limited");return;}
   ws.sceneEditInFlight=true;ws.lastSceneEditAt=now;
   const previous=updateQueues.get(key)||Promise.resolve();
   const next=previous.catch(()=>{}).then(async()=>{
    await ready;
    const edit=applySceneEdit(rooms.get(key),message,sanitizeState);
    if(!edit.state){reply(edit.error);return;}
    // The existing store verifies the current session and room owner on every save.
    await savePersistentState(key,edit.state,ws.sessionToken);
    rooms.set(key,edit.state);
    reply(null,edit.state);
    broadcast(key);
   });
   updateQueues.set(key,next);
   next.catch(()=>{console.error("[SCENE EDIT] persistent save failed");reply("scene_save_failed");})
    .finally(()=>{ws.sceneEditInFlight=false;if(updateQueues.get(key)===next)updateQueues.delete(key);});
   return;
  }
  if(ws.clientType!=="studio"||message.type!=="update")return;
  const now=Date.now();if(!ws.lastUpdateAt)ws.lastUpdateAt=0;if(now-ws.lastUpdateAt<120){send(ws,{type:"error",error:"update_rate_limited"});return;}ws.lastUpdateAt=now;
  const incoming=message.state;
  if(!incoming||!Array.isArray(incoming.scenes)||!Array.isArray(incoming.layers))return;
  const previous=updateQueues.get(key)||Promise.resolve();
  const next=previous.catch(()=>{}).then(async()=>{
   await ready;
   const state=preserveGlobalCamera(sanitizeState(incoming),rooms.get(key));
   await savePersistentState(key,state,ws.sessionToken);
   rooms.set(key,state);
   broadcast(key);
   send(ws,{type:"saved",updatedAt:state.updatedAt});
  });
  updateQueues.set(key,next);
  next.catch(error=>{console.error("Persistent save error");send(ws,{type:"error",error:"save_failed"});if(rooms.has(key))send(ws,{type:"state",state:rooms.get(key)});}).finally(()=>{if(updateQueues.get(key)===next)updateQueues.delete(key);});
 });
 ws.on("close",()=>{console.log("[WS] disconnected",ws.clientType);clients.get(key)?.delete(ws);if(clients.get(key)?.size===0)clients.delete(key);if(cameraPublishers.get(key)===ws)cameraPublishers.delete(key);if(audioPublishers.get(key)===ws)audioPublishers.delete(key);if(audioReceivers.get(key)===ws)audioReceivers.delete(key);if(ws.clientType==="audio")broadcastAudioListeners(key);});
});
server.listen(PORT,"0.0.0.0",()=>console.log("Bob Lost Studio listening on "+PORT));
