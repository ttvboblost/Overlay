import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import {readFileSync} from "node:fs";
import {webcrypto} from "node:crypto";
const source=readFileSync(new URL("../public/studio-live-facecam.js",import.meta.url),"utf8");
const offer={type:"offer",sdp:"v=0\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\n"};
const answer={...offer,type:"answer"};
class Widget extends EventTarget {
  constructor(){super();this.children=[];this.isConnected=true;}
  setAttribute(){}
  append(...nodes){this.children.push(...nodes);}
  remove(){this.isConnected=false;}
  tap(){this.dispatchEvent(new Event("click"));}
}
class Track extends EventTarget {
  constructor(kind="video"){super();this.kind=kind;this.stopped=false;}
  stop(){this.stopped=true;}
}
class Peer extends EventTarget {
  iceGatheringState="complete";
  closed=false;
  async createOffer(){return offer;}
  async createAnswer(){return answer;}
  async setLocalDescription(value){this.localDescription=value;}
  async setRemoteDescription(value){this.remoteDescription=value;}
  addTransceiver(track,options){
    this.media={track,options};
    return {sender:{getParameters:()=>({encodings:[{}]}),setParameters:async opts=>{this.params=opts;}}};
  }
  close(){this.closed=true;}
}
function fixture(getUserMedia){
  let timed=0;
  const document=new EventTarget(), root=new EventTarget();
  document.visibilityState="visible";
  document.createElement=()=>new Widget();
  const context=vm.createContext({globalThis:root,document,navigator:{mediaDevices:{getUserMedia}},
    crypto:webcrypto,AbortController,URLSearchParams,
    setTimeout:()=>++timed,clearTimeout(){},MediaStream:class {constructor(tracks){this.tracks=tracks;} getTracks(){return this.tracks;}}});
  vm.runInContext(source,context);
  return {app:root.BobLiveFacecam,document,root};
}
function settle(){return new Promise(resolve=>setImmediate(resolve));}
test("A01 only requests video on local tap and releases it when the selected source changes",async()=>{
  let permission=0, epoch=1, reply=null;
  const track=new Track(), peer=new Peer(), host=new Widget(), messages=[];
  const f=fixture(async opts=>{permission++;assert.equal(opts.audio,false);assert.equal(opts.video.height.ideal,720);assert.equal(opts.video.height.min,undefined);return {getTracks:()=>[track],getVideoTracks:()=>[track]};});
  const ctl=f.app.mount({host,createPeer:()=>peer,api:async(path,options)=>{
    if(options.method==="POST"){ messages.push(JSON.parse(options.body)); return {}; }
    return {enabled:true,id:"fixture_recording",epoch,answer:reply};
  }});
  await settle(); assert.equal(permission,0);
  const [status,start]=host.children[0].children;
  start.tap(); await settle();
  assert.equal(permission,1);
  assert.equal(peer.media.options.direction,"sendonly");
  assert.equal(peer.params.encodings[0].maxBitrate,1_500_000);
  assert.equal(peer.params.degradationPreference,"balanced");
  assert.equal(messages[0].kind,"offer");
  assert.equal(messages[0].payload.sdp,offer.sdp);
  assert.equal(messages[0].epoch,1);
  reply=answer; ctl.refresh(); await settle();
  assert.equal(peer.remoteDescription.sdp,answer.sdp);
  epoch++; ctl.refresh(); await settle();
  assert(track.stopped && peer.closed);
  assert.equal(messages[1].kind,"stop");
  assert.equal(messages[1].publisherId,messages[0].publisherId);
  assert.match(status.textContent,/não está mais usando/);
  ctl.destroy();
});
test("leaving the panel while waiting for permission never publishes the late camera",async()=>{
  let allow, posted=0;
  const track=new Track(), host=new Widget();
  const f=fixture(()=>new Promise(resolve=>{allow=resolve;}));
  const ctl=f.app.mount({host,createPeer:()=>new Peer(),api:async(_,options)=>{
    if(options.method==="POST")posted++;
    return {enabled:true,id:"fixture_recording",epoch:1};
  }});
  await settle();
  host.children[0].children[1].tap();
  f.document.visibilityState="hidden";
  f.document.dispatchEvent(new Event("visibilitychange"));
  allow({getTracks:()=>[track],getVideoTracks:()=>[track]});
  await settle();
  assert(track.stopped);
  assert.equal(posted,0);
  ctl.destroy();
});
test("G42 receiving adapter returns a single video answer, ignores audio, and tears down",async()=>{
  const peer=new Peer(), f=fixture(()=>{throw new Error("unexpected capture")}), streams=[];
  const receiver=f.app.createReceiver({createPeer:()=>peer,onStream:s=>streams.push(s)});
  assert.equal((await receiver.applyOffer(offer)).sdp,answer.sdp);
  const audio=new Track("audio"), track=new Track();
  peer.ontrack({track:audio,streams:[]}); assert(audio.stopped);
  peer.ontrack({track,streams:[{getTracks:()=>[track,audio]}]});
  assert.deepEqual([...streams[0].getTracks()],[track]);
  receiver.dispose();
  assert.equal(streams.at(-1),null);
  assert(track.stopped && peer.closed);
  const bad=f.app.createReceiver({createPeer:()=>new Peer()});
  await assert.rejects(bad.applyOffer({...offer,sdp:offer.sdp+"m=audio 9 UDP/TLS/RTP/SAVPF 111\r\n"}),/invalid_video_signal/);
});
