import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import {readFileSync} from "node:fs";
import serverCamera from "../server/global-camera.js";
import deckCamera from "../server/deck-facecam.js";
import {projectGlobalCamera as edgeCamera} from "../supabase/functions/studio-sync-v2/global-camera.mjs";
import {toPublicState} from "../supabase/functions/studio-sync-v2/public-state.mjs";
const js=readFileSync(new URL("../public/studio-app.js",import.meta.url),"utf8");
const coreSource=readFileSync(new URL("../public/studio-core.js",import.meta.url),"utf8");
const json=v=>JSON.parse(JSON.stringify(v));
const state={currentScene:"one",scenes:[{id:"one"},{id:"two"}],layers:[
  {id:"old",sceneId:"one",type:"camera",x:40,y:80,width:30,height:20,visible:true,cameraDeviceId:"local-only"},
  {id:"title",sceneId:"two",type:"text",visible:true,text:"Second"}
],settings:{stinger:{}}};
test("global visibility is independent of scenes and preserves saved legacy layers",()=>{
 const on=deckCamera.updateDeckFacecam(state,{scope:"global",visible:true});
 assert.deepEqual(on.layers,state.layers);
 assert.deepEqual(on.settings.globalCamera,{enabled:true,x:40,y:80,width:30,height:20,mirror:true});
 const ctx={window:{}};vm.runInNewContext(coreSource,ctx);const core=ctx.window.BobLostStudioCore;
 for(const sceneId of ["one","two"]){
   const effective=core.visibleCompositionLayers(on,sceneId),cameras=effective.filter(l=>l.type==="camera");
   assert.equal(cameras.length,1);assert.equal(cameras[0].id,"@studio-global-camera");
   assert.equal(cameras[0].x,40);assert.equal(cameras[0].sceneId,sceneId);
 }
 const off=deckCamera.updateDeckFacecam({...on,currentScene:"two"},{scope:"global",visible:false});
 assert.deepEqual(off.layers,state.layers);assert.equal(core.visibleCompositionLayers(off,"one").filter(l=>l.type==="camera").length,0);
 const stale=serverCamera.preserveGlobalCamera({settings:{stinger:{},globalCamera:on.settings.globalCamera}},off);
 assert.equal(stale.settings.globalCamera.enabled,false,"stale scene save must not turn camera on");
 assert.equal(serverCamera.preserveGlobalCamera({settings:{globalCamera:on.settings.globalCamera}},state).settings.globalCamera,undefined);
});
test("Edge and Render share bounded layout projection; camera opt-in and IDs are never in global state",()=>{
 const raw={enabled:true,x:1000,y:-900,width:300,height:1,mirror:false,deviceId:"hidden",autoOpen:true,permission:"granted"};
 const projected=serverCamera.projectGlobalCamera(raw);
 assert.deepEqual(projected,edgeCamera(raw));
 assert.deepEqual(projected,{enabled:true,x:50,y:2.5,width:100,height:5,mirror:false});
 const persisted=toPublicState({...state,settings:{globalCamera:raw}}).settings.globalCamera;
 assert.deepEqual(persisted,projected);
 assert.equal(edgeCamera({enabled:"true"}),undefined);
 assert.equal(toPublicState(state).settings.globalCamera,undefined);
});
function fixture({native=true,optIn=false,permission="granted",enabled=true,claim=true,nativeState="idle"}={}){
 const storage=new Map(optIn?[["bls.frontCamera.v1:roomA","1"]]:[]);
 const tracks=[],requests=[],messages=[],nodes={};
 const doc={hidden:false,getElementById(id){return nodes[id]??={textContent:"",setAttribute(){}}},addEventListener(){}};
 const ctx={mode:"studio",key:"roomA",document:doc,crypto,WebSocket:{OPEN:1},state:{settings:{globalCamera:{enabled}}},
  ws:{readyState:1,send(raw){const m=JSON.parse(raw);messages.push(m);if(m.type==="camera-publisher-claim")queueMicrotask(()=>api.settle(m.requestId,claim));}},
  cameraOpening:false,cameraBlockedByNative:false,nativeCameraStream:null,cameraPeer:null,cameraPendingCandidates:[],intentionalCamera:null,
  navigator:{permissions:{query:async()=>({state:permission})},mediaDevices:{getUserMedia:async opts=>{
    requests.push(opts);const track={kind:"video",readyState:"live",getSettings:()=>({facingMode:"user"}),stop(){this.readyState="ended"}};
    tracks.push(track);return {getTracks:()=>[track],getVideoTracks:()=>[track]};
  }}},
  renderStudio(){},createCameraPeer:()=>({getSenders:()=>[],addTrack(){}}),setGlobalCameraVisibility:async visible=>{ctx.state.settings.globalCamera.enabled=visible;return true;},
  window:{Capacitor:{isNativePlatform:()=>native,getPlatform:()=>"android",Plugins:{BobLive:{getStatus:async()=>({state:nativeState}),getCapabilities:async()=>({cameraPermissionGranted:permission==="granted"})}}},
    localStorage:{getItem:k=>storage.get(k)||null,setItem:(k,v)=>storage.set(k,v)},addEventListener(){}},setTimeout,clearTimeout,queueMicrotask};
 vm.runInNewContext(coreSource,ctx);ctx.studioCore=ctx.window.BobLostStudioCore;
 const snippet=js.slice(js.indexOf("  // Device-local opt-in:"),js.indexOf("  async function refreshNativeCameraDevices("));
 const api=vm.runInNewContext(snippet+"\n;({request:requestGlobalFront,sync:syncGlobalCamera,stop:stopGlobalLocalCamera,settle:settleCameraClaim,authorize:()=>{cameraRoomAuthorized=true},active:()=>globalLocalActive})",ctx);
 return {api,ctx,storage,requests,tracks,messages,nodes};
}
const flush=()=>new Promise(r=>setImmediate(r));
test("only the authenticated, explicitly designated Android device restores a granted front camera",async()=>{
 for(const opts of [{optIn:false},{optIn:true,native:false},{optIn:true,permission:"prompt"},{optIn:true,claim:false},{optIn:true,nativeState:"live"},{optIn:true,enabled:false}]){
  const f=fixture(opts);f.api.authorize();f.api.sync();await flush();await flush();assert.equal(f.requests.length,0,JSON.stringify(opts));
 }
 const f=fixture({optIn:true});f.api.sync();await flush();assert.equal(f.requests.length,0);
 f.api.authorize();f.api.sync();await flush();await flush();
 assert.equal(f.requests.length,1);assert.equal(f.api.active(),true);
 assert.equal(f.requests[0].audio,false);assert.equal(f.requests[0].video.facingMode.exact,"user");
 f.ctx.state.currentScene="another";f.api.sync();await flush();assert.equal(f.requests.length,1);
 f.api.stop(true);assert.equal(f.tracks[0].readyState,"ended");assert.equal(f.storage.get("bls.frontCamera.v1:roomA"),"0");
 assert.ok(f.messages.some(m=>m.type==="camera-publisher-release"));
});
test("explicit local activation acquires one front camera, turns global visibility on and stores device consent",async()=>{
 const f=fixture({optIn:false,enabled:false});f.api.authorize();
 assert.equal(await f.api.request(false),true);
 assert.equal(f.ctx.state.settings.globalCamera.enabled,true);assert.equal(f.storage.get("bls.frontCamera.v1:roomA"),"1");
 assert.equal(f.requests.length,1);assert.equal(f.requests[0].audio,false);f.ctx.state.settings.globalCamera.enabled=false;
 f.api.sync();assert.equal(f.tracks[0].readyState,"ended");
});

test("actual authenticated room sockets serialize camera publishers and retain global visibility through stale scene writes",{timeout:15000},async t=>{
 const {fork}=await import("node:child_process"),{once}=await import("node:events"),{createHmac}=await import("node:crypto");
 const {mkdtempSync,writeFileSync,rmSync}=await import("node:fs"),{tmpdir}=await import("node:os"),{join}=await import("node:path"),{default:WebSocket}=await import("ws");
 const dir=mkdtempSync(join(tmpdir(),"bls-camera-fixture-"));t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const hook=join(dir,"mock-cloud.cjs");
 writeFileSync(hook,`
const http=require("http"),listen=http.Server.prototype.listen;
http.Server.prototype.listen=function(...args){this.once("listening",()=>process.send({port:this.address().port}));return listen.apply(this,args);};
const rooms=new Map([["roomA",${JSON.stringify(state)}],["roomB",${JSON.stringify(state)}]]);
globalThis.fetch=async(url,options)=>{
 const req=JSON.parse(options.body);
 if(req.action==="authorize-room")return Response.json({authorized:(req.sessionToken==="A"&&req.roomKey==="roomA")||(req.sessionToken==="B"&&req.roomKey==="roomB")});
 if(req.action==="load")return Response.json({state:rooms.get(req.roomKey)});
 if(req.action==="save"){rooms.set(req.roomKey,req.state);return Response.json({ok:true});}
 return Response.json({error:"fixture_unsupported"},{status:400});
};
`);
 const secret="isolated-global-camera-test-secret-value",root=new URL("..",import.meta.url);
 const child=fork(new URL("../server.js",import.meta.url),[],{cwd:root,execArgv:["--require",hook],env:{PORT:"0",SESSION_SECRET:secret,SUPABASE_SYNC_URL_V2:"https://edge.example.invalid/"},stdio:["ignore","ignore","ignore","ipc"]});
 t.after(async()=>{if(child.exitCode===null&&child.signalCode===null){const done=once(child,"exit");child.kill();await done;}});
 const [ready]=await once(child,"message");
 function cookie(sid){const payload=Buffer.from(JSON.stringify({sub:sid,email:sid+"@example.invalid",sid,role:"user",exp:Date.now()/1000+120})).toString("base64url");return "bob_studio_session="+payload+"."+createHmac("sha256",secret).update(payload).digest("base64url");}
 const wait=ms=>new Promise(r=>setTimeout(r,ms));
 function open(room,type,sid){
  const socket=new WebSocket("ws://127.0.0.1:"+ready.port+"/ws/"+room+"?type="+type,{headers:sid?{Cookie:cookie(sid)}:{}});
  const received=[];socket.on("error",()=>{});socket.on("message",raw=>received.push(JSON.parse(raw)));
  t.after(()=>socket.terminate());
  return {socket,received,send:x=>socket.send(JSON.stringify(x)),get:async test=>{const deadline=Date.now()+2500;while(Date.now()<deadline){const index=received.findIndex(test);if(index>=0)return received.splice(index,1)[0];await wait(10);}throw Error("socket response timeout");}};
 }
 const a=open("roomA","studio","A"),controller=open("roomA","studio","A"),other=open("roomB","studio","B"),output=open("roomA","output");
 const original=(await a.get(m=>m.type==="state")).state;
 await Promise.all([controller,other,output].map(c=>c.get(m=>m.type==="state")));
 const claim=async (client,id)=>{client.send({type:"camera-publisher-claim",requestId:id});return (await client.get(m=>m.type==="camera-publisher-result"&&m.requestId===id)).ok;};
 assert.equal(await claim(a,"a"),true);assert.equal(await claim(controller,"blocked"),false);assert.equal(await claim(other,"other"),true);
 // Controllers and output clients cannot acquire or inject a competing source.
 output.send({type:"camera-publisher-claim",requestId:"forged"});await wait(50);
 assert.equal(output.received.some(m=>m.requestId==="forged"),false);
 controller.send({type:"rtc",signal:{description:{type:"offer",sdp:"blocked"}}});await wait(50);
 assert.equal(output.received.some(m=>m.signal?.description?.sdp==="blocked"),false);
 a.send({type:"rtc",signal:{description:{type:"offer",sdp:"publisher"}}});
 assert.equal((await output.get(m=>m.type==="rtc")).signal.description.sdp,"publisher");
 output.send({type:"rtc",signal:{description:{type:"answer",sdp:"receiver"}}});
 assert.equal((await a.get(m=>m.type==="rtc")).signal.description.sdp,"receiver");
 assert.equal(controller.received.some(m=>m.type==="rtc"),false);
 controller.send({type:"deck-facecam",scope:"global",visible:true,nativeCaptureEnabled:true,requestId:"on"});
 assert.equal((await controller.get(m=>m.type==="deck-facecam-result"&&m.requestId==="on")).ok,true);
 assert.equal((await output.get(m=>m.type==="state"&&m.state.settings.globalCamera?.enabled===true)).state.settings.globalCamera.enabled,true);
 a.send({type:"update",state:{...original,currentScene:"two"}});
 const moved=await output.get(m=>m.type==="state"&&m.state.currentScene==="two");
 assert.equal(moved.state.settings.globalCamera.enabled,true);
 assert.equal(moved.state.settings.globalCamera.nativeCaptureEnabled,true);
 assert.equal(other.received.some(m=>m.type==="state"&&m.state.settings?.globalCamera?.nativeCaptureEnabled===true),false);
 a.send({type:"camera-publisher-release"});await wait(40);
 assert.equal(await claim(controller,"released"),true);
 const unauthorized=open("roomA","studio","B");await new Promise(resolve=>unauthorized.socket.once("close",resolve));
 assert.equal(unauthorized.received.length,0);
});

test("Deck capture flag is independently persisted in bounded public projection",()=>{
 const disabled=deckCamera.updateDeckFacecam(state,{scope:"global",visible:false,nativeCaptureEnabled:false});
 assert.equal(disabled.settings.globalCamera.nativeCaptureEnabled,false);
 assert.equal(toPublicState(disabled).settings.globalCamera.nativeCaptureEnabled,false);
 assert.equal(serverCamera.preserveGlobalCamera({settings:{}},disabled).settings.globalCamera.nativeCaptureEnabled,false);
 const on=deckCamera.updateDeckFacecam(disabled,{scope:"global",visible:true,nativeCaptureEnabled:true});
 assert.equal(edgeCamera(on.settings.globalCamera).nativeCaptureEnabled,true);
 assert.equal(serverCamera.updateGlobalCamera(on,false).settings.globalCamera.nativeCaptureEnabled,true);
 assert.equal(deckCamera.updateDeckFacecam(on,{scope:"global",visible:false,nativeCaptureEnabled:"false"}),null);
});
