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
const STAGING_SYNC_URL="https://wxhmdvbsktdtdtzeweru.supabase.co/functions/v1/studio-sync-staging";
const PRODUCTION_SYNC_URL="https://wxhmdvbsktdtdtzeweru.supabase.co/functions/v1/studio-sync-v2";
// Staging may override its isolated function URL; production is pinned to the versioned
// session-auth endpoint so the legacy studio-sync function remains untouched during rollout.
const SUPABASE_SYNC_URL=process.env.STUDIO_STAGING==="true"?(process.env.SUPABASE_SYNC_URL||STAGING_SYNC_URL):(process.env.SUPABASE_SYNC_URL_V2||PRODUCTION_SYNC_URL);
app.disable("x-powered-by");
app.use(express.json({limit:"1mb"}));
app.use((req,res,next)=>{res.setHeader("X-Content-Type-Options","nosniff");res.setHeader("Referrer-Policy","strict-origin-when-cross-origin");res.setHeader("Permissions-Policy","camera=(self), microphone=(self), geolocation=()");next();});
app.use(async(req,res,next)=>{const ownerPages=["/admin.html","/admin-support.html"];const protectedPath=req.path==="/"||req.path==="/index.html"||req.path==="/admin/support"||req.path==="/support"||req.path==="/support.html"||req.path==="/welcome"||req.path==="/welcome.html"||ownerPages.includes(req.path)||/^\/studio\/[a-zA-Z0-9_-]{4,80}$/.test(req.path);if(!protectedPath)return next();const user=readStudioSession(req);if(!user)return res.redirect(302,"/login?next="+encodeURIComponent(req.originalUrl||"/"));try{const check=await callSyncFunction({action:"validate-session"},user.sid);if(check.valid!==true){res.clearCookie(GOOGLE_SESSION_COOKIE,{httpOnly:true,secure:true,sameSite:"lax",path:"/"});return res.redirect(302,"/login?next="+encodeURIComponent(req.originalUrl||"/"));}if(ownerPages.includes(req.path)&&check.role!=="owner")return res.status(404).type("text").send("Página não encontrada.");}catch(error){console.error("[AUTH] request validation failed:",error.message);return res.status(503).type("text").send("Não foi possível validar sua sessão. Tente novamente.");}if(req.path==="/index.html")return res.redirect(302,"/");if(req.path==="/support.html")return res.redirect(302,"/support");if(req.path==="/welcome.html")return res.redirect(302,"/welcome");if(req.path==="/admin-support.html")return res.redirect(302,"/admin/support");next();});
app.use(express.static(PUBLIC_DIR,{etag:true,maxAge:"1h",index:false,setHeaders:(res,filePath)=>{if(/\.(?:html|js|css)$/.test(filePath)||filePath.endsWith("/sw.js")||filePath.endsWith("/pwa-update.js"))res.setHeader("Cache-Control","no-cache, must-revalidate");}}));
app.get("/login",(_req,res)=>res.sendFile(path.join(PUBLIC_DIR,"login.html")));
app.get("/welcome",(req,res)=>{if(!readStudioSession(req))return res.redirect(302,"/login?next=/welcome");return res.sendFile(path.join(PUBLIC_DIR,"welcome.html"));});

const GOOGLE_REDIRECT_URI=process.env.GOOGLE_REDIRECT_URI||"https://bob-lost-studio.onrender.com/auth/google/callback";
const GOOGLE_SESSION_COOKIE="bob_studio_session";
const GOOGLE_STATE_COOKIE="bob_google_oauth_state";
const GOOGLE_NEXT_COOKIE="bob_google_oauth_next";
const googleOAuth=new OAuth2Client(process.env.GOOGLE_CLIENT_ID,process.env.GOOGLE_CLIENT_SECRET,GOOGLE_REDIRECT_URI);
function cookieValue(req,name){
 const raw=String(req.headers.cookie||"");
 for(const part of raw.split(";")){const item=part.trim();const at=item.indexOf("=");if(at>0&&item.slice(0,at)===name)return decodeURIComponent(item.slice(at+1));}
 return "";
}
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
  return payload;
 }catch{return null;}
}
app.get("/auth/google",(req,res)=>{
 res.set("Cache-Control","no-store");
 if(!process.env.GOOGLE_CLIENT_ID||!process.env.GOOGLE_CLIENT_SECRET||!process.env.SESSION_SECRET||process.env.SESSION_SECRET.length<32){
  return res.status(503).type("text").send("Login Google ainda não configurado no servidor.");
 }
 const state=crypto.randomBytes(32).toString("base64url");
 const requestedNext=String(req.query.next||"/");
 const nextPath=requestedNext.startsWith("/")&&!requestedNext.startsWith("//")&&!requestedNext.startsWith("/login")?requestedNext:"/";
 res.cookie(GOOGLE_NEXT_COOKIE,nextPath,{httpOnly:true,secure:true,sameSite:"lax",path:"/auth/google",maxAge:10*60*1000});
 res.cookie(GOOGLE_STATE_COOKIE,state,{httpOnly:true,secure:true,sameSite:"lax",path:"/auth/google",maxAge:10*60*1000});
 const params=new URLSearchParams({client_id:process.env.GOOGLE_CLIENT_ID,redirect_uri:GOOGLE_REDIRECT_URI,response_type:"code",scope:"openid email profile",state,prompt:"select_account"});
 return res.redirect("https://accounts.google.com/o/oauth2/v2/auth?"+params.toString());
});
app.get("/auth/google/callback",async(req,res)=>{
 res.set("Cache-Control","no-store");
 const clearState=()=>{res.clearCookie(GOOGLE_STATE_COOKIE,{httpOnly:true,secure:true,sameSite:"lax",path:"/auth/google"});};
 const clearNext=()=>res.clearCookie(GOOGLE_NEXT_COOKIE,{httpOnly:true,secure:true,sameSite:"lax",path:"/auth/google"});
 if(req.query.error){clearState();clearNext();return res.status(400).type("text").send("A autenticação Google foi cancelada ou recusada.");}
 const receivedState=String(req.query.state||""),savedState=cookieValue(req,GOOGLE_STATE_COOKIE),code=String(req.query.code||"");
 const nextPath=cookieValue(req,GOOGLE_NEXT_COOKIE)||"/";
 clearState();clearNext();
 if(!receivedState||!savedState||!safeEqual(receivedState,savedState)||!code)return res.status(400).type("text").send("Não foi possível validar a solicitação de login. Tente novamente.");
 if(!process.env.GOOGLE_CLIENT_ID||!process.env.GOOGLE_CLIENT_SECRET||!process.env.SESSION_SECRET||process.env.SESSION_SECRET.length<32)return res.status(503).type("text").send("Login Google ainda não configurado no servidor.");
 try{
  const {tokens}=await googleOAuth.getToken({code,redirect_uri:GOOGLE_REDIRECT_URI});
  if(!tokens.id_token)throw new Error("Google não retornou um ID token.");
  const ticket=await googleOAuth.verifyIdToken({idToken:tokens.id_token,audience:process.env.GOOGLE_CLIENT_ID});
  const identity=ticket.getPayload();
  if(!identity?.sub||!identity.email||identity.email_verified!==true)throw new Error("A conta Google não foi verificada.");
  const account=await callSyncFunction({action:"create-session",idToken:tokens.id_token});
  if(typeof account.sessionToken!=="string"||!account.sessionToken)throw new Error("A conta não foi autorizada para o Studio.");
  let destination=nextPath.startsWith("/")&&!nextPath.startsWith("//")?nextPath:"/";
  let roomKey=destination.match(/^\/studio\/([a-zA-Z0-9_-]{4,80})(?:[/?#]|$)/)?.[1]||"";
  if(destination==="/"&&!roomKey){
   const roomStatus=await callSyncFunction({action:"get-room-status"},account.sessionToken);
   if(!roomStatus.hasRoom&&account.role!=="owner"){
    const created=await callSyncFunction({action:"create-room"},account.sessionToken);
    roomKey=created.roomKey;
    if(process.env.STUDIO_STAGING!=="true")await callSyncFunction({action:"store-room-key",roomKey,ciphertext:encryptConnectionSecret(roomKey)},account.sessionToken);
   }else{
    const stored=await callSyncFunction({action:"get-my-room-key"},account.sessionToken);
    if(stored.ciphertext)roomKey=decryptConnectionSecret(stored.ciphertext);
    else{
     // Legacy Studio used the fixed public slug; verify ownership before restoring it.
     const legacy=await callSyncFunction({action:"authorize-room",roomKey:"boblost-demo"},account.sessionToken);
     if(legacy.authorized===true)roomKey="boblost-demo";
    }
   }
   destination=roomKey?"/studio/"+encodeURIComponent(roomKey):"/welcome";
  }
  if(roomKey){
   if(process.env.STUDIO_STAGING!=="true")await callSyncFunction({action:"store-room-key",roomKey,ciphertext:encryptConnectionSecret(roomKey)},account.sessionToken);
  }
  const session=createStudioSession({sub:identity.sub,email:String(identity.email).toLowerCase(),name:identity.name,picture:identity.picture,sid:account.sessionToken,role:account.role,roomKey});
  res.cookie(GOOGLE_SESSION_COOKIE,session,{httpOnly:true,secure:true,sameSite:"lax",path:"/",maxAge:7*24*60*60*1000});
  return res.redirect(destination);
 }catch(error){
  console.error("[GOOGLE OAUTH] callback failed:",error instanceof Error?error.message:"unknown");
  return res.status(401).type("text").send("Não foi possível concluir o login Google. Tente novamente.");
 }
});

const YOUTUBE_REDIRECT_URI=process.env.YOUTUBE_REDIRECT_URI||"https://bob-lost-studio.onrender.com/api/public/oauth/youtube/return";
const YOUTUBE_STATE_COOKIE="bob_youtube_oauth_state";
function signYouTubeState(payload){
 const encoded=Buffer.from(JSON.stringify(payload)).toString("base64url");
 const signature=crypto.createHmac("sha256",process.env.SESSION_SECRET).update("youtube-oauth:"+encoded).digest("base64url");
 return encoded+"."+signature;
}
function readYouTubeState(value){
 const parts=String(value||"").split(".");
 if(parts.length!==2||!process.env.SESSION_SECRET)return null;
 const expected=crypto.createHmac("sha256",process.env.SESSION_SECRET).update("youtube-oauth:"+parts[0]).digest("base64url");
 if(!safeEqual(parts[1],expected))return null;
 try{return JSON.parse(Buffer.from(parts[0],"base64url").toString("utf8"));}catch{return null;}
}
app.post("/api/public/oauth/youtube/start",(req,res)=>{
 res.set("Cache-Control","no-store");
 const user=readStudioSession(req);
 if(!user)return res.status(401).json({error:"authentication_required"});
 if(!process.env.YOUTUBE_CLIENT_ID||!process.env.YOUTUBE_CLIENT_SECRET||!process.env.SESSION_SECRET||process.env.SESSION_SECRET.length<32)return res.status(503).json({error:"youtube_oauth_not_configured",message:"A autorização do YouTube ainda não está configurada no servidor."});
 const state=crypto.randomBytes(32).toString("base64url");
 const verifier=crypto.randomBytes(48).toString("base64url");
 const challenge=crypto.createHash("sha256").update(verifier).digest("base64url");
 const expiresAt=Math.floor(Date.now()/1000)+600;
 const signed=signYouTubeState({state,verifier,sub:user.sub,expiresAt});
 res.cookie(YOUTUBE_STATE_COOKIE,signed,{httpOnly:true,secure:true,sameSite:"lax",path:"/api/public/oauth/youtube",maxAge:10*60*1000});
 const params=new URLSearchParams({client_id:process.env.YOUTUBE_CLIENT_ID,redirect_uri:YOUTUBE_REDIRECT_URI,response_type:"code",scope:"https://www.googleapis.com/auth/youtube.force-ssl",access_type:"offline",prompt:"consent",state,code_challenge:challenge,code_challenge_method:"S256"});
 return res.json({authorizationUrl:"https://accounts.google.com/o/oauth2/v2/auth?"+params.toString()});
});
app.get("/api/public/oauth/youtube/return",async(req,res)=>{
 res.set("Cache-Control","no-store");
 const clear=()=>res.clearCookie(YOUTUBE_STATE_COOKIE,{httpOnly:true,secure:true,sameSite:"lax",path:"/api/public/oauth/youtube"});
 const popup=(ok,message)=>res.status(ok?200:400).type("html").send("<!doctype html><meta charset=utf-8><title>YouTube</title><p>"+(ok?"YouTube conectado.":"Não foi possível conectar o YouTube.")+"</p><script>try{if(window.opener)window.opener.postMessage({type:'modOAuth"+(ok?"Complete":"Failed")+"',connectorId:'youtube',message:"+JSON.stringify(message).replace(/</g,"\\u003c")+"},"+JSON.stringify(new URL(YOUTUBE_REDIRECT_URI).origin)+")}catch(e){}setTimeout(()=>window.close(),500)</script>");
 const user=readStudioSession(req),saved=readYouTubeState(cookieValue(req,YOUTUBE_STATE_COOKIE)),state=String(req.query.state||""),code=String(req.query.code||"");
 clear();
 if(req.query.error)return popup(false,"Autorização cancelada ou recusada.");
 if(!user||!saved||saved.sub!==user.sub||saved.expiresAt<Math.floor(Date.now()/1000)||!safeEqual(saved.state,state)||!code)return popup(false,"A solicitação expirou ou não pôde ser validada. Tente novamente.");
 if(!process.env.YOUTUBE_CLIENT_ID||!process.env.YOUTUBE_CLIENT_SECRET)return popup(false,"Credenciais do YouTube não configuradas no servidor.");
 try{
  const tokenResponse=await fetch("https://oauth2.googleapis.com/token",{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},body:new URLSearchParams({client_id:process.env.YOUTUBE_CLIENT_ID,client_secret:process.env.YOUTUBE_CLIENT_SECRET,code,code_verifier:saved.verifier,grant_type:"authorization_code",redirect_uri:YOUTUBE_REDIRECT_URI}),signal:AbortSignal.timeout(15000)});
  const tokens=await tokenResponse.json().catch(()=>({}));
  if(!tokenResponse.ok||!tokens.access_token||!tokens.refresh_token)throw new Error("O Google não retornou os tokens necessários. Revogue o acesso anterior e tente novamente.");
  const channelResponse=await fetch("https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true",{headers:{Authorization:"Bearer "+tokens.access_token},signal:AbortSignal.timeout(15000)});
  const channelData=await channelResponse.json().catch(()=>({}));
  if(!channelResponse.ok||!Array.isArray(channelData.items)||!channelData.items.length)throw new Error("Não foi possível identificar o canal do YouTube autorizado.");
  const channel=channelData.items[0],secret=JSON.stringify({access_token:tokens.access_token,refresh_token:tokens.refresh_token,expires_at:Date.now()+Number(tokens.expires_in||3600)*1000,scope:tokens.scope||""});
  const existing=await callSyncFunction({action:"list-connections"},user.sid);
  const previous=(existing.connections||[]).find(item=>item.kind==="youtube-oauth");
  await callSyncFunction({action:"save-connection",id:previous?.id||"",kind:"youtube-oauth",label:"YouTube",endpoint:"https://www.googleapis.com/youtube/v3",publicValue:String(channel.id||""),notes:String(channel.snippet?.title||""),secretCiphertext:encryptConnectionSecret(secret),clearSecret:false},user.sid);
  return popup(true,"Canal "+String(channel.snippet?.title||"YouTube")+" autorizado.");
 }catch(error){
  console.error("[YOUTUBE OAUTH] callback failed:",error instanceof Error?error.message:"unknown");
  return popup(false,error instanceof Error?error.message:"Falha ao concluir a autorização.");
 }
});

app.get("/api/youtube/connection",async(req,res)=>{res.set("Cache-Control","no-store");const user=readStudioSession(req);if(!user)return res.status(401).json({error:"authentication_required"});try{const data=await callSyncFunction({action:"list-connections"},user.sid);const item=(data.connections||[]).find(connection=>connection.kind==="youtube-oauth");return res.json({connected:Boolean(item?.secret_ciphertext),channelId:item?.public_value||"",channelName:item?.notes||""});}catch(error){return res.status(502).json({error:"youtube_connection_unavailable"});}});

const TWITCH_REDIRECT_URI=process.env.TWITCH_REDIRECT_URI||"https://bob-lost-studio.onrender.com/api/public/oauth/twitch/return";
const TWITCH_STATE_COOKIE="bob_twitch_oauth_state";
const TWITCH_OAUTH_SCOPES=["user:read:email","user:read:chat","user:write:chat","moderator:manage:chat_messages","moderator:manage:banned_users","moderator:read:chatters"];
function signTwitchState(payload){const encoded=Buffer.from(JSON.stringify(payload)).toString("base64url");const signature=crypto.createHmac("sha256",process.env.SESSION_SECRET).update("twitch-oauth:"+encoded).digest("base64url");return encoded+"."+signature;}
function readTwitchState(value){const parts=String(value||"").split(".");if(parts.length!==2||!process.env.SESSION_SECRET)return null;const expected=crypto.createHmac("sha256",process.env.SESSION_SECRET).update("twitch-oauth:"+parts[0]).digest("base64url");if(!safeEqual(parts[1],expected))return null;try{return JSON.parse(Buffer.from(parts[0],"base64url").toString("utf8"));}catch{return null;}}
app.post("/api/public/oauth/twitch/start",(req,res)=>{res.set("Cache-Control","no-store");const user=readStudioSession(req);if(!user)return res.status(401).json({error:"authentication_required"});if(!process.env.TWITCH_CLIENT_ID||!process.env.TWITCH_CLIENT_SECRET||!process.env.SESSION_SECRET||process.env.SESSION_SECRET.length<32)return res.status(503).json({error:"twitch_oauth_not_configured",message:"A autorização da Twitch ainda não está configurada no servidor."});const state=crypto.randomBytes(32).toString("base64url"),expiresAt=Math.floor(Date.now()/1000)+600;const signed=signTwitchState({state,sub:user.sub,expiresAt});res.cookie(TWITCH_STATE_COOKIE,signed,{httpOnly:true,secure:true,sameSite:"lax",path:"/api/public/oauth/twitch",maxAge:10*60*1000});const params=new URLSearchParams({client_id:process.env.TWITCH_CLIENT_ID,redirect_uri:TWITCH_REDIRECT_URI,response_type:"code",scope:TWITCH_OAUTH_SCOPES.join(" "),state,force_verify:"true"});return res.json({authorizationUrl:"https://id.twitch.tv/oauth2/authorize?"+params.toString()});});
app.get("/api/public/oauth/twitch/return",async(req,res)=>{res.set("Cache-Control","no-store");const clear=()=>res.clearCookie(TWITCH_STATE_COOKIE,{httpOnly:true,secure:true,sameSite:"lax",path:"/api/public/oauth/twitch"});const popup=(ok,message)=>res.status(ok?200:400).type("html").send("<!doctype html><meta charset=utf-8><title>Twitch</title><p>"+(ok?"Twitch conectada.":"Não foi possível conectar a Twitch.")+"</p><script>try{if(window.opener)window.opener.postMessage({type:'modOAuth"+(ok?"Complete":"Failed")+"',connectorId:'twitch',message:"+JSON.stringify(message).replace(/</g,"\\u003c")+"},"+JSON.stringify(new URL(TWITCH_REDIRECT_URI).origin)+")}catch(e){}setTimeout(()=>window.close(),500)</script>");const user=readStudioSession(req),saved=readTwitchState(cookieValue(req,TWITCH_STATE_COOKIE)),state=String(req.query.state||""),code=String(req.query.code||"");clear();if(req.query.error)return popup(false,"Autorização cancelada ou recusada.");if(!user||!saved||saved.sub!==user.sub||saved.expiresAt<Math.floor(Date.now()/1000)||!safeEqual(saved.state,state)||!code)return popup(false,"A solicitação expirou ou não pôde ser validada. Tente novamente.");if(!process.env.TWITCH_CLIENT_ID||!process.env.TWITCH_CLIENT_SECRET)return popup(false,"Credenciais da Twitch não configuradas no servidor.");try{const tokenResponse=await fetch("https://id.twitch.tv/oauth2/token",{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},body:new URLSearchParams({client_id:process.env.TWITCH_CLIENT_ID,client_secret:process.env.TWITCH_CLIENT_SECRET,code,grant_type:"authorization_code",redirect_uri:TWITCH_REDIRECT_URI}),signal:AbortSignal.timeout(15000)});const tokens=await tokenResponse.json().catch(()=>({}));if(!tokenResponse.ok||!tokens.access_token||!tokens.refresh_token)throw new Error("A Twitch não retornou os tokens necessários.");const identityResponse=await fetch("https://api.twitch.tv/helix/users",{headers:{"Authorization":"Bearer "+tokens.access_token,"Client-Id":process.env.TWITCH_CLIENT_ID},signal:AbortSignal.timeout(15000)});const identityData=await identityResponse.json().catch(()=>({}));if(!identityResponse.ok||!Array.isArray(identityData.data)||!identityData.data.length)throw new Error("Não foi possível identificar a conta Twitch autorizada.");const identity=identityData.data[0],secret=JSON.stringify({access_token:tokens.access_token,refresh_token:tokens.refresh_token,expires_at:Date.now()+Number(tokens.expires_in||3600)*1000,scope:Array.isArray(tokens.scope)?tokens.scope:[],user_id:String(identity.id||""),login:String(identity.login||"")});const existing=await callSyncFunction({action:"list-connections"},user.sid);const previous=(existing.connections||[]).find(item=>item.kind==="twitch-oauth");await callSyncFunction({action:"save-connection",id:previous?.id||"",kind:"twitch-oauth",label:"Twitch",endpoint:"https://api.twitch.tv/helix",publicValue:String(identity.id||""),notes:String(identity.display_name||identity.login||"Twitch"),secretCiphertext:encryptConnectionSecret(secret),clearSecret:false},user.sid);return popup(true,"Conta @"+String(identity.login||"Twitch")+" autorizada.");}catch(error){console.error("[TWITCH OAUTH] callback failed:",error instanceof Error?error.message:"unknown");return popup(false,error instanceof Error?error.message:"Falha ao concluir a autorização.");}});
app.get("/api/twitch/connection",async(req,res)=>{res.set("Cache-Control","no-store");const user=readStudioSession(req);if(!user)return res.status(401).json({error:"authentication_required"});try{const data=await callSyncFunction({action:"list-connections"},user.sid);const item=(data.connections||[]).find(connection=>connection.kind==="twitch-oauth");let details={};if(item?.secret_ciphertext){try{details=JSON.parse(decryptConnectionSecret(item.secret_ciphertext));}catch{}}return res.json({connected:Boolean(details.access_token),accountName:item?.notes||details.login||"",login:details.login||"",userId:item?.public_value||details.user_id||""});}catch(error){return res.status(502).json({error:"twitch_connection_unavailable"});}});

app.get("/api/auth/me",async(req,res)=>{
 res.set("Cache-Control","no-store");
 const user=readStudioSession(req);
 if(!user)return res.status(401).json({authenticated:false});
 try{const result=await callSyncFunction({action:"validate-session"},user.sid);if(result.valid!==true)return res.status(401).json({authenticated:false});return res.json({authenticated:true,user:{id:user.sub,email:user.email,name:user.name,picture:user.picture,role:result.role}});}catch{return res.status(503).json({authenticated:false,error:"session_check_unavailable"});}
});
app.post("/auth/logout",async(req,res)=>{
 const user=readStudioSession(req);
 if(user){try{await callSyncFunction({action:"revoke-session"},user.sid);}catch(error){console.error("[AUTH] session revoke failed:",error.message);}}
 res.clearCookie(GOOGLE_SESSION_COOKIE,{httpOnly:true,secure:true,sameSite:"lax",path:"/"});
 return res.status(204).end();
});


app.post("/api/studio-sync",async(req,res)=>{const user=readStudioSession(req);if(!user)return res.status(401).json({error:"authentication_required"});const payload=req.body&&typeof req.body==="object"?req.body:{};if(!["load","create-upload","list-assets","delete-asset"].includes(payload.action))return res.status(400).json({error:"invalid_action"});try{const data=await callSyncFunction({...payload,roomKey:String(payload.roomKey||"")},user.sid);return res.json(data);}catch(error){console.error("Studio sync proxy error:",error.message);return res.status(502).json({error:"sync_failed",message:"Falha ao acessar os arquivos do Studio."});}});
const MOD_CENTER_API_BASE="https://boblostchats.lovable.app/api/studio";
const modCenterSendRate=new Map();
async function getModCenterCredential(user){
 const data=await callSyncFunction({action:"list-connections"},user.sid);
 const connection=(data.connections||[]).find(item=>item.kind==="mod-center");
 if(!connection?.secret_ciphertext)throw new Error("Conecte o MOD CENTER nas configurações do Studio.");
 let token="";try{token=decryptConnectionSecret(connection.secret_ciphertext);}catch{throw new Error("A credencial do MOD CENTER está inválida. Reconecte a integração.");}
 if(!/^bls_studio_(?:v2_)?[0-9a-f-]{36}\.[A-Za-z0-9_-]{43}\.[A-Za-z0-9_-]{43}$/.test(token))throw new Error("A credencial do MOD CENTER está inválida. Reconecte a integração.");
 return token;
}
async function callModCenterApi(user,path,method="GET",body){
 const token=await getModCenterCredential(user);
 const response=await fetch(MOD_CENTER_API_BASE+path,{method,headers:{"Authorization":"Bearer "+token,"Content-Type":"application/json","Accept":"application/json"},signal:AbortSignal.timeout(15000),...(body===undefined?{}:{body:JSON.stringify(body)})});
 const data=await response.json().catch(()=>({error:"invalid_upstream_response"}));
 return {response,data};
}
async function modCenterProxy(req,res,path,method="GET",body){
 res.set("Cache-Control","no-store");
 const user=readStudioSession(req);if(!user)return res.status(401).json({error:"authentication_required"});
 try{
  if(method==="POST"&&path==="/chat/send"){
   const now=Date.now(),key=user.email||user.sub,previous=modCenterSendRate.get(key)||[];
   const recent=previous.filter(time=>now-time<60_000);
   if(recent.length>=12)return res.status(429).json({error:"rate_limited",message:"Aguarde antes de enviar novas mensagens."});
   recent.push(now);modCenterSendRate.set(key,recent);
  }
  const {response,data}=await callModCenterApi(user,path,method,body);
  if(!response.ok)return res.status(response.status>=400&&response.status<500?response.status:502).json({error:data.error||"mod_center_request_failed",message:typeof data.message==="string"?data.message:"O MOD CENTER não conseguiu concluir a solicitação."});
  return res.status(200).json(data);
 }catch(error){const message=error instanceof Error?error.message:"Falha ao acessar o MOD CENTER.";const status=message.includes("Conecte o MOD CENTER")||message.includes("credencial")?409:502;return res.status(status).json({error:"mod_center_unavailable",message});}
}
app.post("/api/mod-center/revoke",(req,res)=>modCenterProxy(req,res,"/revoke","POST",{}));
app.get("/api/mod-center/channels",(req,res)=>modCenterProxy(req,res,"/channels"));
app.get("/api/mod-center/chat/messages",(req,res)=>{const channelId=String(req.query.channelId||"");const limit=Math.max(1,Math.min(100,Number(req.query.limit)||100));const since=String(req.query.since||"");if(!/^[0-9a-f-]{36}$/i.test(channelId))return res.status(400).json({error:"invalid_channel"});const query=new URLSearchParams({channelId,limit:String(limit)});if(since)query.set("since",since);return modCenterProxy(req,res,"/chat/messages?"+query.toString());});
app.get("/api/mod-center/chat/poll",(req,res)=>{const channelId=String(req.query.channelId||"");const pageToken=String(req.query.pageToken||"");if(!/^[0-9a-f-]{36}$/i.test(channelId)||pageToken.length>4096)return res.status(400).json({error:"invalid_channel"});const query=new URLSearchParams({channelId});if(pageToken)query.set("pageToken",pageToken);return modCenterProxy(req,res,"/chat/poll?"+query.toString());});
const modCenterIngestRate=new Map();
app.post("/api/mod-center/chat/ingest",(req,res)=>{const user=readStudioSession(req);if(!user)return res.status(401).json({error:"authentication_required"});const body=req.body&&typeof req.body==="object"?req.body:{};if(!/^[0-9a-f-]{36}$/i.test(String(body.channelId||""))||!Array.isArray(body.messages)||body.messages.length>100)return res.status(400).json({error:"invalid_messages"});const now=Date.now(),key=user.email||user.sub,previous=modCenterIngestRate.get(key)||[],recent=previous.filter(time=>now-time<60_000);if(recent.length>=60)return res.status(429).json({error:"rate_limited"});recent.push(now);modCenterIngestRate.set(key,recent);return modCenterProxy(req,res,"/chat/ingest","POST",{channelId:body.channelId,messages:body.messages});});
app.post("/api/mod-center/chat/send",(req,res)=>{const body=req.body&&typeof req.body==="object"?req.body:{};if(!/^[0-9a-f-]{36}$/i.test(String(body.channelId||""))||typeof body.message!=="string"||!body.message.trim()||body.message.length>500)return res.status(400).json({error:"invalid_message"});return modCenterProxy(req,res,"/chat/send","POST",{channelId:body.channelId,message:body.message});});
app.post("/api/mod-center/chat/delete",(req,res)=>{const body=req.body&&typeof req.body==="object"?req.body:{};if(!/^[0-9a-f-]{36}$/i.test(String(body.channelId||""))||typeof body.messageId!=="string"||!body.messageId.trim()||body.messageId.length>200)return res.status(400).json({error:"invalid_message"});return modCenterProxy(req,res,"/chat/delete","POST",{channelId:body.channelId,messageId:body.messageId});});
app.get("/api/mod-center/live",(req,res)=>{const channelId=String(req.query.channelId||"");if(!/^[0-9a-f-]{36}$/i.test(channelId))return res.status(400).json({error:"invalid_channel"});return modCenterProxy(req,res,"/live?"+new URLSearchParams({channelId}).toString());});
app.get("/api/mod-center/workspace",(req,res)=>modCenterProxy(req,res,"/workspace"));
app.get("/api/mod-center/credentials",(req,res)=>modCenterProxy(req,res,"/credentials"));
app.post("/api/mod-center/channels/add",(req,res)=>{const body=req.body&&typeof req.body==="object"?req.body:{};if(!["twitch","youtube"].includes(body.platform)||typeof body.input!=="string"||!body.input.trim()||body.input.length>500||typeof body.custom_name!=="string"||body.custom_name.length>80)return res.status(400).json({error:"invalid_channel"});return modCenterProxy(req,res,"/channels/add","POST",{input:body.input,platform:body.platform,custom_name:body.custom_name});});
app.post("/api/mod-center/channels/update",(req,res)=>{const body=req.body&&typeof req.body==="object"?req.body:{};if(!/^[0-9a-f-]{36}$/i.test(String(body.id||""))||(!("custom_name"in body)&&!("favorite"in body)&&!("visit"in body))||(body.custom_name!==undefined&&(typeof body.custom_name!=="string"||body.custom_name.length>80))||(body.favorite!==undefined&&typeof body.favorite!=="boolean")||(body.visit!==undefined&&typeof body.visit!=="boolean"))return res.status(400).json({error:"invalid_channel"});return modCenterProxy(req,res,"/channels/update","POST",body);});
app.post("/api/mod-center/channels/remove",(req,res)=>{const body=req.body&&typeof req.body==="object"?req.body:{};if(!/^[0-9a-f-]{36}$/i.test(String(body.id||"")))return res.status(400).json({error:"invalid_channel"});return modCenterProxy(req,res,"/channels/remove","POST",{id:body.id});});
app.post("/api/mod-center/channels/reorder",(req,res)=>{const body=req.body&&typeof req.body==="object"?req.body:{};if(!Array.isArray(body.ids)||body.ids.length>500||body.ids.some(id=>typeof id!=="string"||!/^[0-9a-f-]{36}$/i.test(id)))return res.status(400).json({error:"invalid_order"});return modCenterProxy(req,res,"/channels/reorder","POST",{ids:body.ids});});
app.post("/api/mod-center/preferences",(req,res)=>{const body=req.body&&typeof req.body==="object"?req.body:{};if(["highlight_links","highlight_caps","notifications"].some(key=>typeof body[key]!=="boolean"))return res.status(400).json({error:"invalid_preferences"});return modCenterProxy(req,res,"/preferences","POST",{highlight_links:body.highlight_links,highlight_caps:body.highlight_caps,notifications:body.notifications});});
app.post("/api/mod-center/profile",(req,res)=>{const body=req.body&&typeof req.body==="object"?req.body:{};if(typeof body.display_name!=="string"||!body.display_name.trim()||body.display_name.length>80)return res.status(400).json({error:"invalid_profile"});return modCenterProxy(req,res,"/profile","POST",{display_name:body.display_name});});
app.get("/api/connections",async(req,res)=>{const user=readStudioSession(req);res.set("Cache-Control","no-store");if(!user)return res.status(401).json({error:"authentication_required"});try{const data=await callSyncFunction({action:"list-connections"},user.sid);const connections=(data.connections||[]).map(item=>{let secret="",secretInvalid=false,endpoint=item.endpoint||"",legacyKey="";try{secret=decryptConnectionSecret(item.secret_ciphertext);}catch{secretInvalid=true;}if(item.kind==="clips"&&endpoint){try{const parsed=new URL(endpoint);legacyKey=parsed.searchParams.get("key")||"";parsed.searchParams.delete("key");endpoint=parsed.toString();}catch{endpoint="";}}const {secret_ciphertext,...safe}=item;const effectiveSecret=secret||legacyKey;return {...safe,endpoint,secretConfigured:Boolean(effectiveSecret)||secretInvalid,secretMasked:effectiveSecret?"••••"+effectiveSecret.slice(-4):secretInvalid?"Chave inválida":""};});return res.json({connections});}catch(error){console.error("[CONNECTIONS] list failed:",error.message);return res.status(502).json({error:"connections_unavailable"});}});
app.post("/api/connections",async(req,res)=>{const user=readStudioSession(req);res.set("Cache-Control","no-store");if(!user)return res.status(401).json({error:"authentication_required"});const body=req.body&&typeof req.body==="object"?req.body:{};try{let endpoint=String(body.endpoint||""),legacyKey="";if(String(body.kind||"")==="clips"&&endpoint){let parsed;try{parsed=new URL(endpoint);}catch{return res.status(400).json({error:"invalid_clip_endpoint",message:"Use uma URL HTTPS válida."});}if(parsed.protocol!=="https:")return res.status(400).json({error:"invalid_clip_endpoint",message:"Use uma URL HTTPS válida."});try{safeClipEndpoint(parsed.toString());}catch{return res.status(400).json({error:"invalid_clip_endpoint",message:"O endereço da API de clips não é permitido."});}legacyKey=parsed.searchParams.get("key")||"";parsed.searchParams.delete("key");endpoint=parsed.toString();}const payload={action:"save-connection",id:String(body.id||""),kind:String(body.kind||""),label:String(body.label||""),endpoint,publicValue:String(body.publicValue||""),notes:String(body.notes||""),clearSecret:body.clearSecret===true};if(typeof body.secret==="string"&&body.secret.length)payload.secretCiphertext=encryptConnectionSecret(body.secret);else if(body.clearSecret!==true&&String(body.kind||"")==="clips"){if(legacyKey)payload.secretCiphertext=encryptConnectionSecret(legacyKey);else if(body.id){const current=await callSyncFunction({action:"list-connections"},user.sid);const existing=(current.connections||[]).find(item=>item.id===String(body.id)&&item.kind==="clips");if(existing?.endpoint&&!existing.secret_ciphertext){try{const oldUrl=new URL(existing.endpoint),oldKey=oldUrl.searchParams.get("key")||"";if(oldKey)payload.secretCiphertext=encryptConnectionSecret(oldKey);}catch{}}}}const saved=await callSyncFunction(payload,user.sid);if(user.roomKey)publicChatConfigCache.delete(user.roomKey);return res.json(saved);}catch(error){console.error("[CONNECTIONS] save failed:",error.message);return res.status(400).json({error:"connection_save_failed",message:"Não foi possível salvar essa conexão."});}});
app.post("/api/connections/:id/reveal",async(req,res)=>{const user=readStudioSession(req);res.set("Cache-Control","no-store");if(!user)return res.status(401).json({error:"authentication_required"});try{const data=await callSyncFunction({action:"get-connection",id:req.params.id},user.sid);if(data.connection?.kind!=="clips")return res.status(403).json({error:"secret_reveal_not_allowed"});return res.json({secret:decryptConnectionSecret(data.connection?.secret_ciphertext)});}catch(error){return res.status(404).json({error:"connection_not_found"});}});
app.delete("/api/connections/:id",async(req,res)=>{const user=readStudioSession(req);if(!user)return res.status(401).json({error:"authentication_required"});try{const deleted=await callSyncFunction({action:"delete-connection",id:req.params.id},user.sid);if(user.roomKey)publicChatConfigCache.delete(user.roomKey);return res.json(deleted);}catch(error){return res.status(404).json({error:"connection_not_found"});}});
app.get("/support",(req,res)=>{if(!readStudioSession(req))return res.redirect(302,"/login?next=/support");return res.sendFile(path.join(PUBLIC_DIR,"support.html"));});
app.get("/admin/support",async(req,res)=>{const user=readStudioSession(req);if(!user)return res.redirect(302,"/login?next=/admin/support");try{const access=await callSyncFunction({action:"validate-session"},user.sid);if(access.role!=="owner")return res.status(403).type("text").send("A Central de Suporte é exclusiva do proprietário.");return res.sendFile(path.join(PUBLIC_DIR,"admin-support.html"));}catch{return res.status(503).type("text").send("Não foi possível validar sua conta.");}});
app.post("/api/support/upload",express.raw({type:"application/octet-stream",limit:"3mb"}),async(req,res)=>{const user=readStudioSession(req);if(!user)return res.status(401).json({error:"authentication_required"});const mime=String(req.headers["x-file-type"]||"").toLowerCase();if(!Buffer.isBuffer(req.body)||!req.body.length||req.body.length>3*1024*1024)return res.status(400).json({error:"invalid_support_image"});try{return res.json(await callSyncFunction({action:"upload-support-image",mime,data:req.body.toString("base64")},user.sid));}catch(error){console.error("[SUPPORT] image upload failed:",error.message);return res.status(502).json({error:"support_upload_failed",message:"Não foi possível anexar a captura de tela."});}});
app.post("/api/support",async(req,res)=>{const user=readStudioSession(req);if(!user)return res.status(401).json({error:"authentication_required"});const payload=req.body&&typeof req.body==="object"?req.body:{};const allowed=["create-ticket","list-my-tickets","list-tickets","get-ticket","reply-ticket","update-ticket-status"];if(!allowed.includes(payload.action))return res.status(400).json({error:"invalid_action"});try{return res.json(await callSyncFunction(payload,user.sid));}catch(error){console.error("[SUPPORT] request failed:",error.message);return res.status(502).json({error:"support_request_failed",message:"Não foi possível concluir a solicitação de suporte."});}});
app.post("/api/studio/room",async(req,res)=>{const user=readStudioSession(req);if(!user)return res.status(401).json({error:"authentication_required"});try{const created=await callSyncFunction({action:"create-room"},user.sid);await callSyncFunction({action:"store-room-key",roomKey:created.roomKey,ciphertext:encryptConnectionSecret(created.roomKey)},user.sid);const refreshed=createStudioSession({...user,roomKey:created.roomKey});res.cookie(GOOGLE_SESSION_COOKIE,refreshed,{httpOnly:true,secure:true,sameSite:"lax",path:"/",maxAge:7*24*60*60*1000});return res.status(201).json({ok:true,url:"/studio/"+encodeURIComponent(created.roomKey)});}catch(error){return res.status(409).json({error:"room_create_failed",message:"Não foi possível criar a sala. Verifique se sua conta já possui um Studio."});}});
app.post("/api/studio/room/recover",async(req,res)=>{const user=readStudioSession(req);if(!user)return res.status(401).json({error:"authentication_required"});try{const stored=await callSyncFunction({action:"get-my-room-key"},user.sid);if(!stored.ciphertext)return res.status(404).json({error:"room_key_not_stored",message:"Abra uma vez o link antigo do seu Studio para registrar a recuperação segura."});const roomKey=decryptConnectionSecret(stored.ciphertext);const refreshed=createStudioSession({...user,roomKey});res.cookie(GOOGLE_SESSION_COOKIE,refreshed,{httpOnly:true,secure:true,sameSite:"lax",path:"/",maxAge:7*24*60*60*1000});return res.json({ok:true,url:"/studio/"+encodeURIComponent(roomKey)});}catch(error){return res.status(503).json({error:"room_recovery_failed",message:"Não foi possível recuperar o endereço do Studio."});}});


const clipRate=new Map(),clipInFlight=new Set();
app.get("/health",(_req,res)=>res.json({ok:true,service:"bob-lost-studio",audioRelay:"one-way-studio-to-audio-pcm16-24000"}));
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
 if(!key&&!custom)key=process.env.BOB_LOST_CLIPS_API_KEY||"";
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
 catch(error){return res.status(502).json({error:"clips_history_unavailable",message:error.message||"Não foi possível carregar o histórico de clips."});}
});
app.get("/api/clips/:id",async(req,res)=>{
 res.set("Cache-Control","no-store");
 const user=readStudioSession(req);if(!user)return res.status(401).json({error:"authentication_required"});
 const id=String(req.params.id||"");if(!/^[A-Za-z0-9_-]{1,128}$/.test(id))return res.status(400).json({error:"invalid_clip_id"});
 try{const {response,data}=await requestClipsApi(user,"/api/clips/"+encodeURIComponent(id));return res.status(response.status).json(response.ok?data:{error:"clip_lookup_failed",message:"Não foi possível consultar este clip."});}
 catch(error){return res.status(502).json({error:"clip_lookup_failed",message:error.message||"Não foi possível consultar este clip."});}
});
app.get("/api/clip/management",async(req,res)=>{res.set("Cache-Control","no-store");const user=readStudioSession(req);if(!user)return res.status(401).json({error:"authentication_required"});try{const result=await requestClipsApi(user,"/api/studio/management");return res.status(result.response.status).json(result.data);}catch(error){return res.status(502).json({error:"clips_management_unavailable",message:error.message||"Não foi possível carregar o gerenciamento de clips."});}});
app.post("/api/clip/management/keys/:integration/reset",async(req,res)=>{res.set("Cache-Control","no-store");const user=readStudioSession(req);if(!user)return res.status(401).json({error:"authentication_required"});const integration=String(req.params.integration||"").toLowerCase();if(!["nightbot","streamelements","wizebot","generic"].includes(integration))return res.status(400).json({error:"invalid_integration"});try{const before=await requestClipsApi(user,"/api/studio/management");if(!before.response.ok)return res.status(before.response.status).json(before.data);const result=await requestClipsApi(user,"/api/studio/management/keys/"+integration+"/reset",{method:"POST"});if(!result.response.ok)return res.status(result.response.status).json(result.data);const credential=await getClipApiCredential(user);let studioCredentialUpdated=true;if(result.data.replacedKeyId&&Number(result.data.replacedKeyId)===Number(before.data.currentKeyId)){if(!credential.connection||!credential.connection.id){studioCredentialUpdated=false;}else{const current=credential.connection;try{await callSyncFunction({action:"save-connection",id:String(current.id),kind:"clips",label:String(current.label||"Bob Lost Clips API"),endpoint:String(credential.endpoint||CLIP_API_BASE),publicValue:String(current.public_value||""),notes:String(current.notes||""),secretCiphertext:encryptConnectionSecret(result.data.key)},user.sid);}catch(saveError){studioCredentialUpdated=false;console.error("[CLIPS] rotated key could not be saved to Studio connection:",saveError.message);}}}return res.status(201).json({...result.data,studioCredentialUpdated});}catch(error){console.error("[CLIPS] key reset failed:",error.message);return res.status(502).json({error:"clips_key_reset_failed",message:"Não foi possível reiniciar esta API. A conexão do Studio foi mantida."});}});
app.delete("/api/clip/management/keys/:id",async(req,res)=>{res.set("Cache-Control","no-store");const user=readStudioSession(req);if(!user)return res.status(401).json({error:"authentication_required"});const id=String(req.params.id||"");if(!/^[0-9]+$/.test(id))return res.status(400).json({error:"invalid_key_id"});try{const result=await requestClipsApi(user,"/api/studio/management/keys/"+encodeURIComponent(id),{method:"DELETE"});return res.status(result.response.status).json(result.data);}catch{return res.status(502).json({error:"clips_key_revoke_failed",message:"Não foi possível revogar esta chave."});}});
app.post("/api/clip/management/twitch/disconnect",async(req,res)=>{res.set("Cache-Control","no-store");const user=readStudioSession(req);if(!user)return res.status(401).json({error:"authentication_required"});try{const result=await requestClipsApi(user,"/api/studio/management/twitch/disconnect",{method:"POST"});return res.status(result.response.status).json(result.data);}catch{return res.status(502).json({error:"clips_twitch_disconnect_failed"});}});
app.post("/api/clip/management/revoke",async(req,res)=>{res.set("Cache-Control","no-store");const user=readStudioSession(req);if(!user)return res.status(401).json({error:"authentication_required"});try{const result=await requestClipsApi(user,"/api/studio/management/revoke",{method:"POST"});return res.status(result.response.status).json(result.data);}catch(error){return res.status(502).json({error:"clips_connection_revoke_failed",message:error.message||"Não foi possível revogar a conexão do CLIPS."});}});
app.get("/api/clip/service-health",async(req,res)=>{const user=readStudioSession(req);if(!user)return res.status(401).json({error:"authentication_required"});try{const response=await fetch("https://bob-lost-clip.onrender.com/health",{cache:"no-store",signal:AbortSignal.timeout(8000)});const data=await response.json().catch(()=>({}));return res.status(response.ok?200:502).json({online:response.ok,service:data.service||"bob-lost-clip",checkedAt:new Date().toISOString()});}catch{return res.status(502).json({online:false,checkedAt:new Date().toISOString()});}});
app.get("/api/clip/status",async(req,res)=>{
 res.set("Cache-Control","no-store");
 const user=readStudioSession(req);if(!user)return res.status(401).json({configured:false,error:"authentication_required"});
 try{const credential=await getClipApiCredential(user);return res.json({configured:credential.custom||Boolean(credential.key),source:credential.source||null});}
 catch(error){console.error("[CLIPS] status failed:",error.message);return res.status(502).json({configured:false,error:"clip_status_unavailable"});}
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
  console.error("Bob Lost Clips integration error:",error instanceof Error?error.message:"unknown");
  return res.status(502).json({ok:false,error:"clip_api_unavailable",message:"Não foi possível alcançar a API de clips. Verifique a conexão e tente novamente."});
 }finally{clipInFlight.delete(accountKey);}
});
app.get("/chat-view-room/:key",async(req,res)=>{const key=String(req.params.key||"");if(!/^[a-zA-Z0-9_-]{4,80}$/.test(key))return res.status(400).type("text").send("Chave de sala inválida.");try{await getPublicChatConfig(key);res.set("Cache-Control","no-store, no-cache, must-revalidate");res.set("X-Frame-Options","SAMEORIGIN");return res.sendFile(path.join(PUBLIC_DIR,"chat.html"));}catch{return res.status(404).type("text").send("Sala de chat não encontrada.");}});
app.get("/chat-view/:channel",(req,res)=>{const channel=String(req.params.channel||"").toLowerCase();if(channel!=="ttv_boblost_")return res.status(400).type("text").send("Canal inválido.");res.set("Cache-Control","no-store, no-cache, must-revalidate");res.set("X-Frame-Options","SAMEORIGIN");return res.sendFile(path.join(PUBLIC_DIR,"chat.html"));});
const youtubeChatCache=new Map();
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
 for(const action of actions||[]){const item=action?.addChatItemAction?.item||action?.addChatItemAction?.replacementItem||action?.replayChatItemAction?.actions?.[0]?.addChatItemAction?.item;
  const r=item?.liveChatTextMessageRenderer||item?.liveChatPaidMessageRenderer||item?.liveChatMembershipItemRenderer;
  if(!r)continue;
  const text=Array.isArray(r.message?.runs)?r.message.runs.map(x=>x.text||x.emoji?.shortcuts?.[0]||"").join(""):(r.message?.simpleText||r.headerSubtext?.simpleText||"");
  if(text)out.push({user:r.authorName?.simpleText||"usuário",text,color:""});
 }
 return out;
}
async function sendYoutubeChat(handle,requestedVideoId,continuation,res){
 try{
  const cacheKey=handle+":"+(requestedVideoId||"live");
  let meta=youtubeChatCache.get(cacheKey);
  if(!meta||Date.now()-meta.at>45000){
   const pageUrl=requestedVideoId?"https://www.youtube.com/watch?v="+encodeURIComponent(requestedVideoId):"https://www.youtube.com/@"+handle+"/live";
   const page=await fetch(pageUrl,{redirect:"follow",headers:{"User-Agent":"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36","Accept-Language":"pt-BR,pt;q=0.9,en;q=0.8"},signal:AbortSignal.timeout(15000),cache:"no-store"});
   const pageText=await page.text(),videoId=requestedVideoId||new URL(page.url).searchParams.get("v")||pageText.match(/"videoId":"([A-Za-z0-9_-]{11})"/)?.[1];
   if(!page.ok||!videoId)throw new Error("Não consegui abrir a página da live do YouTube (HTTP "+page.status+").");
   const key=pageText.match(/"INNERTUBE_API_KEY":"([^"]+)"/)?.[1];
   const context=extractJsonObject(pageText,'"INNERTUBE_CONTEXT":');
   const initial=extractJsonObject(pageText,"ytInitialData =")||extractJsonObject(pageText,'"ytInitialData":');
   const nextContinuation=findLiveChatContinuation(initial);
   if(!pageText.includes("liveChatRenderer")||!key||!context||!nextContinuation){
    youtubeChatCache.delete(cacheKey);
    return res.json({live:false,messages:[],message:"A live foi encontrada, mas o YouTube não disponibilizou um chat público ativo para leitura."});
   }
   meta={at:Date.now(),live:true,videoId,key,context,continuation:nextContinuation};youtubeChatCache.set(cacheKey,meta);
  }
  const nextToken=String(continuation||meta.continuation).slice(0,5000);
  const response=await fetch("https://www.youtube.com/youtubei/v1/live_chat/get_live_chat?key="+encodeURIComponent(meta.key),{method:"POST",headers:{"Content-Type":"application/json","User-Agent":"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36","Origin":"https://www.youtube.com","Referer":"https://www.youtube.com/watch?v="+meta.videoId},body:JSON.stringify({context:meta.context,continuation:nextToken}),signal:AbortSignal.timeout(15000),cache:"no-store"});
  if(!response.ok)throw new Error("YouTube respondeu HTTP "+response.status);
  const data=await response.json(),live=data.continuationContents?.liveChatContinuation||{};
  const next=(live.continuations||[]).map(x=>x.invalidationContinuationData?.continuation||x.timedContinuationData?.continuation||x.reloadContinuationData?.continuation).find(Boolean)||nextToken;
  return res.json({live:true,continuation:next,messages:collectYoutubeMessages(live.actions)});
 }catch(error){console.error("[YOUTUBE CHAT]",error.message);return res.status(502).json({error:"youtube_chat_unavailable",message:error.message||"Chat do YouTube indisponível."});}
}
const publicChatConfigCache=new Map();
async function getPublicChatConfig(roomKey){const cached=publicChatConfigCache.get(roomKey);if(cached&&Date.now()-cached.at<30000)return cached.data;const data=await callSyncFunction({action:"get-public-chat-config",roomKey});publicChatConfigCache.set(roomKey,{at:Date.now(),data});return data;}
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
  const handle=String(config.youtubeHandle||"");
  const videoId=String(config.youtubeVideoId||"");
  if(!handle&&!videoId)return res.json({live:false,messages:[],message:"Canal do YouTube não configurado para esta conta."});
  return sendYoutubeChat(handle||(videoId?"video":""),videoId,String(req.query.continuation||""),res);
 }catch(error){return res.status(404).json({error:"chat_config_not_found",message:"Não foi possível localizar a configuração de chat desta sala."});}
});
app.get("/api/chat/youtube/:handle",async(req,res)=>{
 res.set("Cache-Control","no-store");
 const handle=String(req.params.handle||"").toLowerCase(),requestedVideoId=String(req.query.videoId||"").trim();
 if(handle!=="ttv_boblost")return res.status(400).json({error:"invalid_channel"});
 if(requestedVideoId&&!/^[A-Za-z0-9_-]{11}$/.test(requestedVideoId))return res.status(400).json({error:"invalid_video_id"});
 return sendYoutubeChat(handle,requestedVideoId,String(req.query.continuation||""),res);
});
app.get("/countdown/:key",(_req,res)=>res.sendFile(path.join(PUBLIC_DIR,"countdown.html")));
app.get("/studio/:key",async(req,res)=>{const user=readStudioSession(req);if(!user)return res.redirect(302,"/login?next="+encodeURIComponent(req.originalUrl));try{const roomKey=String(req.params.key||"");const access=await callSyncFunction({action:"authorize-room",roomKey},user.sid);if(access.authorized!==true)return res.status(403).type("text").send("Esta sala não pertence à sua conta ou seu acesso está desativado.");if(process.env.STUDIO_STAGING!=="true")await callSyncFunction({action:"store-room-key",roomKey,ciphertext:encryptConnectionSecret(roomKey)},user.sid);const refreshed=createStudioSession({...user,roomKey});res.cookie(GOOGLE_SESSION_COOKIE,refreshed,{httpOnly:true,secure:true,sameSite:"lax",path:"/",maxAge:7*24*60*60*1000});res.set("Cache-Control","no-store, no-cache, must-revalidate");res.set("Pragma","no-cache");return res.sendFile(path.join(PUBLIC_DIR,"index.html"));}catch(error){console.error("[AUTH] room access check failed:",error.message);return res.status(503).type("text").send("Não foi possível validar o acesso à sala. Tente novamente.");}});

app.get("/output/:key",async(req,res)=>{
 const key=String(req.params.key||"");
 console.log("[OUTPUT] page requested",req.path);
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
  console.error("[OUTPUT] initial state load failed:",error instanceof Error?error.message:"unknown");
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
async function callSyncFunction(payload,sessionToken){
 const body=sessionToken?{...payload,sessionToken}:payload;
 const response=await fetch(SUPABASE_SYNC_URL,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body),signal:AbortSignal.timeout(15000)});
 const raw=await response.text();let data={};try{data=raw?JSON.parse(raw):{};}catch{}
 if(!response.ok)throw new Error("Supabase "+payload.action+" failed: HTTP "+response.status+" "+raw.slice(0,300));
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
  return res.json({state});
 }catch(error){
  console.error("Output state endpoint error:",error instanceof Error?error.message:"unknown");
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
 const seenLayers=new Set();
 const layers=(Array.isArray(incoming.layers)?incoming.layers.slice(0,80):[]).map((layer,index)=>{
  let id=String(layer?.id||"layer-"+index).slice(0,50);
  if(seenLayers.has(id))id=(id.slice(0,38)+"-"+index).slice(0,50);
  seenLayers.add(id);
  const type=["image","iframe","text","camera","countdown"].includes(layer?.type)?layer.type:"image";
  const sceneId=String(layer?.sceneId||"");
  if(!sceneIds.has(sceneId))return null;
  const rawSrc=typeof layer?.src==="string"?layer.src:"";const isImageData=type==="image"&&rawSrc.length<=700000&&/^data:image\/(?:webp|png|jpeg|gif);base64,[A-Za-z0-9+/=]+$/.test(rawSrc);const src=(type==="text"||type==="camera")?"":(isImageData?rawSrc:(type==="iframe"?safeChatHttps(rawSrc):safeHttps(rawSrc)));
  const text=typeof layer?.text==="string"?layer.text.slice(0,500):"";
  if(!["text","camera","countdown"].includes(type)&&!src)return null;
  if(type==="text"&&!text.trim())return null;
  const durationMinutes=type==="countdown"?Math.max(1,Math.min(1440,Number(layer?.durationMinutes)||5)):undefined;const timerStatus=type==="countdown"&&["idle","running","paused","finished"].includes(layer?.timerStatus)?layer.timerStatus:"idle";const remainingSeconds=type==="countdown"?Math.max(0,Math.min(86400,Math.floor(Number(layer?.remainingSeconds??(durationMinutes*60))||0))):undefined;const endsAt=type==="countdown"&&timerStatus==="running"&&Number.isFinite(Number(layer?.endsAt))?Math.max(0,Math.min(Date.now()+86400000,Number(layer.endsAt))):null;const finishedAt=type==="countdown"&&timerStatus==="finished"&&Number.isFinite(Number(layer?.finishedAt))?Math.max(0,Math.min(Date.now(),Number(layer.finishedAt))):null;return {id,type,sceneId,src,text,...(type==="countdown"?{durationMinutes,timerStatus,remainingSeconds,endsAt,finishedAt}:{}),name:String(layer?.name||"Camada").slice(0,100),color:/^#[0-9a-f]{6}$/i.test(layer?.color||"")?layer.color:"#ffffff",fontSize:Math.max(8,Math.min(240,Number(layer?.fontSize)||56)),cameraDeviceId:type==="camera"?String(layer?.cameraDeviceId||"").slice(0,256):"",cameraStreamId:type==="camera"?String(layer?.cameraStreamId||"camera").slice(0,64):"",mirror:type==="camera"&&layer?.mirror===true,visible:layer?.visible!==false,locked:layer?.locked===true,x:Math.max(0,Math.min(100,Number(layer?.x)||0)),y:Math.max(0,Math.min(100,Number(layer?.y)||0)),width:Math.max(1,Math.min(100,Number(layer?.width)||30)),height:Math.max(1,Math.min(200,Number(layer?.height)||20))};
 }).filter(Boolean);
 const rawDeck=Array.isArray(incoming.deck)?incoming.deck:[];
 const deck=[...new Set(rawDeck.map(id=>String(id)).filter(id=>sceneIds.has(id)))].slice(0,20);
 const rawSettings=incoming.settings&&typeof incoming.settings==="object"?incoming.settings:{};const rawStinger=rawSettings.stinger&&typeof rawSettings.stinger==="object"?rawSettings.stinger:{};const rawCountdown=rawSettings.countdown&&typeof rawSettings.countdown==="object"?rawSettings.countdown:{};const entryMs=Math.max(250,Math.min(3000,Number(rawStinger.entryMs)||850)),holdMs=Math.max(1000,Math.min(10000,Number(rawStinger.holdMs)||2500)),exitMs=Math.max(250,Math.min(3000,Number(rawStinger.exitMs)||850));const stinger={type:["slide","wipe","flash"].includes(rawStinger.type)?rawStinger.type:"slide",duration:entryMs+holdMs+exitMs,entryMs,holdMs,exitMs,cut:Math.max(10,Math.min(90,Number(rawStinger.cut)||50)),volume:Math.max(0,Math.min(1,Number(rawStinger.volume??0.7))),imageUrl:safeHttps(rawStinger.imageUrl),audioUrl:safeHttps(rawStinger.audioUrl)};const countdownStatus=["idle","running","paused","finished"].includes(rawCountdown.status)?rawCountdown.status:"idle";const countdown={status:countdownStatus,remainingSeconds:Math.max(0,Math.min(86400,Math.floor(Number(rawCountdown.remainingSeconds??300)||0))),endsAt:countdownStatus==="running"&&Number.isFinite(Number(rawCountdown.endsAt))?Math.max(0,Math.min(Date.now()+86400000,Number(rawCountdown.endsAt))):null,finishedAt:countdownStatus==="finished"&&Number.isFinite(Number(rawCountdown.finishedAt))?Math.max(0,Math.min(Date.now(),Number(rawCountdown.finishedAt))):null};return {currentScene,scenes,deck,cameraUrl,layers:scenes.length?layers:[],settings:{stinger,countdown},updatedAt:Date.now()};
}
function send(ws,payload){if(ws.readyState===WebSocket.OPEN)ws.send(JSON.stringify(payload));}
function broadcast(key){const state=rooms.get(key);if(state)for(const client of clients.get(key)||[])send(client,{type:"state",state});}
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
 const url=new URL(request.url,"http://localhost"),match=url.pathname.match(/^\/ws\/([a-zA-Z0-9_-]{4,80})$/);
 if(!match)return socket.destroy();
 const key=match[1],requestedType=url.searchParams.get("type"),clientType=["output","audio","countdown"].includes(requestedType)?requestedType:"studio";if(clientType==="output"||clientType==="audio")console.log("[OUTPUT] websocket upgrade requested",clientType, key);
 let session=null;
 if(clientType==="studio"){
  session=readStudioSession(request);
  if(!session){socket.write("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");return socket.destroy();}
  try{const access=await callSyncFunction({action:"authorize-room",roomKey:key},session.sid);if(access.authorized!==true){socket.write("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");return socket.destroy();}}catch{socket.write("HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n");return socket.destroy();}
 }
 const roomClients=clients.get(key)||new Set();if(roomClients.size>=8)return socket.destroy();
 wss.handleUpgrade(request,socket,head,ws=>{ws.roomKey=key;ws.clientType=clientType;ws.sessionToken=session?.sid||"";console.log("[WS] connected",clientType);wss.emit("connection",ws);});
});
wss.on("connection",ws=>{
 ws._socket?.setNoDelay(true);
 const key=ws.roomKey;
 if(!clients.has(key))clients.set(key,new Set());
 clients.get(key).add(ws);
 const ready=ensureRoomLoaded(key);
 ready.then(state=>send(ws,{type:"state",state})).catch(error=>{console.error("Persistent load error:",error.message);send(ws,{type:"error",error:"persistence_unavailable"});ws.close(1011,"Persistent storage unavailable");});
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
   next.catch(error=>console.error("[COUNTDOWN] Persistent save error:",error.message)).finally(()=>{if(updateQueues.get(key)===next)updateQueues.delete(key);});
   for(const peer of clients.get(key)||[])if(peer!==ws&&peer.readyState===WebSocket.OPEN)send(peer,{type:"countdown-state",timer:safeTimer});
   send(ws,{type:"countdown-state",timer:safeTimer});
   return;
  }

  if(message.type==="rtc"&&["studio","output"].includes(ws.clientType)){
   for(const peer of clients.get(key)||[])if(peer!==ws&&["studio","output"].includes(peer.clientType)&&peer.readyState===WebSocket.OPEN)send(peer,{type:"rtc",from:ws.clientType,signal:message.signal});
   return;
  }
  if(message.type==="rtc-ready"&&ws.clientType==="output"){
   for(const peer of clients.get(key)||[])if(peer.clientType==="studio"&&peer.readyState===WebSocket.OPEN)send(peer,{type:"rtc-ready",from:"output"});
   return;
  }
  if(ws.clientType==="studio"&&message.type==="scene-switch"){
   const incoming=message.state,nextSceneId=String(message.nextSceneId||"");
   console.log("[SCENE] switch received",Boolean(incoming),nextSceneId);
   const cfg=message.config&&typeof message.config==="object"?message.config:{};
   const safeImage=typeof message.imageUrl==="string"&&/^https:\/\//i.test(message.imageUrl)?message.imageUrl.slice(0,2048):"";
   const safeAudio=typeof message.audioUrl==="string"&&/^https:\/\//i.test(message.audioUrl)?message.audioUrl.slice(0,2048):"";
   if(!incoming||!Array.isArray(incoming.scenes)||!Array.isArray(incoming.layers))return;
   const previous=updateQueues.get(key)||Promise.resolve();
   const next=previous.catch(()=>{}).then(async()=>{
    await ready;
    const nextState=sanitizeState(incoming);
    if(nextState.currentScene!==nextSceneId||!nextState.scenes.some(scene=>scene.id===nextSceneId))throw new Error("Invalid target scene");
    const entryMs=Math.max(250,Math.min(3000,Number(cfg.entryMs)||850));
    const holdMs=Math.max(1000,Math.min(10000,Number(cfg.holdMs)||2500));
    const exitMs=Math.max(250,Math.min(3000,Number(cfg.exitMs)||850));
    const total=entryMs+holdMs+exitMs;
    const transition={type:"transition",nextSceneId,config:{type:["slide","wipe","flash"].includes(cfg.type)?cfg.type:"slide",duration:total,entryMs,holdMs,exitMs,cut:Math.max(10,Math.min(90,Number(cfg.cut)||50)),volume:Math.max(0,Math.min(1,Number(cfg.volume)||0))},imageUrl:safeImage,audioUrl:safeAudio};
    // Start the stinger over the old scene; commit the new scene only once it fully covers the output.
    for(const peer of clients.get(key)||[])if((peer.clientType==="output"||peer.clientType==="audio")&&peer.readyState===WebSocket.OPEN)send(peer,transition);
    await new Promise(resolve=>setTimeout(resolve,entryMs));
    await savePersistentState(key,nextState,ws.sessionToken);
    rooms.set(key,nextState);
    console.log("[SCENE] switch saved under transition cover",nextSceneId,"outputClients",[...(clients.get(key)||[])].filter(client=>client.clientType==="output"&&client.readyState===WebSocket.OPEN).length);
    send(ws,{type:"saved",updatedAt:nextState.updatedAt});
    broadcast(key);
    await new Promise(resolve=>setTimeout(resolve,holdMs+exitMs));
   });
   updateQueues.set(key,next);
   next.catch(error=>{console.error("[SCENE] switch failed:",error.message);send(ws,{type:"error",error:"scene_switch_failed"});if(rooms.has(key))send(ws,{type:"state",state:rooms.get(key)});}).finally(()=>{if(updateQueues.get(key)===next)updateQueues.delete(key);});
   return;
  }
  if(ws.clientType==="studio"&&message.type==="transition"){const nextSceneId=String(message.nextSceneId||"");const cfg=message.config&&typeof message.config==="object"?message.config:{};const safeImage=typeof message.imageUrl==="string"&&/^https:\/\//i.test(message.imageUrl)?message.imageUrl.slice(0,2048):"";const safeAudio=typeof message.audioUrl==="string"&&/^https:\/\//i.test(message.audioUrl)?message.audioUrl.slice(0,2048):"";if((rooms.get(key)?.scenes||[]).some(scene=>scene.id===nextSceneId)){for(const peer of clients.get(key)||[])if((peer.clientType==="output"||peer.clientType==="audio")&&peer.readyState===WebSocket.OPEN)send(peer,{type:"transition",nextSceneId,config:{type:["slide","wipe","flash"].includes(cfg.type)?cfg.type:"slide",duration:5000,cut:Math.max(10,Math.min(90,Number(cfg.cut)||50)),volume:Math.max(0,Math.min(1,Number(cfg.volume)||0))},imageUrl:safeImage,audioUrl:safeAudio});}return;}
  if(ws.clientType!=="studio"||message.type!=="update")return;
  const now=Date.now();if(!ws.lastUpdateAt)ws.lastUpdateAt=0;if(now-ws.lastUpdateAt<120){send(ws,{type:"error",error:"update_rate_limited"});return;}ws.lastUpdateAt=now;
  const incoming=message.state;
  if(!incoming||!Array.isArray(incoming.scenes)||!Array.isArray(incoming.layers))return;
  const previous=updateQueues.get(key)||Promise.resolve();
  const next=previous.catch(()=>{}).then(async()=>{
   await ready;
   const state=sanitizeState(incoming);
   await savePersistentState(key,state,ws.sessionToken);
   rooms.set(key,state);
   broadcast(key);
   send(ws,{type:"saved",updatedAt:state.updatedAt});
  });
  updateQueues.set(key,next);
  next.catch(error=>{console.error("Persistent save error:",error.message);send(ws,{type:"error",error:"save_failed"});if(rooms.has(key))send(ws,{type:"state",state:rooms.get(key)});}).finally(()=>{if(updateQueues.get(key)===next)updateQueues.delete(key);});
 });
 ws.on("close",()=>{console.log("[WS] disconnected",ws.clientType);clients.get(key)?.delete(ws);if(clients.get(key)?.size===0)clients.delete(key);if(audioPublishers.get(key)===ws)audioPublishers.delete(key);if(audioReceivers.get(key)===ws)audioReceivers.delete(key);if(ws.clientType==="audio")broadcastAudioListeners(key);});
});
server.listen(PORT,"0.0.0.0",()=>console.log("Bob Lost Studio listening on "+PORT));
