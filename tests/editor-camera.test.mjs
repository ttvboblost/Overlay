import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import {readFileSync} from "node:fs";
const html=readFileSync(new URL("../public/scene-editor.html",import.meta.url),"utf8");
const coreSource=readFileSync(new URL("../public/studio-core.js",import.meta.url),"utf8");
function setup(){
  const pending=[],events={},messages=[];
  const env={
    navigator:{mediaDevices:{getUserMedia(options){return new Promise((resolve,reject)=>pending.push({resolve,reject,options}));}}},
    window:{isSecureContext:true,addEventListener:(k,fn)=>events[k]=fn},
    document:{hidden:false,addEventListener:(k,fn)=>events[k]=fn},
    toast:text=>messages.push(text),render(){},nativeStream:null,
    $:()=>({querySelector:()=>null})
  };
  env.window ??= {};
  vm.runInNewContext(coreSource,{window:env.window});
  const source=html.slice(html.indexOf("async function acquireCamera"),html.indexOf("function moveStart"));
  const api=vm.runInNewContext(source+";({acquireCamera,release:typeof releaseUnusedCameras==='function'?releaseUnusedCameras:()=>{}})",env);
  function resolve(index){
    const track={readyState:"live",stop(){this.readyState="ended";}};
    const stream={getTracks:()=>[track],getVideoTracks:()=>[track]};
    pending[index].resolve(stream);
    return {track,stream};
  }
  return {...api,env,pending,events,messages,resolve};
}
const video=()=>({isConnected:true,play:async()=>{}});
test("Editor shares a pending capture and releases the last hidden camera",async()=>{
  const s=setup(),a=video(),b=video();
  const requests=[s.acquireCamera({},a),s.acquireCamera({},b)];
  assert.equal(s.pending.length,1);
  const {stream,track}=s.resolve(0);
  await Promise.all(requests);
  assert.equal(a.srcObject,stream);assert.equal(b.srcObject,stream);
  s.release(new Set([""]));assert.equal(track.readyState,"live");
  s.release(new Set());assert.equal(track.readyState,"ended");
});
test("Removing the layer while permission is pending closes the stale stream",async()=>{
  const s=setup(),v=video(),old=s.acquireCamera({},v);
  s.release(new Set());
  const current=s.acquireCamera({},v);
  const first=s.resolve(0);
  await old;
  assert.equal(first.track.readyState,"ended");
  const last=s.resolve(1);
  await current;assert.equal(v.srcObject,last.stream);
  s.events.pagehide();assert.equal(last.track.readyState,"ended");
});
test("Editor honors the camera selection, retries a denial and releases on background",async()=>{
  const s=setup(),v=video(),l={cameraDeviceId:"usb"};
  const denied=s.acquireCamera(l,v);
  s.pending[0].reject({name:"NotAllowedError"});
  await denied;
  assert.equal(s.messages.length,1);
  const retry=s.acquireCamera(l,v);
  assert.equal(s.pending[1].options.video.deviceId.exact,"usb");
  assert.equal(s.pending[1].options.audio,false);
  assert.equal(s.pending[1].options.video.height.ideal,1080);
  assert.equal(s.pending[1].options.video.height.min,undefined);
  const {track}=s.resolve(1);
  await retry;
  s.env.document.hidden=true;
  s.events.visibilitychange();
  assert.equal(track.readyState,"ended");
  await s.acquireCamera(l,video());
  assert.equal(s.pending.length,2);
});
