const express=require("express");
const http=require("http");
const path=require("path");
const crypto=require("crypto");
const WebSocket=require("ws");
const {WebSocketServer}=WebSocket;
const app=express();
const server=http.createServer(app);
const wss=new WebSocketServer({noServer:true,maxPayload:5*1024*1024});
const PORT=process.env.PORT||10000;
const PUBLIC_DIR=path.join(__dirname,"public");
const SUPABASE_SYNC_URL=process.env.SUPABASE_SYNC_URL||"https://wxhmdvbsktdtdtzeweru.supabase.co/functions/v1/studio-sync";
app.disable("x-powered-by");
app.use(express.json({limit:"1mb"}));
app.use((req,res,next)=>{res.setHeader("X-Content-Type-Options","nosniff");res.setHeader("Referrer-Policy","strict-origin-when-cross-origin");res.setHeader("Permissions-Policy","camera=(self), microphone=(self), geolocation=()");next();});
app.use(express.static(PUBLIC_DIR,{etag:true,maxAge:"1h"}));
const ADMIN_TOKEN=process.env.STUDIO_ADMIN_TOKEN||"";

const SUPABASE_URL=process.env.SUPABASE_URL||"https://wxhmdvbsktdtdtzeweru.supabase.co";
const SUPABASE_ANON_KEY=process.env.SUPABASE_ANON_KEY||"eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Ind4aG1kdmJza3RkdGR0emV3ZXJ1Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTU5OTk2ODIsImV4cCI6MjExMTU3NTY4Mn0.IE_B-kXIWcF5pNjFliSP7IUo44uANaUUVoJdrkh_eks";
const ALLOWED_LOGIN_EMAIL="itzbuxa@gmail.com";
const SESSION_COOKIE="bob_studio_access";
const REFRESH_COOKIE="bob_studio_refresh";
function readCookie(req,name){const raw=String(req.headers.cookie||"");for(const part of raw.split(";")){const at=part.indexOf("=");if(at<0)continue;if(part.slice(0,at).trim()===name)return decodeURIComponent(part.slice(at+1).trim());}return "";}
function setAuthCookies(res,data){const secure="; Path=/; HttpOnly; Secure; SameSite=Lax";const access=String(data.access_token||""),refresh=String(data.refresh_token||"");const maxAge=Math.max(60,Math.min(86400,Number(data.expires_in)||3600));if(access)res.append("Set-Cookie",SESSION_COOKIE+"="+encodeURIComponent(access)+secure+"; Max-Age="+maxAge);if(refresh)res.append("Set-Cookie",REFRESH_COOKIE+"="+encodeURIComponent(refresh)+secure+"; Max-Age=2592000");}
function clearAuthCookies(res){const base="; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0";res.append("Set-Cookie",SESSION_COOKIE+"="+base);res.append("Set-Cookie",REFRESH_COOKIE+"="+base);}
async function supabaseAuth(path,body){const response=await fetch(SUPABASE_URL+"/auth/v1/"+path,{method:"POST",headers:{"Content-Type":"application/json","apikey":SUPABASE_ANON_KEY},body:JSON.stringify(body),signal:AbortSignal.timeout(12000)});const data=await response.json().catch(()=>({}));return {response,data};}
async function verifyAccessToken(token){if(!token)return null;const response=await fetch(SUPABASE_URL+"/auth/v1/user",{headers:{"apikey":SUPABASE_ANON_KEY,"Authorization":"Bearer "+token},signal:AbortSignal.timeout(10000)});if(!response.ok)return null;const user=await response.json().catch(()=>null);return String(user?.email||"").toLowerCase()===ALLOWED_LOGIN_EMAIL?user:null;}
async function authenticatedUser(req,res){let access=readCookie(req,SESSION_COOKIE);let user=await verifyAccessToken(access);if(user)return user;const refresh=readCookie(req,REFRESH_COOKIE);if(refresh){const result=await supabaseAuth("token?grant_type=refresh_token",{refresh_token:refresh});if(result.response.ok&&String(result.data?.user?.email||"").toLowerCase()===ALLOWED_LOGIN_EMAIL){if(res)setAuthCookies(res,result.data);return result.data.user;}}if(res)clearAuthCookies(res);return null;}
app.post("/api/auth/login",async(req,res)=>{const email=String(req.body?.email||ALLOWED_LOGIN_EMAIL).trim().toLowerCase(),password=String(req.body?.password||"");if(email!==ALLOWED_LOGIN_EMAIL)return res.status(403).json({error:"email_not_allowed",message:"Não foi possível autenticar."});if(password.length<8)return res.status(400).json({error:"invalid_credentials",message:"Informe sua senha."});try{const result=await supabaseAuth("token?grant_type=password",{email,password});if(!result.response.ok||String(result.data?.user?.email||"").toLowerCase()!==ALLOWED_LOGIN_EMAIL)return res.status(401).json({error:"login_failed",message:"E-mail ou senha incorretos."});setAuthCookies(res,result.data);return res.json({ok:true,email:ALLOWED_LOGIN_EMAIL});}catch(error){console.error("Studio login error:",error.message);return res.status(503).json({error:"auth_unavailable",message:"Não foi possível conectar ao serviço de autenticação."});}});
app.post("/api/auth/signup",async(req,res)=>{const email=String(req.body?.email||ALLOWED_LOGIN_EMAIL).trim().toLowerCase(),password=String(req.body?.password||"");if(email!==ALLOWED_LOGIN_EMAIL)return res.status(403).json({error:"email_not_allowed",message:"Não foi possível criar o acesso."});if(password.length<8)return res.status(400).json({error:"weak_password",message:"A senha precisa ter pelo menos 8 caracteres."});try{const result=await supabaseAuth("signup",{email,password});if(!result.response.ok){const message=String(result.data?.msg||result.data?.message||result.data?.error_description||result.data?.error||result.data?.code||"");return res.status(400).json({error:"signup_failed",message:/already registered|already exists|user already/i.test(message)?"Este acesso já possui cadastro. Use ENTRAR para acessar.":message||"O serviço de autenticação recusou o cadastro. Tente novamente em instantes."});}if(result.data?.access_token&&String(result.data?.user?.email||"").toLowerCase()===ALLOWED_LOGIN_EMAIL){setAuthCookies(res,result.data);return res.json({ok:true,authenticated:true});}return res.json({ok:true,authenticated:false,confirmationRequired:true,message:"Cadastro iniciado. Confira o e-mail para confirmar a conta e depois entre com sua senha."});}catch(error){console.error("Studio signup error:",error.message);return res.status(503).json({error:"auth_unavailable",message:"Não foi possível conectar ao serviço de autenticação."});}});
app.post("/api/auth/recover",async(req,res)=>{const email=String(req.body?.email||"").trim().toLowerCase();if(email!==ALLOWED_LOGIN_EMAIL)return res.status(403).json({error:"email_not_allowed",message:"E-mail não autorizado para este Studio."});try{const result=await supabaseAuth("recover",{email,redirect_to:"https://bob-lost-studio.onrender.com/studio/boblost-demo"});if(!result.response.ok){const message=String(result.data?.msg||result.data?.message||result.data?.error_description||result.data?.error||"");return res.status(400).json({error:"recovery_failed",message:message||"Não foi possível enviar o e-mail de recuperação."});}return res.json({ok:true,message:"Se o e-mail estiver cadastrado, o link de recuperação foi enviado. Confira também o spam."});}catch(error){console.error("Studio password recovery error:",error.message);return res.status(503).json({error:"auth_unavailable",message:"Não foi possível conectar ao serviço de recuperação."});}});
app.post("/api/auth/confirm",async(req,res)=>{const access=String(req.body?.access_token||""),refresh=String(req.body?.refresh_token||"");const expiresIn=Math.max(60,Math.min(86400,Number(req.body?.expires_in)||3600));if(!access||!refresh)return res.status(400).json({error:"invalid_confirmation",message:"O link de confirmação está incompleto."});try{const user=await verifyAccessToken(access);if(!user)return res.status(403).json({error:"account_not_allowed",message:"Este acesso não está autorizado para o Studio."});setAuthCookies(res,{access_token:access,refresh_token:refresh,expires_in:expiresIn});return res.json({ok:true});}catch(error){console.error("Studio confirmation error:",error.message);return res.status(503).json({error:"auth_unavailable",message:"Não foi possível confirmar o acesso agora."});}});
app.get("/api/auth/session",async(req,res)=>{try{const user=await authenticatedUser(req,res);return res.json({authenticated:Boolean(user),email:user?.email||null});}catch{return res.status(503).json({authenticated:false,error:"auth_unavailable"});}});
app.post("/api/auth/logout",(_req,res)=>{clearAuthCookies(res);res.json({ok:true});});
app.post("/api/studio-sync",async(req,res)=>{const user=await authenticatedUser(req,res);if(!user)return res.status(401).json({error:"login_required"});const payload=req.body&&typeof req.body==="object"?req.body:{};if(!["load","create-upload","list-assets","delete-asset","save-chat-url"].includes(payload.action))return res.status(400).json({error:"invalid_action"});try{const data=await callSyncFunction({...payload,roomKey:String(payload.roomKey||"")});return res.json(data);}catch(error){console.error("Studio sync proxy error:",error.message);return res.status(502).json({error:"sync_failed",message:"Falha ao acessar os arquivos do Studio."});}});

function validAdminToken(value){if(!ADMIN_TOKEN||typeof value!=="string")return false;const a=Buffer.from(value),b=Buffer.from(ADMIN_TOKEN);return a.length===b.length&&crypto.timingSafeEqual(a,b);}
const clipRate=new Map(),clipInFlight=new Set();
app.get("/health",(_req,res)=>res.json({ok:true,service:"bob-lost-studio",audioRelay:"pcm16-websocket-24000"}));
const CLIP_API_BASE="https://bob-lost-clip.onrender.com/api/clips/streamelements";
app.get("/api/clip/status",(_req,res)=>res.set("Cache-Control","no-store").json({configured:Boolean(process.env.BOB_LOST_CLIPS_API_KEY)}));
app.post("/api/clip",async(req,res)=>{
 res.set("Cache-Control","no-store");
 const ip=String(req.headers["x-forwarded-for"]||req.socket.remoteAddress||"").split(",")[0].trim();
 const now=Date.now(),last=clipRate.get(ip)||0;
 if(now-last<30000)return res.status(429).json({ok:false,error:"rate_limited",message:"Aguarde 30 segundos antes de criar outro clipe."});
 if(clipInFlight.has(ip))return res.status(429).json({ok:false,error:"clip_in_progress",message:"Já existe uma solicitação de clipe em andamento."});
 clipRate.set(ip,now);clipInFlight.add(ip);
 const key=process.env.BOB_LOST_CLIPS_API_KEY;
 if(!key)return res.status(503).json({ok:false,error:"clip_api_not_configured",message:"Configure a chave da API Bob Lost Clips no ambiente do servidor."});
 try{
  const url=new URL(CLIP_API_BASE);url.searchParams.set("key",key);
  const response=await fetch(url,{method:"GET",headers:{"Accept":"text/plain"},signal:AbortSignal.timeout(45000),cache:"no-store"});
  const message=(await response.text()).slice(0,2000);
  const match=message.match(/https?:\/\/clips\.twitch\.tv\/[A-Za-z0-9_-]+/i);
  const ok=response.ok&&Boolean(match)&&/clip criado com sucesso/i.test(message);
  return res.status(ok?200:502).json({ok,clipUrl:match?.[0]||null,message:message||"A API não retornou uma resposta."});
 }catch(error){
  console.error("Bob Lost Clips integration error:",error instanceof Error?error.message:"unknown");
  return res.status(502).json({ok:false,error:"clip_api_unavailable",message:"Não foi possível alcançar o Bob Lost Clips. Tente novamente."});
 }finally{clipInFlight.delete(ip);}
});
app.get("/studio/:key",(_req,res)=>res.sendFile(path.join(PUBLIC_DIR,"index.html")));
app.get(["/output/:key","/audio/:key"],(_req,res)=>res.sendFile(path.join(PUBLIC_DIR,"index.html")));
app.get("/",(_req,res)=>res.sendFile(path.join(PUBLIC_DIR,"index.html")));
const defaultState=()=>({currentScene:null,scenes:[],deck:[],cameraUrl:"",layers:[],settings:{stinger:{type:"slide",duration:5000,cut:50,volume:.7,imageUrl:"",audioUrl:""},chatUrl:""},updatedAt:Date.now()});
const rooms=new Map(),clients=new Map(),roomLoads=new Map(),updateQueues=new Map();
async function callSyncFunction(payload){
 if(payload.action!=="load"&&!ADMIN_TOKEN)throw new Error("Studio admin token is not configured");
 const body=payload.action==="load"?payload:{...payload,adminToken:ADMIN_TOKEN};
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
async function savePersistentState(key,state){
 const data=await callSyncFunction({action:"save",roomKey:key,state});
 if(data.ok!==true)throw new Error("Supabase did not confirm the save");
}
function sanitizeState(incoming){
 const rawScenes=Array.isArray(incoming.scenes)?incoming.scenes.slice(0,20):[];
 const seenScenes=new Set();
 const scenes=rawScenes.map((scene,index)=>{
  let id=String(scene?.id||"scene-"+index).slice(0,40);
  if(seenScenes.has(id))id=(id.slice(0,30)+"-"+index).slice(0,40);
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
 const cameraUrl=safeHttps(incoming.cameraUrl);
 const seenLayers=new Set();
 const layers=(Array.isArray(incoming.layers)?incoming.layers.slice(0,80):[]).map((layer,index)=>{
  let id=String(layer?.id||"layer-"+index).slice(0,50);
  if(seenLayers.has(id))id=(id.slice(0,38)+"-"+index).slice(0,50);
  seenLayers.add(id);
  const type=["image","iframe","text","camera"].includes(layer?.type)?layer.type:"image";
  const sceneId=String(layer?.sceneId||"");
  if(!sceneIds.has(sceneId))return null;
  const rawSrc=typeof layer?.src==="string"?layer.src:"";const isImageData=type==="image"&&rawSrc.length<=700000&&/^data:image\/(?:webp|png|jpeg|gif);base64,[A-Za-z0-9+/=]+$/.test(rawSrc);const src=(type==="text"||type==="camera")?"":(isImageData?rawSrc:safeHttps(rawSrc));
  const text=typeof layer?.text==="string"?layer.text.slice(0,500):"";
  if(type!=="text"&&type!=="camera"&&!src)return null;
  if(type==="text"&&!text.trim())return null;
  return {id,type,sceneId,src,text,name:String(layer?.name||"Camada").slice(0,100),color:/^#[0-9a-f]{6}$/i.test(layer?.color||"")?layer.color:"#ffffff",fontSize:Math.max(8,Math.min(240,Number(layer?.fontSize)||56)),cameraDeviceId:type==="camera"?String(layer?.cameraDeviceId||"").slice(0,256):"",mirror:type==="camera"&&layer?.mirror===true,visible:layer?.visible!==false,locked:layer?.locked===true,x:Math.max(0,Math.min(100,Number(layer?.x)||0)),y:Math.max(0,Math.min(100,Number(layer?.y)||0)),width:Math.max(1,Math.min(100,Number(layer?.width)||30)),height:Math.max(1,Math.min(100,Number(layer?.height)||20))};
 }).filter(Boolean);
 const rawDeck=Array.isArray(incoming.deck)?incoming.deck:[];
 const deck=[...new Set(rawDeck.map(id=>String(id)).filter(id=>sceneIds.has(id)))].slice(0,20);
 const rawSettings=incoming.settings&&typeof incoming.settings==="object"?incoming.settings:{};const rawStinger=rawSettings.stinger&&typeof rawSettings.stinger==="object"?rawSettings.stinger:{};const stinger={type:["slide","wipe","flash"].includes(rawStinger.type)?rawStinger.type:"slide",duration:5000,cut:Math.max(10,Math.min(90,Number(rawStinger.cut)||50)),volume:Math.max(0,Math.min(1,Number(rawStinger.volume??0.7))),imageUrl:safeHttps(rawStinger.imageUrl),audioUrl:safeHttps(rawStinger.audioUrl)};const chatUrl=safeHttps(rawSettings.chatUrl);return {currentScene,scenes,deck,cameraUrl,layers:scenes.length?layers:[],settings:{stinger,chatUrl},updatedAt:Date.now()};
}
function send(ws,payload){if(ws.readyState===WebSocket.OPEN)ws.send(JSON.stringify(payload));}
function broadcast(key){const state=rooms.get(key);if(state)for(const client of clients.get(key)||[])send(client,{type:"state",state});}
function broadcastAudioListeners(key){
 const roomClients=clients.get(key)||[];
 const count=[...roomClients].filter(client=>client.clientType==="audio"&&client.readyState===WebSocket.OPEN).length;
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
 const key=match[1],clientType=["output","audio"].includes(url.searchParams.get("type"))?url.searchParams.get("type"):"studio";
 if(clientType==="studio"){const session=await verifyAccessToken(readCookie({headers:request.headers},SESSION_COOKIE)).catch(()=>null);if(!session)return socket.destroy();}
 const roomClients=clients.get(key)||new Set();if(roomClients.size>=8)return socket.destroy();
 wss.handleUpgrade(request,socket,head,ws=>{ws.roomKey=key;ws.clientType=clientType;wss.emit("connection",ws);});
});
wss.on("connection",ws=>{
 const key=ws.roomKey;
 if(!clients.has(key))clients.set(key,new Set());
 clients.get(key).add(ws);
 const ready=ensureRoomLoaded(key);
 ready.then(state=>send(ws,{type:"state",state})).catch(error=>{console.error("Persistent load error:",error.message);send(ws,{type:"error",error:"persistence_unavailable"});ws.close(1011,"Persistent storage unavailable");});
 if(ws.clientType==="audio")send(ws,{type:"audio-transport",status:"ready",sampleRate:24000});
 broadcastAudioListeners(key);
 ws.on("message",(raw,isBinary)=>{
  if(isBinary){
   if(ws.clientType!=="studio"||raw.length>64*1024)return;
   for(const peer of clients.get(key)||[]){
    if(peer.clientType!=="audio"||peer.readyState!==WebSocket.OPEN||peer.bufferedAmount>128*1024)continue;
    try{peer.send(raw,{binary:true});}catch{}
   }
   return;
  }
  let message;try{message=JSON.parse(raw.toString());}catch{return;}
  if(!message||typeof message!=="object")return;
  if(message.type==="rtc"&&["studio","output","audio"].includes(ws.clientType)){
   const payload=JSON.stringify({type:"rtc",from:ws.clientType,signal:message.signal});
   for(const peer of clients.get(key)||[])if(peer!==ws&&peer.clientType!==ws.clientType)send(peer,{type:"rtc",from:ws.clientType,signal:message.signal});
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
   await savePersistentState(key,state);
   rooms.set(key,state);
   broadcast(key);
   send(ws,{type:"saved",updatedAt:state.updatedAt});
  });
  updateQueues.set(key,next);
  next.catch(error=>{console.error("Persistent save error:",error.message);send(ws,{type:"error",error:"save_failed"});if(rooms.has(key))send(ws,{type:"state",state:rooms.get(key)});}).finally(()=>{if(updateQueues.get(key)===next)updateQueues.delete(key);});
 });
 ws.on("close",()=>{clients.get(key)?.delete(ws);if(clients.get(key)?.size===0)clients.delete(key);if(ws.clientType==="audio")broadcastAudioListeners(key);});
});
server.listen(PORT,"0.0.0.0",()=>console.log("Bob Lost Studio listening on "+PORT));
