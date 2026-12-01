const express=require("express");
const http=require("http");
const path=require("path");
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

app.post("/api/studio-sync",async(req,res)=>{const payload=req.body&&typeof req.body==="object"?req.body:{};if(!["load","create-upload","list-assets","delete-asset"].includes(payload.action))return res.status(400).json({error:"invalid_action"});try{const data=await callSyncFunction({...payload,roomKey:String(payload.roomKey||"")});return res.json(data);}catch(error){console.error("Studio sync proxy error:",error.message);return res.status(502).json({error:"sync_failed",message:"Falha ao acessar os arquivos do Studio."});}});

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
app.get("/chat-view/:channel",(req,res)=>{const channel=String(req.params.channel||"").toLowerCase();if(!/^[a-z0-9_]{1,25}$/.test(channel))return res.status(400).type("text").send("Canal Twitch inválido.");res.set("Cache-Control","no-store, no-cache, must-revalidate");res.set("X-Frame-Options","SAMEORIGIN");return res.sendFile(path.join(PUBLIC_DIR,"chat.html"));});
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
app.get("/",(_req,res)=>res.sendFile(path.join(PUBLIC_DIR,"index.html")));
const defaultState=()=>({currentScene:null,scenes:[],deck:[],cameraUrl:"",layers:[],settings:{stinger:{type:"slide",duration:5000,cut:50,volume:.7,imageUrl:"",audioUrl:""}},updatedAt:Date.now()});
const rooms=new Map(),clients=new Map(),roomLoads=new Map(),updateQueues=new Map();
async function callSyncFunction(payload){
 const response=await fetch(SUPABASE_SYNC_URL,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload),signal:AbortSignal.timeout(15000)});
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
  if(typeof value!=="string"||!value.trim())return "";
  try{const url=new URL(value.trim());return url.protocol==="https:"?value:"";}catch{return "";}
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
  const rawSrc=typeof layer?.src==="string"?layer.src:"";const isImageData=type==="image"&&rawSrc.length<=700000&&/^data:image\/(?:webp|png|jpeg|gif);base64,[A-Za-z0-9+/=]+$/.test(rawSrc);const src=(type==="text"||type==="camera")?"":(isImageData?rawSrc:(type==="iframe"?safeChatHttps(rawSrc):safeHttps(rawSrc)));
  const text=typeof layer?.text==="string"?layer.text.slice(0,500):"";
  if(type!=="text"&&type!=="camera"&&!src)return null;
  if(type==="text"&&!text.trim())return null;
  return {id,type,sceneId,src,text,name:String(layer?.name||"Camada").slice(0,100),color:/^#[0-9a-f]{6}$/i.test(layer?.color||"")?layer.color:"#ffffff",fontSize:Math.max(8,Math.min(240,Number(layer?.fontSize)||56)),cameraDeviceId:type==="camera"?String(layer?.cameraDeviceId||"").slice(0,256):"",mirror:type==="camera"&&layer?.mirror===true,visible:layer?.visible!==false,locked:layer?.locked===true,x:Math.max(0,Math.min(100,Number(layer?.x)||0)),y:Math.max(0,Math.min(100,Number(layer?.y)||0)),width:Math.max(1,Math.min(100,Number(layer?.width)||30)),height:Math.max(1,Math.min(200,Number(layer?.height)||20))};
 }).filter(Boolean);
 const rawDeck=Array.isArray(incoming.deck)?incoming.deck:[];
 const deck=[...new Set(rawDeck.map(id=>String(id)).filter(id=>sceneIds.has(id)))].slice(0,20);
 const rawSettings=incoming.settings&&typeof incoming.settings==="object"?incoming.settings:{};const rawStinger=rawSettings.stinger&&typeof rawSettings.stinger==="object"?rawSettings.stinger:{};const stinger={type:["slide","wipe","flash"].includes(rawStinger.type)?rawStinger.type:"slide",duration:5000,cut:Math.max(10,Math.min(90,Number(rawStinger.cut)||50)),volume:Math.max(0,Math.min(1,Number(rawStinger.volume??0.7))),imageUrl:safeHttps(rawStinger.imageUrl),audioUrl:safeHttps(rawStinger.audioUrl)};const chatUrl=safeHttps(rawSettings.chatUrl);return {currentScene,scenes,deck,cameraUrl,layers:scenes.length?layers:[],settings:{stinger},updatedAt:Date.now()};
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
 const key=match[1],clientType=["output","audio"].includes(url.searchParams.get("type"))?url.searchParams.get("type"):"studio";if(clientType==="output"||clientType==="audio")console.log("[OUTPUT] websocket upgrade requested",clientType, key);
 const roomClients=clients.get(key)||new Set();if(roomClients.size>=8)return socket.destroy();
 wss.handleUpgrade(request,socket,head,ws=>{ws.roomKey=key;ws.clientType=clientType;console.log("[WS] connected",clientType);wss.emit("connection",ws);});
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
    const state=sanitizeState(incoming);
    if(state.currentScene!==nextSceneId||!state.scenes.some(scene=>scene.id===nextSceneId))throw new Error("Invalid target scene");
    await savePersistentState(key,state);
    rooms.set(key,state);
    console.log("[SCENE] switch saved",nextSceneId,"outputClients",[...(clients.get(key)||[])].filter(client=>client.clientType==="output"&&client.readyState===WebSocket.OPEN).length);
    send(ws,{type:"saved",updatedAt:state.updatedAt});
    const transition={type:"transition",nextSceneId,config:{type:["slide","wipe","flash"].includes(cfg.type)?cfg.type:"slide",duration:Math.max(250,Math.min(15000,Number(cfg.duration)||5000)),cut:Math.max(10,Math.min(90,Number(cfg.cut)||50)),volume:Math.max(0,Math.min(1,Number(cfg.volume)||0))},imageUrl:safeImage,audioUrl:safeAudio};
    // Primeiro cobre a cena antiga; troca o conteúdo exatamente no ponto de corte.
    for(const peer of clients.get(key)||[])if((peer.clientType==="output"||peer.clientType==="audio")&&peer.readyState===WebSocket.OPEN)send(peer,transition);
    const cutDelay=Math.round(transition.config.duration*Math.min(100,transition.config.cut+2)/100);
    setTimeout(()=>broadcast(key),cutDelay);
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
   await savePersistentState(key,state);
   rooms.set(key,state);
   broadcast(key);
   send(ws,{type:"saved",updatedAt:state.updatedAt});
  });
  updateQueues.set(key,next);
  next.catch(error=>{console.error("Persistent save error:",error.message);send(ws,{type:"error",error:"save_failed"});if(rooms.has(key))send(ws,{type:"state",state:rooms.get(key)});}).finally(()=>{if(updateQueues.get(key)===next)updateQueues.delete(key);});
 });
 ws.on("close",()=>{console.log("[WS] disconnected",ws.clientType);clients.get(key)?.delete(ws);if(clients.get(key)?.size===0)clients.delete(key);if(ws.clientType==="audio")broadcastAudioListeners(key);});
});
server.listen(PORT,"0.0.0.0",()=>console.log("Bob Lost Studio listening on "+PORT));
