import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import vm from "node:vm";
const source=readFileSync(new URL("../public/studio-mod-center.js",import.meta.url),"utf8");
const start=source.indexOf("    function mountDeckPlayer("),end=source.indexOf("\n    function ",start+22);
assert.ok(start>=0&&end>start);
const code=source.slice(start,end);
function fixture(full,deck=true){
 const calls=[],handlers=new Map(),embedHandlers=new Map();
 const node=()=>({style:{},remove(){},setAttribute(){},appendChild(){}});
 class Player {
  static READY="player.ready";static PLAY="player.play";static PLAYING="player.playing";static PAUSE="player.pause";static ENDED="player.ended";static PLAYBACK_BLOCKED="player.blocked";
  addEventListener(name,fn){
   assert.ok([Player.READY,Player.PLAY,Player.PLAYING,Player.PAUSE,Player.ENDED,Player.PLAYBACK_BLOCKED].includes(name),name);
   assert.ok(!handlers.has(name),"duplicate listener: "+name);handlers.set(name,fn);calls.push(["player.event",name]);
  }
  setMuted(mute){calls.push(["mute",mute]);}
  pause(){calls.push(["pause"]);}
  play(){calls.push(["play"]);}
  destroy(){calls.push(["destroy"]); }
 }
 class Embed {
  static VIDEO_READY="embed.ready";static VIDEO_PLAY="embed.play";
  constructor(){this.p=new Player();}
  getPlayer(){return this.p;}
  addEventListener(name,fn){
   assert.ok([Embed.VIDEO_READY,Embed.VIDEO_PLAY].includes(name),"unsupported Embed event "+name);
   embedHandlers.set(name,fn);calls.push(["embed.event",name]);
  }
  destroy(){calls.push(["destroy"]);}
 }
 const item={stage:{replaceChildren(){}},card:{parentNode:{querySelector:()=>({appendChild(){}})}},label:{after(){}}};
 const mount=vm.runInNewContext(code+"\nmountDeckPlayer",{
  document:{createElement:node},window:{Twitch:{Embed,Player}},location:{hostname:"fixture.invalid"},playerSerial:0,state:{deckVisible:true},
  modPreviewVisible:()=>true,fitDeckTwitch:()=>()=>{},fitPlayerViewport:()=>()=>{},
  previewLock:()=>Object.assign(()=>{},{sync(){}}),setTimeout:()=>1,clearTimeout(){},
 });
 const release=mount(full?Embed:Player,{platform:"twitch",login:"fixture"},{login:"fixture"},item,{style:{}},deck);
 assert.equal(typeof release,"function","must not abandon the official embed");
 return{calls,item,handlers,embedHandlers,release,Player,Embed};
}
for(const deck of [true,false])test("Official full Twitch Embed subscribes to its own events, then Player events after VIDEO_READY (deck="+deck+")",()=>{
 const f=fixture(true,deck);
 assert.deepEqual([...f.embedHandlers.keys()],[f.Embed.VIDEO_READY,f.Embed.VIDEO_PLAY]);
 assert.equal(f.handlers.size,0);
 f.embedHandlers.get(f.Embed.VIDEO_READY)();
 f.embedHandlers.get(f.Embed.VIDEO_READY)();
 assert.deepEqual([...f.handlers.keys()],[f.Player.PLAY,f.Player.PLAYING,f.Player.PAUSE,f.Player.ENDED,f.Player.PLAYBACK_BLOCKED]);
 assert.equal(f.item.suspend(),true);
 f.item.resume();
 assert.equal(f.calls.filter(c=>c[0]==="play").length,0,"a new/consent-gated player must not autoplay on reentry");
 f.handlers.get(f.Player.PLAYING)();
 assert.equal(f.item.suspend(),true);
 f.item.resume();
 assert.equal(f.calls.filter(c=>c[0]==="play").length,1,"resume previously playing video");
 f.handlers.get(f.Player.PAUSE)();
 f.item.suspend();f.item.resume();
 assert.equal(f.calls.filter(c=>c[0]==="play").length,1,"do not resume manually paused preview");
 f.release();
});
test("Direct Player fallback also registers events on Player and only initializes once",()=>{
 const f=fixture(false);
 assert.equal(f.embedHandlers.size,0);
 f.handlers.get(f.Player.READY)();
 assert.equal(f.handlers.size,6);
 f.handlers.get(f.Player.PLAYING)();
 f.item.suspend();f.item.resume();
 assert.equal(f.calls.filter(c=>c[0]==="play").length,1);
 f.release();
});
