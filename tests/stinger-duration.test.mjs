import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import vm from "node:vm";
const source=readFileSync(new URL("../public/studio-app.js",import.meta.url),"utf8");
const config=source.slice(source.indexOf("function stingerConfig()"),source.indexOf("function applySharedSettings()"));
for(const [value,expected] of [["5",5000],["2.7",2700],["11.7",11700],["",4200]]){
 test("Stinger total duration "+expected,()=>{
  const cfg=vm.runInNewContext(config+";stingerConfig()",{state:{settings:{stinger:{holdMs:2500}}},document:{getElementById:id=>id==="stingerHold"?{value}:null},stingerImageUrl:"",stingerAudioUrl:""});
  assert.equal(cfg.duration,expected);
  assert.equal(cfg.holdMs,expected-1700);
  assert.equal(cfg.cut,50);
 });
}
test("server schedules the requested cut",async()=>{
 const server=readFileSync(new URL("../server.js",import.meta.url),"utf8");
 const part=server.slice(server.indexOf("const cutMs=Math.round(total"),server.indexOf("rooms.set(key,nextState);",server.indexOf("const cutMs=Math.round(total")));
 for(const cut of [10,50,90]){
  let wait;
  await vm.runInNewContext("(async()=>{"+part+"})()",{performance,total:5000,transition:{config:{cut}},setTimeout:(cb,ms)=>{wait=ms;cb()}});
  assert.equal(wait,50*cut);
 }
});

test("Repeated stingers restart, deduplicate HTTP/WS and clean up on their own timer",()=>{
 const part=source.slice(source.indexOf("  let outputTransitionCleanup="),source.indexOf("  const transitionAudioBuffers="));
 let starts=0,timeout,delay=0;
 const shape={style:{}},overlay={className:"",style:{removeProperty(){}},querySelector:()=>shape},window={};
 const ctx={window,outputParams:new URLSearchParams(),document:{getElementById:()=>overlay},
   animateStingerOverlay(){starts++;overlay.className="run";},
   setTimeout(cb,ms){timeout=cb;delay=ms;return 1;},clearTimeout(){}};
 const receive=vm.runInNewContext(part+";receiveOutputTransition",ctx);
 const cfg={duration:5000,volume:0};
 receive({id:"one",config:cfg});
 receive({id:"one",config:cfg,elapsedMs:1200});
 assert.equal(starts,1);assert.equal(window.BobNativeStingerActive,true);
 timeout();assert.equal(window.BobNativeStingerActive,false);
 receive({id:"two",config:cfg,elapsedMs:1500});
 assert.equal(starts,2);assert.equal(shape.style.animationDelay,"-1500ms");assert.equal(delay,3580);
 timeout();assert.equal(overlay.className,"");
});
