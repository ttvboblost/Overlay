const express=require("express");
const http=require("http");
const path=require("path");
const WebSocket=require("ws");
const {WebSocketServer}=WebSocket;
const app=express();
const server=http.createServer(app);
const wss=new WebSocketServer({noServer:true});
const PORT=process.env.PORT||10000;
const PUBLIC_DIR=path.join(__dirname,"public");
const SUPABASE_SYNC_URL=process.env.SUPABASE_SYNC_URL||"https://wxhmdvbsktdtdtzeweru.supabase.co/functions/v1/studio-sync";
app.disable("x-powered-by");
app.use(express.static(PUBLIC_DIR,{etag:true,maxAge:"1h"}));
app.get("/health",(_req,res)=>res.json({ok:true,service:"bob-lost-studio"}));
app.get(["/studio/:key","/output/:key"],(_req,res)=>res.sendFile(path.join(PUBLIC_DIR,"index.html")));
app.get("/",(_req,res)=>res.redirect("/studio/boblost-demo"));
const defaultState=()=>({currentScene:"inicio",scenes:[{id:"inicio",name:"Início"},{id:"chat",name:"Chat"},{id:"gameplay",name:"Gameplay"},{id:"fim",name:"Encerramento"}],cameraUrl:"",layers:[],updatedAt:Date.now()});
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
 return {
  currentScene:String(incoming.currentScene||"inicio").slice(0,40),
  scenes:incoming.scenes.slice(0,20).map((s,i)=>({id:String(s?.id||"scene-"+i).slice(0,40),name:String(s?.name||"Cena").slice(0,40)})),
  cameraUrl:typeof incoming.cameraUrl==="string"?incoming.cameraUrl.slice(0,2048):"",
  layers:incoming.layers.slice(0,80).map((l,i)=>({id:String(l?.id||"layer-"+i).slice(0,50),type:["image","iframe","text"].includes(l?.type)?l.type:"image",sceneId:String(l?.sceneId||"inicio").slice(0,40),src:typeof l?.src==="string"?l.src.slice(0,2048):"",text:typeof l?.text==="string"?l.text.slice(0,500):"",x:Math.max(0,Math.min(100,Number(l?.x)||0)),y:Math.max(0,Math.min(100,Number(l?.y)||0)),width:Math.max(5,Math.min(100,Number(l?.width)||30)),height:Math.max(5,Math.min(100,Number(l?.height)||20))})),
  updatedAt:Date.now()
 };
}
function send(ws,payload){if(ws.readyState===WebSocket.OPEN)ws.send(JSON.stringify(payload));}
function broadcast(key){const state=rooms.get(key);if(state)for(const client of clients.get(key)||[])send(client,{type:"state",state});}
server.on("upgrade",(request,socket,head)=>{
 const url=new URL(request.url,"http://localhost"),match=url.pathname.match(/^\\/ws\\/([a-zA-Z0-9_-]{4,80})$/);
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
  if(ws.clientType!=="studio"||!message||message.type!=="update")return;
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
