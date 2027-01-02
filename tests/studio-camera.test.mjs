import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import {readFileSync} from "node:fs";
const js=readFileSync(new URL("../public/studio-app.js",import.meta.url),"utf8");
const coreSource=readFileSync(new URL("../public/studio-core.js",import.meta.url),"utf8");
function setup(){
 const state={layers:[],currentScene:"one"},requests=[],elements={};
 let permission="prompt",permissionChecks=0;
 const el=id=>elements[id]??={value:"",replaceChildren(){},add(){},addEventListener(){}};
 const ctx={mode:"studio",micOpening:false,micStream:null,nativeLiveEnabled:false,document:{getElementById:el},Option:class{},state,nativeCameraStream:null,cameraPeer:null,crypto,
   navigator:{permissions:{query:async()=>{permissionChecks++;return {state:permission};}},mediaDevices:{enumerateDevices:async()=>[],getUserMedia:opts=>new Promise((resolve,reject)=>requests.push({opts,resolve,reject}))}},
   renderStudio(){},send(){},selectedLayerId:null,nativeCameraDeviceList:[],
   createCameraPeer:()=>({getSenders:()=>[],addTrack(){}})};
  ctx.window ??= {};
  vm.runInNewContext(coreSource,{window:ctx.window});
 const api=vm.runInNewContext(js.slice(js.indexOf("async function refreshNativeCameraDevices"),js.indexOf('document.getElementById("refreshNativeCameras")'))+
   ';({open:addNativeCameraLayer,refresh:refreshNativeCameraDevices,cleanup:typeof releaseOrphanCamera==="function"?releaseOrphanCamera:()=>{},sync:scheduleIntentionalSceneCamera})',ctx);
 function grant(i){
   const track={kind:"video",readyState:"live",getSettings:()=>({deviceId:"usb"}),stop(){this.readyState="ended";}};
   requests[i].resolve({getTracks:()=>[track],getVideoTracks:()=>[track]});return track;
 }
 return {...api,state,requests,grant,el,ctx,setPermission(value){permission=value;},permissionChecks:()=>permissionChecks};
}
test("Studio never silently switches to another camera on exact selection failure",async()=>{
 const s=setup();s.el("nativeCameraDevice").value="usb";
 const p=s.open();s.requests[0].reject({name:"NotFoundError"});
 await new Promise(r=>setImmediate(r));
 assert.equal(s.requests.length,1);await p;assert.equal(s.state.layers.length,0);
});
test("Listing camera devices releases its temporary track without a camera layer",async()=>{
 const s=setup();const p=s.refresh(true);const track=s.grant(0);await p;
 assert.equal(track.readyState,"ended");assert.equal(s.ctx.nativeCameraStream,null);
});
test("Studio avoids duplicate requests and releases capture when its last layer is deleted",async()=>{
 const s=setup();const a=s.open(),b=s.open();assert.equal(s.requests.length,1);
 const track=s.grant(0);await Promise.all([a,b]);assert.equal(s.state.layers.length,1);
 s.state.currentScene="two";s.cleanup();assert.equal(track.readyState,"live");
 s.state.layers=[];s.cleanup();assert.equal(track.readyState,"ended");
});
test("Late camera approval cannot add video to a different scene",async()=>{
 const s=setup(),p=s.open();s.state.currentScene="two";
 const track=s.grant(0);await p;assert.equal(track.readyState,"ended");assert.equal(s.state.layers.length,0);
});

const flush=()=>new Promise(resolve=>setImmediate(resolve));
const face=(id,sceneId,visible=true)=>({id,sceneId,visible,type:"camera",cameraDeviceId:"usb",cameraStreamId:"camera"});
test("A saved camera layer cannot start an unarmed phone on scene switch",async()=>{
 const s=setup();
 s.setPermission("granted");
 s.state.layers=[face("face","two")];
 s.state.currentScene="two";s.sync();
 await flush();
 assert.equal(s.permissionChecks(),0);
 assert.equal(s.requests.length,0);
});
test("Entering a visible camera scene restores only the intentionally activated granted camera, without audio",async()=>{
 const s=setup();
 s.setPermission("granted");
 const initial=s.open(),first=s.grant(0);await initial;
 s.state.layers.push(face("remote-copy","two"));
 s.state.layers.push(face("hidden","three",false));
 first.stop();
 s.state.currentScene="three";s.sync();await flush();
 assert.equal(s.requests.length,1);
 s.state.currentScene="two";s.sync();s.sync();await flush();
 assert.equal(s.permissionChecks(),1);
 assert.equal(s.requests.length,2);
 assert.equal(s.requests[1].opts.video.deviceId.exact,"usb");
 assert.equal(s.requests[1].opts.audio,false);
 const second=s.grant(1);await flush();
 assert.equal(s.ctx.nativeCameraStream.getVideoTracks()[0],second);
 assert.equal(s.state.layers.length,3);
});
test("Switching with denied permissions does not prompt; a stale permitted result is released",async()=>{
 const s=setup();
 const initial=s.open(),first=s.grant(0);await initial;first.stop();
 s.state.layers.push(face("remote-copy","two"));
 s.state.currentScene="two";s.sync();await flush();
 assert.equal(s.permissionChecks(),1);
 assert.equal(s.requests.length,1);
 s.state.currentScene="three";s.sync();
 s.setPermission("granted");
 s.state.currentScene="two";s.sync();await flush();
 s.state.currentScene="three";s.sync();
 const stale=s.grant(1);await flush();
 assert.equal(stale.readyState,"ended");
});
test("Output camera never draws a Play placeholder; it appears only after a real playable frame",async()=>{
 const bind=vm.runInNewContext(js.slice(js.indexOf("  function prepareOutputCamera"),js.indexOf("  const outputImageCache"))+";prepareOutputCamera",{AbortController,queueMicrotask});
 const video=Object.assign(new EventTarget(),{style:{},isConnected:true,paused:true,readyState:0,videoWidth:0,
   async play(){this.paused=false;}});
 bind(video,null);await flush();
 assert.equal(video.style.visibility,"hidden");
 const track=Object.assign(new EventTarget(),{readyState:"live",muted:false});
 const stream={getVideoTracks:()=>[track]};
 const stop=bind(video,stream);await flush();
 assert.equal(video.controls,false);
 assert.equal(video.muted,true);
 assert.equal(video.style.visibility,"hidden");
 video.readyState=2;video.videoWidth=640;
 video.dispatchEvent(new Event("playing"));
 assert.equal(video.style.visibility,"visible");
 track.muted=true;track.dispatchEvent(new Event("mute"));
 assert.equal(video.style.visibility,"hidden");
 track.muted=false;track.dispatchEvent(new Event("unmute"));await flush();
 assert.equal(video.style.visibility,"visible");
 stop();
 assert.equal(video.srcObject,null);
 const next=Object.assign(new EventTarget(),{style:{},isConnected:true});
 bind(next,stream,true);await flush();
 assert.equal(next.style.visibility,"hidden");
 assert.equal(next.srcObject,undefined);
});

test("Studio requests full HD as an ideal without rejecting a camera that delivers less",async()=>{
 const s=setup();s.el("nativeCameraDevice").value="usb";
 const p=s.open();
 const video=s.requests[0].opts.video;
 assert.equal(video.width.ideal,1920);assert.equal(video.height.ideal,1080);
 assert.equal(video.width.exact,undefined);assert.equal(video.height.min,undefined);
 const track=s.grant(0);track.getSettings=()=>({deviceId:"usb",width:640,height:480,frameRate:24});
 assert.equal(await p,true);
 assert.match(s.el("nativeCameraStatus").textContent,/640 × 480 · 24 fps/);
});

test("Native camera handoff arms a saved known lens even when starting on a different scene",()=>{
 const api=js.slice(js.indexOf("  const visibleSceneCamera="),js.indexOf('  // An explicit Overlays selection'));
 const ctx={mode:"studio",window:{BobLostStudioCore:{},BobLostSceneOutput:{compatibleNativeFacecamPlacement:()=>({x:50,y:50,width:20,height:20})}},
  state:{currentScene:"intro",layers:[{type:"camera",sceneId:"game",facingMode:"user",cameraDeviceId:"front-id",visible:true}]},
  nativeCameraStream:null,nativeCameraDeviceList:[],globalLocalActive:false,intentionalCamera:null,isAndroidCameraDevice:()=>true,cameraRoomAuthorized:true,optedIn:()=>false,sceneCameraPreference:()=>({device:"front-id"})};
 vm.runInNewContext(api,ctx);
 assert.equal(ctx.window.BobStudioLocalSceneCamera.intent().facing,"front");
 assert.equal(ctx.window.BobStudioLocalSceneCamera.intent().placement,null);
 ctx.state.layers[0].facingMode=undefined;
 assert.equal(ctx.window.BobStudioLocalSceneCamera.intent(),null);
});

test("Native session requires a local camera role even if the remote scene has a camera",()=>{
 const api=js.slice(js.indexOf("  const visibleSceneCamera="),js.indexOf('  // An explicit Overlays selection'));
 const ctx={mode:"studio",window:{BobLostStudioCore:{},BobLostSceneOutput:{}},state:{currentScene:"other",layers:[{type:"camera",sceneId:"game",facingMode:"user"}],settings:{globalCamera:{enabled:true,nativeCaptureEnabled:false}}},
  nativeCameraStream:null,nativeCameraDeviceList:[],intentionalCamera:null,isAndroidCameraDevice:()=>true,cameraRoomAuthorized:true,optedIn:()=>false,sceneCameraPreference:()=>null};
 vm.runInNewContext(api,ctx);
 assert.equal(ctx.window.BobStudioLocalSceneCamera.intent(),null);
 ctx.optedIn=()=>true;ctx.state.layers=[];
 const intent=ctx.window.BobStudioLocalSceneCamera.intent();
 assert.equal(intent.facing,"front");assert.equal(intent.placement,null);assert.equal(intent.captureEnabled,false);
 ctx.sceneCameraPreference=()=>({device:"back-id",facing:"back"});
 assert.equal(ctx.window.BobStudioLocalSceneCamera.intent().facing,"back");
 ctx.sceneCameraPreference=()=>({device:"unknown-usb"});
 assert.equal(ctx.window.BobStudioLocalSceneCamera.intent(),null);
});
