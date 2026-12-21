import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import {readFileSync} from "node:fs";
const js=readFileSync(new URL("../public/studio-app.js",import.meta.url),"utf8");
function setup(){
 const state={layers:[],currentScene:"one"},requests=[],elements={};
 const el=id=>elements[id]??={value:"",replaceChildren(){},add(){}};
 const ctx={nativeLiveEnabled:false,document:{getElementById:el},Option:class{},state,nativeCameraStream:null,cameraPeer:null,crypto,
   navigator:{mediaDevices:{enumerateDevices:async()=>[],getUserMedia:opts=>new Promise((resolve,reject)=>requests.push({opts,resolve,reject}))}},
   renderStudio(){},send(){},selectedLayerId:null,nativeCameraDeviceList:[],
   createCameraPeer:()=>({getSenders:()=>[],addTrack(){}})};
 const api=vm.runInNewContext(js.slice(js.indexOf("async function refreshNativeCameraDevices"),js.indexOf('document.getElementById("refreshNativeCameras")'))+
   ';({open:addNativeCameraLayer,refresh:refreshNativeCameraDevices,cleanup:typeof releaseOrphanCamera==="function"?releaseOrphanCamera:()=>{}})',ctx);
 function grant(i){
   const track={kind:"video",readyState:"live",getSettings:()=>({deviceId:"usb"}),stop(){this.readyState="ended";}};
   requests[i].resolve({getTracks:()=>[track],getVideoTracks:()=>[track]});return track;
 }
 return {...api,state,requests,grant,el,ctx};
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
