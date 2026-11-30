const express=require("express");
const http=require("http");
const path=require("path");
const crypto=require("crypto");
const WebSocket=require("ws");
const {WebSocketServer}=WebSocket;
const app=express();
const server=http.createServer(app);
const wss=new WebSocketServer({noServer:true,maxPayload:512*1024});
const PORT=process.env.PORT||10000;
const PUBLIC_DIR=path.join(__dirname,"public");
const SUPABASE_SYNC_URL=process.env.SUPABASE_SYNC_URL||"https://wxhmdvbsktdtdtzeweru.supabase.co/functions/v1/studio-sync";
const TWITCH_CLIENT_ID=process.env.TWITCH_CLIENT_ID||"";
const TWITCH_REDIRECT_URI=process.env.TWITCH_REDIRECT_URI||"https://bob-lost-studio.onrender.com/twitch/callback";
const twitchOAuthStates=new Map(),twitchSessions=new Map(),twitchSockets=new Map();
function broadcastChat(roomKey,payload){for(const client of clients.get(roomKey)||[])send(client,{type:"chat",...payload});}
function closeTwitchChat(roomKey){const socket=twitchSockets.get(roomKey);if(socket){try{socket.close();}catch{}twitchSockets.delete(roomKey);}}
function connectTwitchChat(roomKey,accessToken,login,channel){
 closeTwitchChat(roomKey);
 const socket=new WebSocket("wss://irc-ws.chat.twitch.tv:443");
 twitchSockets.set(roomKey,socket);
 socket.on("open",()=>{socket.send("PASS oauth:"+accessToken);socket.send("NICK "+login);socket.send("CAP REQ :twitch.tv/tags twitch.tv/commands");socket.send("JOIN #"+channel);broadcastChat(roomKey,{event:"status",status:"connecting",channel});});
 socket.on("message",raw=>{
  const data=raw.toString();
  for(const line of data.split(/\r?\n/)){
   if(!line)continue;
   if(line.startsWith("PING")){socket.send("PONG :"+line.slice(5));continue;}
   const match=line.match(/^@([^ ]+) :([^! ]+)!.* PRIVMSG #[^ ]+ :(.*)$/);
   if(match){const tags=Object.fromEntries(match[1].split(";").map(part=>{const i=part.indexOf("=");return i<0?[part,""]:[part.slice(0,i),part.slice(i+1).replace(/\\s/g," ")];}));broadcastChat(roomKey,{event:"message",message:{id:tags["id"]||crypto.randomUUID(),user:tags["display-name"]||match[2],text:match[3],color:tags["color"]||"",badges:tags["badges"]||"",timestamp:Date.now()}});}
   if(line.includes(" 001 "))broadcastChat(roomKey,{event:"status",status:"connected",channel});
   if(line.includes("Login authentication failed")||line.includes("  NOTICE "))broadcastChat(roomKey,{event:"status",status:"error",message:"A Twitch recusou a autenticação. Reconecte a conta."});
  }
 });
 socket.on("close",()=>{if(twitchSockets.get(roomKey)===socket)twitchSockets.delete(roomKey);broadcastChat(roomKey,{event:"status",status:"disconnected"});});
 socket.on("error",()=>broadcastChat(roomKey,{event:"status",status:"error",message:"Não foi possível abrir a conexão com o chat da Twitch."}));
}
app.disable("x-powered-by");
app.use(express.static(PUBLIC_DIR,{etag:true,maxAge:"1h"}));
app.get("/health",(_req,res)=>res.json({ok:true,service:"bob-lost-studio",twitchConfigured:Boolean(TWITCH_CLIENT_ID)}));
app.get("/twitch/connect",(req,res)=>{
 const room=String(req.query.room||""),channel=String(req.query.channel||"").trim().toLowerCase().replace(/^#/,"");
 if(!/^[a-zA-Z0-9_-]{4,80}$/.test(room)||!/^[a-z0-9_]{1,25}$/.test(channel))return res.status(400).send("Sala ou canal Twitch inválido.");
 if(!TWITCH_CLIENT_ID)return res.status(503).send("Integração Twitch ainda não configurada no servidor.");
 const state=crypto.randomBytes(24).toString("hex");
 const verifier=crypto.randomBytes(32).toString("base64url");
 const challenge=crypto.createHash("sha256").update(verifier).digest("base64url");
 twitchOAuthStates.set(state,{room,channel,verifier,expires:Date.now()+10*60*1000});
 for(const [key,value] of twitchOAuthStates)if(value.expires<Date.now())twitchOAuthStates.delete(key);
 const params=new URLSearchParams({client_id:TWITCH_CLIENT_ID,redirect_uri:TWITCH_REDIRECT_URI,response_type:"code",scope:"chat:read",state,force_verify:"true",code_challenge:challenge,code_challenge_method:"S256"});
 res.redirect("https://id.twitch.tv/oauth2/authorize?"+params.toString());
});
app.get("/twitch/callback",async(req,res)=>{
 const state=String(req.query.state||""),saved=twitchOAuthStates.get(state);twitchOAuthStates.delete(state);
 if(!saved||saved.expires<Date.now())return res.status(400).send("Autorização expirada. Volte ao Studio e tente novamente.");
 if(req.query.error)return res.redirect("/studio/"+encodeURIComponent(saved.room)+"?twitch=denied");
 try{
  const body=new URLSearchParams({client_id:TWITCH_CLIENT_ID,code:String(req.query.code||""),code_verifier:saved.verifier,grant_type:"authorization_code",redirect_uri:TWITCH_REDIRECT_URI});
  const tokenResponse=await fetch("https://id.twitch.tv/oauth2/token",{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},body,signal:AbortSignal.timeout(15000)});
  const token=await tokenResponse.json();if(!tokenResponse.ok||!token.access_token)throw new Error("Token exchange failed");
  const validate=await fetch("https://id.twitch.tv/oauth2/validate",{headers:{Authorization:"OAuth "+token.access_token},signal:AbortSignal.timeout(10000)});
  const identity=await validate.json();if(!validate.ok||!identity.login||!identity.scopes?.includes("chat:read"))throw new Error("Twitch token validation failed");
  twitchSessions.set(saved.room,{accessToken:token.access_token,refreshToken:token.refresh_token,login:identity.login,channel:saved.channel,expiresAt:Date.now()+Number(token.expires_in||0)*1000});
  connectTwitchChat(saved.room,token.access_token,identity.login,saved.channel);
  res.redirect("/studio/"+encodeURIComponent(saved.room)+"?twitch=connected");
 }catch(error){console.error("Twitch OAuth error:",error.message);res.redirect("/studio/"+encodeURIComponent(saved.room)+"?twitch=error");}
});
app.get("/twitch/status",(req,res)=>{const room=String(req.query.room||"");const session=twitchSessions.get(room);res.json({configured:Boolean(TWITCH_CLIENT_ID),connected:Boolean(session&&twitchSockets.has(room)),channel:session?.channel||"",login:session?.login||""});});
app.post("/twitch/disconnect",express.json(),(req,res)=>{const room=String(req.body?.room||"");closeTwitchChat(room);twitchSessions.delete(room);broadcastChat(room,{event:"status",status:"disconnected"});res.json({ok:true});});
app.get(["/studio/:key","/output/:key"],(_req,res)=>res.sendFile(path.join(PUBLIC_DIR,"index.html")));
app.get("/",(_req,res)=>res.redirect("/studio/boblost-demo"));
const defaultState=()=>({currentScene:"cena-1",scenes:[{id:"cena-1",name:"Cena 1"}],deck:[],cameraUrl:"",layers:[],updatedAt:Date.now()});
const rooms=new Map(),clients=new Map(),roomLoads=new Map(),updateQueues=new Map();
async function callSyncFunction(payload){
 const response=await fetch(SUPABASE_SYNC_URL,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload),signal:AbortSignal.timeout(10000)});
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
  return {id,name:String(scene?.name||"Cena").trim().slice(0,40)||"Cena"};
 });
 if(scenes.length===0)scenes.push({id:"inicio",name:"Início"});
 const sceneIds=new Set(scenes.map(scene=>scene.id));
 const requestedScene=String(incoming.currentScene||"");
 const currentScene=sceneIds.has(requestedScene)?requestedScene:scenes[0].id;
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
  const type=["image","iframe","text"].includes(layer?.type)?layer.type:"image";
  const sceneId=sceneIds.has(String(layer?.sceneId||""))?String(layer.sceneId):currentScene;
  const src=type==="text"?"":safeHttps(layer?.src);
  const text=typeof layer?.text==="string"?layer.text.slice(0,500):"";
  if(type!=="text"&&!src)return null;
  if(type==="text"&&!text.trim())return null;
  return {id,type,sceneId,src,text,x:Math.max(0,Math.min(100,Number(layer?.x)||0)),y:Math.max(0,Math.min(100,Number(layer?.y)||0)),width:Math.max(5,Math.min(100,Number(layer?.width)||30)),height:Math.max(5,Math.min(100,Number(layer?.height)||20))};
 }).filter(Boolean);
 const rawDeck=Array.isArray(incoming.deck)?incoming.deck:[];
 const deck=[...new Set(rawDeck.map(id=>String(id)).filter(id=>sceneIds.has(id)))].slice(0,20);
 return {currentScene,scenes,deck,cameraUrl,layers,updatedAt:Date.now()};
}
function send(ws,payload){if(ws.readyState===WebSocket.OPEN)ws.send(JSON.stringify(payload));}
function broadcast(key){const state=rooms.get(key);if(state)for(const client of clients.get(key)||[])send(client,{type:"state",state});}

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
server.on("upgrade",(request,socket,head)=>{
 const url=new URL(request.url,"http://localhost"),match=url.pathname.match(/^\/ws\/([a-zA-Z0-9_-]{4,80})$/);
 if(!match)return socket.destroy();
 const key=match[1];
 wss.handleUpgrade(request,socket,head,ws=>{ws.roomKey=key;ws.clientType=url.searchParams.get("type")==="output"?"output":"studio";wss.emit("connection",ws);});
});
wss.on("connection",ws=>{
 const key=ws.roomKey;
 if(!clients.has(key))clients.set(key,new Set());
 clients.get(key).add(ws);
 const ready=ensureRoomLoaded(key);
 ready.then(state=>send(ws,{type:"state",state})).catch(error=>{console.error("Persistent load error:",error.message);send(ws,{type:"error",error:"persistence_unavailable"});ws.close(1011,"Persistent storage unavailable");});
 ws.on("message",raw=>{
  let message;try{message=JSON.parse(raw.toString());}catch{return;}
  if(!message||typeof message!=="object")return;
  if(message.type==="rtc"&&["studio","output"].includes(ws.clientType)){
   const payload=JSON.stringify({type:"rtc",from:ws.clientType,signal:message.signal});
   for(const peer of clients.get(key)||[])if(peer!==ws&&peer.clientType!==ws.clientType)send(peer,{type:"rtc",from:ws.clientType,signal:message.signal});
   return;
  }
  if(ws.clientType!=="studio"||message.type!=="update")return;
  const incoming=message.state;
  if(!incoming||!Array.isArray(incoming.scenes)||!Array.isArray(incoming.layers))return;
  const previous=updateQueues.get(key)||Promise.resolve();
  const next=previous.catch(()=>{}).then(async()=>{
   await ready;
   const state=sanitizeState(incoming);
   await savePersistentState(key,state);
   rooms.set(key,state);broadcast(key);send(ws,{type:"saved",updatedAt:state.updatedAt});
  });
  updateQueues.set(key,next);
  next.catch(error=>{console.error("Persistent save error:",error.message);send(ws,{type:"error",error:"save_failed"});}).finally(()=>{if(updateQueues.get(key)===next)updateQueues.delete(key);});
 });
 ws.on("close",()=>{clients.get(key)?.delete(ws);if(clients.get(key)?.size===0)clients.delete(key);});
});
server.listen(PORT,"0.0.0.0",()=>console.log("Bob Lost Studio listening on "+PORT));
