import test from "node:test";
import assert from "node:assert/strict";
import { setTimeout as tick } from "node:timers/promises";
import { createRequire } from "node:module";
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { spawn } from "node:child_process";
import { createHmac } from "node:crypto";
import { once } from "node:events";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { runInNewContext } from "node:vm";
const require=createRequire(import.meta.url);
const {sceneVersions,applySceneEdit}=require("../server/scene-edit.js");
const {create}=require("../public/scene-editor-sync.js");
const source=readFileSync(new URL("../server.js", import.meta.url),"utf8");
const sanitizer=runInNewContext(source.slice(source.indexOf("function sanitizeState"),source.indexOf("function send(ws,payload)"))+"\nsanitizeState",{
 projectSceneLayerFields:require("../server/scene-layer-fields.js").projectSceneLayerFields,
});
const scene=(id,extra={})=>({id,name:id,orientation:"landscape",...extra});
const layer=(id,sceneId,extra={})=>({id,sceneId,name:id,type:"text",text:id,x:50,y:50,width:30,height:20,...extra});
function fixture(){
 return {currentScene:"A",scenes:[scene("A",{defaultLayers:[{type:"image",name:"preset"}]}),scene("B")],
  layers:[layer("A1","A"),layer("B1","B")],settings:{countdown:{remainingSeconds:12}},deck:["B","A"],updatedAt:1};
}
function edit(state,sceneId,sceneChanges,layers){
 return {sceneId,scene:{...state.scenes.find(s=>s.id===sceneId),...sceneChanges},baseVersion:sceneVersions(state)[sceneId],layers};
}

test("scene save merges only its target and preserves concurrent settings, active scene, presets and other layers",()=>{
 const before=fixture(), command=edit(before,"A",{name:" Nova ",orientation:"portrait",defaultLayers:[]},[
  layer("A1","A",{height:33.75}),layer("A2","A"),
 ]);
 const b=layer("B1","B",{text:"mudou em outro aparelho"});
 const live={...before,currentScene:"B",settings:{countdown:{remainingSeconds:11}},layers:[before.layers[0],b]};
 assert.equal(sceneVersions(before).A,sceneVersions(live).A);
 assert.notEqual(sceneVersions(before).B,sceneVersions(live).B);
 const result=applySceneEdit(live,command,sanitizer,()=>5);
 assert.equal(result.error,undefined);
 assert.equal(result.state.currentScene,"B");
 assert.equal(result.state.scenes[0].name,"Nova");
 assert.equal(result.state.scenes[0].orientation,"portrait");
 assert.equal(result.state.scenes[0].defaultLayers,live.scenes[0].defaultLayers);
 assert.equal(result.state.settings,live.settings);
 assert.equal(result.state.deck,live.deck);
 assert.deepEqual(result.state.layers.map(l=>l.id),["A1","A2","B1"]);
 assert.equal(result.state.layers[0].height,33.75);
 assert.equal(result.state.layers[2],b);
 assert.equal(result.state.updatedAt,5);
 assert.equal(before.scenes[0].name,"A");
});
test("a same-scene change wins the race; crafted/out-of-scope edits cannot alter the saved document",()=>{
 const before=fixture(), command=edit(before,"A",{name:"alteração"},[layer("A2","A")]);
 assert.equal(applySceneEdit({...before,layers:[layer("A1","A",{x:10}),before.layers[1]]},command,sanitizer).error,"scene_conflict");
 assert.equal(applySceneEdit(before,{...command, layers:[layer("B1","B")]},sanitizer).error,"invalid_scene_edit");
 assert.equal(applySceneEdit(before,{...command, layers:[layer("B1","A")]},sanitizer).error,"invalid_scene_edit");
 assert.equal(applySceneEdit(before,{...command, layers:[layer("A2","A"),layer("A2","A")]},sanitizer).error,"invalid_scene_edit");
 assert.equal(applySceneEdit(before,{...command, layers:[layer("A2","A",{type:"iframe",src:"data:text/html,invalid"})]},sanitizer).error,"invalid_scene_layer");
 assert.equal(applySceneEdit(before,{...command, layers:Array.from({length:80},(_,i)=>layer("L"+i,"A"))},sanitizer).error,"scene_layer_limit");
 assert.equal(applySceneEdit({...before,scenes:[before.scenes[1]]},command,sanitizer).error,"scene_missing");
});

function browserHarness(t,{ms=12}={}){
 const events=[],screens=[],sockets=[];
 class StubSocket {
  constructor(url){this.url=url;this.readyState=0;this.sent=[];sockets.push(this);}
  open(){this.readyState=1;this.onopen?.();}
  receive(message){this.onmessage?.({data:JSON.stringify(message)});}
  send(value){this.sent.push(JSON.parse(value));}
  close(){this.readyState=3;this.onclose?.();}
 }
 const store=create({room:"fixture",WebSocket:StubSocket,location:{protocol:"https:",host:"studio.example"},
  debounceMs:ms,onState:s=>screens.push(s),onStatus:s=>events.push(s)});
 t.after(()=>store.destroy());
 store.start();
 const client=sockets.at(-1);
 client.open();
 const initial=fixture();
 const state=(value=initial)=>client.receive({type:"state",state:value,sceneVersions:sceneVersions(value)});
 const ack=(request,result,error)=>client.receive({type:"scene-edit-result",requestId:request.requestId,
  ok:!error,error,state:result,sceneVersions:sceneVersions(result)});
 state();
 return {store,client,initial,state,ack,events,screens,view:()=>screens.at(-1)};
}
async function until(predicate,timeout=1500){
 const start=Date.now();
 while(!predicate()){
  if(Date.now()-start>timeout)throw Error("Timed out waiting for editor save");
  await tick(5);
 }
}

test("autosave batches fast inputs, echoes optimistic state, and serializes next draft against its receipt",async t=>{
 const {store,client,initial,view,ack,events}=browserHarness(t);
 assert.match(client.url,/type=studio&editor=scene$/);
 store.change("A",scene("A"),[layer("A1","A",{x:20})]);
 store.change("A",scene("A"),[layer("A1","A",{x:30})]);
 assert.equal(client.sent.length,0);
 assert.equal(view().layers[0].x,30);
 await until(()=>client.sent.length===1);
 assert.equal(client.sent[0].type,"scene-edit");
 assert.equal(client.sent[0].layers[0].x,30);
 const saved=applySceneEdit(initial,client.sent[0],sanitizer).state;
 store.change("A",scene("A"),[layer("A1","A",{x:40})]);
 assert.equal(store.flush(),true);
 assert.equal(client.sent.length,1);
 ack(client.sent[0],saved);
 assert.equal(view().layers[0].x,40);
 await until(()=>client.sent.length===2);
 assert.equal(client.sent[1].baseVersion,sceneVersions(saved).A);
 assert.equal(client.sent[1].layers[0].x,40);
 ack(client.sent[1],applySceneEdit(saved,client.sent[1],sanitizer).state);
 assert.equal(store.hasPending(),false);
 assert.equal(events.at(-1).state,"saved");
});

test("a failed save rolls back the visible scene while preserving and explicitly recovering its draft",async t=>{
 const {store,client,initial,view,ack,events}=browserHarness(t);
 store.change("A",scene("A"),[layer("A1","A",{x:23.78})]);
 store.flush();
 assert.equal(view().layers[0].x,23.78);
 ack(client.sent[0],initial,"scene_save_failed");
 assert.equal(view().layers[0].x,50);
 assert.equal(events.at(-1).state,"failed");
 assert.equal(store.hasPending(),true);
 assert.equal(store.recoverable("A").draft.layers[0].x,23.78);
 assert.equal(store.retry("A"),true);
 assert.equal(view().layers[0].x,23.78);
 await until(()=>client.sent.length===2);
 ack(client.sent[1],applySceneEdit(initial,client.sent[1],sanitizer).state);
 assert.equal(store.recoverable("A"),null);
 assert.equal(store.hasPending(),false);
});

test("remote same-scene change during a gesture conflicts, never overwrites until explicit review",async t=>{
 const {store,client,initial,state,view,events}=browserHarness(t);
 const old=store.version("A");
 const latest={...initial,currentScene:"B",layers:[layer("A1","A",{x:16}),initial.layers[1]]};
 state(latest);
 store.change("A",scene("A"),[layer("A1","A",{x:90})],{expectedVersion:old});
 store.flush();
 assert.equal(client.sent.length,0);
 assert.equal(view().layers[0].x,16);
 assert.equal(view().currentScene,"B");
 assert.equal(events.at(-1).state,"conflict");
 assert.equal(store.retry("A"),false);
 assert.equal(store.recoverable("A").draft.layers[0].x,90);
 assert.equal(store.discard("A"),true);
 assert.equal(store.hasPending(),false);
});

test("a new gesture can continue after its own previous save was acknowledged",async t=>{
 const {store,client,initial,ack}=browserHarness(t);
 store.change("A",scene("A"),[layer("A1","A",{x:25})]);
 store.flush();
 const gestureBase=store.version("A");
 const saved=applySceneEdit(initial,client.sent[0],sanitizer).state;
 ack(client.sent[0],saved);
 store.change("A",scene("A"),[layer("A1","A",{x:80})],{expectedVersion:gestureBase});
 store.flush();
 await until(()=>client.sent.length===2);
 assert.equal(client.sent[1].baseVersion,sceneVersions(saved).A);
});

test("an external revert can revisit an old revision without falsely blocking the next gesture",async t=>{
 const {store,client,initial,state,ack,events}=browserHarness(t);
 const originalVersion=store.version("A");
 store.change("A",scene("A"),[layer("A1","A",{x:25})]);
 store.flush();
 const first=applySceneEdit(initial,client.sent[0],sanitizer).state;
 ack(client.sent[0],first);
 // Another device puts the exact original scene back, reusing its content hash.
 state(initial);
 const gestureVersion=store.version("A");
 assert.equal(gestureVersion,originalVersion);
 store.change("A",scene("A"),[layer("A1","A",{x:10})],{expectedVersion:gestureVersion});
 await until(()=>client.sent.length===2);
 assert.equal(client.sent[1].baseVersion,originalVersion);
 ack(client.sent[1],applySceneEdit(initial,client.sent[1],sanitizer).state);
 assert.equal(events.at(-1).state,"saved");
});

test("an external snapshot revisiting an own successor still conflicts with an active old gesture",async t=>{
 const {store,client,initial,state,ack,events,view}=browserHarness(t);
 store.change("A",scene("A"),[layer("A1","A",{x:25})]);
 store.flush();
 const first=applySceneEdit(initial,client.sent[0],sanitizer).state;
 ack(client.sent[0],first);
 state(initial);
 const old=store.version("A");
 state(first);
 store.change("A",scene("A"),[layer("A1","A",{x:90})],{expectedVersion:old});
 store.flush();
 await until(()=>events.at(-1).state==="conflict");
 assert.equal(client.sent.length,1);
 assert.equal(view().layers[0].x,25);
 assert.equal(events.at(-1).state,"conflict");
});

test("a disconnected writer keeps the unconfirmed draft; legacy servers are read only",t=>{
 const {store,client,view,initial}=browserHarness(t);
 store.change("A",scene("A"),[layer("A1","A",{x:30})]);
 store.flush();
 client.close();
 assert.equal(store.recoverable("A").draft.layers[0].x,30);
 assert.equal(view().layers[0].x,50);
 const another=browserHarness(t);
 another.client.receive({type:"state",state:initial});
 assert.equal(another.store.change("A",scene("A"),[layer("A1","A",{x:22})]),false);
 assert.equal(another.client.sent.length,0);
});

test("the actual authenticated WebSocket editor writes, broadcasts and rejects stale revisions", {timeout:10000}, async t=>{
 const WebSocket=require("ws");
 const directory=mkdtempSync(join(tmpdir(),"studio-scene-sync-test-"));
 t.after(()=>rmSync(directory,{recursive:true,force:true}));
 const hook=join(directory,"fake-cloud.cjs");
 writeFileSync(hook,String.raw`
 const http=require("node:http");
 const listen=http.Server.prototype.listen;
 http.Server.prototype.listen=function(...args){
  this.once("listening",()=>process.stdout.write("TEST_PORT "+this.address().port+"\n"));
  return listen.apply(this,args);
 };
 let cloud=${JSON.stringify(fixture())};
 globalThis.fetch=async (_url,{body})=>{
  const call=JSON.parse(body);
  if(call.action==="load")return Response.json({state:cloud});
  if(call.sessionToken!=="test-session")return Response.json({error:"forbidden"},{status:403});
  if(call.action==="authorize-room")return Response.json({authorized:call.roomKey==="fixture"});
  if(call.action==="save"){
   if(call.state.scenes.some(scene=>scene.name==="falhar"))return Response.json({error:"simulated"},{status:503});
   cloud=call.state;
   return Response.json({ok:true});
  }
  return Response.json({error:"unsupported"},{status:400});
 };
 `);
 const secret="not-a-real-test-secret-fixture-for-scene-editor";
 const child=spawn(process.execPath,["--require",hook,"server.js"],{
  cwd:new URL("..",import.meta.url),
  env:{...process.env,PORT:"0",SESSION_SECRET:secret,STUDIO_HANDOFF_SIGNING_KEY:""},
  stdio:["ignore","pipe","pipe"],
 });
 t.after(async ()=>{if(child.exitCode===null&&child.signalCode===null){const done=once(child,"exit");child.kill();await done;}});
 let log="";
 child.stdout.on("data",chunk=>{log+=chunk;});
 child.stderr.on("data",chunk=>{log+=chunk;});
 try{await until(()=>/TEST_PORT \d+/.test(log),4500);}
 catch (error){throw Error("Fixture server did not start: "+log,{cause:error});}
 const port=Number(log.match(/TEST_PORT (\d+)/)[1]);
 const address="ws://127.0.0.1:"+port+"/ws/fixture";
 const payload=Buffer.from(JSON.stringify({sub:"test-sub",email:"studio@example.invalid",sid:"test-session",role:"owner",exp:Date.now()/1000+60})).toString("base64url");
 const signature=createHmac("sha256",secret).update(payload).digest("base64url");
 const headers={Cookie:"bob_studio_session="+payload+"."+signature};
 function open(path,headers){
  const ws=new WebSocket(address+path,{headers});
  const received=[];
  ws.on("error",()=>{});
  ws.on("message",data=>received.push(JSON.parse(data)));
  t.after(()=>ws.terminate());
  return {ws,received,async get(match){
   await until(()=>received.some(match),2500);
   return received.splice(received.findIndex(match),1)[0];
  }};
 }
 const left=open("?type=studio&editor=scene",headers);
 const right=open("?type=studio&editor=scene",headers);
 const output=open("?type=output");
 const normal=open("?type=studio",headers);
 const first=await left.get(msg=>msg.type==="state");
 const stale=await right.get(msg=>msg.type==="state");
 assert.equal(first.sceneVersions.A,stale.sceneVersions.A);
 assert.equal(Object.keys(first.sceneVersions).length,2);
 assert.equal((await output.get(msg=>msg.type==="state")).sceneVersions,undefined);
 assert.equal((await normal.get(msg=>msg.type==="state")).sceneVersions,undefined);
 const message={type:"scene-edit", requestId:"r1", ...edit(first.state,"A",{name:"guardada"},[layer("A1","A",{x:22.33,rotation:32})])};
 left.ws.send(JSON.stringify(message));
 const result=await left.get(msg=>msg.type==="scene-edit-result"&&msg.requestId==="r1");
 assert.equal(result.ok,true);
 assert.equal(result.state.scenes[0].name,"guardada");
 assert.equal(result.state.layers[0].rotation,32);
 assert.equal(result.state.layers[1].id,"B1");
 assert.notEqual(result.sceneVersions.A,first.sceneVersions.A);
 const broadcast=await output.get(msg=>msg.type==="state"&&msg.state.scenes[0].name==="guardada");
 assert.equal(broadcast.state.layers[0].x,22.33);
 assert.equal(broadcast.sceneVersions,undefined);

 right.ws.send(JSON.stringify({...message,requestId:"stale",scene:{...message.scene,name:"não gravar"}}));
 const wrong=await right.get(msg=>msg.type==="scene-edit-result"&&msg.requestId==="stale");
 assert.equal(wrong.ok,false);
 assert.equal(wrong.error,"scene_conflict");
 assert.equal(wrong.state.scenes[0].name,"guardada");

 await tick(140);
 left.ws.send(JSON.stringify({type:"scene-edit",requestId:"failing",...edit(result.state,"A",{name:"falhar"},[layer("A1","A")])}));
 const failed=await left.get(msg=>msg.type==="scene-edit-result"&&msg.requestId==="failing");
 assert.equal(failed.ok,false);
 assert.equal(failed.error,"scene_save_failed");
 assert.equal(failed.state.scenes[0].name,"guardada");
 assert.equal(failed.sceneVersions.A,result.sceneVersions.A);
});
