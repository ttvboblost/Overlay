import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {runInNewContext} from "node:vm";

const source=readFileSync(new URL("../public/studio-live-monitor.js",import.meta.url),"utf8");
const flush=()=>new Promise(resolve=>setImmediate(resolve));
function setup(result,supported=true){
  const window={};
  runInNewContext(source,{window});
  const button={setAttribute(){}},status={},image={removeAttribute(){delete this.src;}};
  let visible=true,calls=0,next;
  const monitor=window.BobLiveMonitor.attach({button,status,image,isVisible:()=>visible,
    plugin:{async getCapabilities(){return {localLivePreview:supported};},
      async sampleLivePreview(){calls++;return result();}},
    schedule(fn){next=fn;return 1;},cancel(){next=null;}});
  return {button,status,image,monitor,calls:()=>calls,hide:()=>{visible=false;return monitor.sync();},
    tick:()=>next?.()};
}

test("live encoder return is opt-in, silent, local, and clears when hidden",async()=>{
  const m=setup(()=>({status:"ready",jpeg:"/9j/AA=="}));
  await m.monitor.sync();
  assert.equal(m.calls(),0);
  m.button.onclick();
  await flush();
  assert.equal(m.image.src,"data:image/jpeg;base64,/9j/AA==");
  assert.equal(m.image.hidden,false);
  m.tick();await flush();
  assert.equal(m.calls(),2);
  await m.hide();
  assert.equal(m.image.hidden,true);
  assert.equal(m.image.src,undefined);
  m.tick();assert.equal(m.calls(),2);
});
test("late native callback cannot display a frame after leaving Live",async()=>{
  let resolve;
  const m=setup(()=>new Promise(done=>{resolve=done;}));
  await m.monitor.sync();m.button.onclick();await m.hide();
  resolve({status:"ready",jpeg:"/9j/AA=="});await flush();
  assert.equal(m.image.src,undefined);
});
test("old APK, idle, pressure and unsafe data do not show a preview",async()=>{
  const old=setup(()=>{throw Error("Unexpected capture");},false);
  await old.monitor.sync();old.button.onclick();
  assert.equal(old.calls(),0);
  for(const status of ["idle","pressure","ready"]){
    const m=setup(()=>({status,jpeg:"https://example.com/"}));
    await m.monitor.sync();m.button.onclick();await flush();
    assert.equal(m.image.src,undefined);
    assert.ok(m.status.textContent);
  }
});
function homeFixture({local,frame,remote=false,remoteResult}={}){
 const window={};runInNewContext(source,{window,AbortController});
 const button={setAttribute(){}},status={},image={removeAttribute(){delete this.src;}};
 const classes=new Set(),stage={classList:{add:x=>classes.add(x),remove:x=>classes.delete(x)}};
 let visible=true,timer,polls=0,samples=0,saved;
 const plugin=local===undefined?undefined:{async getCapabilities(){return {localLivePreview:true}},async getStatus(){return {state:local()}},async sampleLivePreview(){samples++;return frame();}};
 const monitor=window.BobLiveMonitor.attachHome({stage,image,status,remoteButton:button,isVisible:()=>visible,plugin,
  fetchRemote:async(type,signal)=>{polls++;return remoteResult(type,signal)},remotePreference:remote,saveRemotePreference:v=>{saved=v},
  schedule(fn){timer=fn;return 1;},cancel(){timer=null;}});
 return {monitor,button,status,image,classes,polls:()=>polls,samples:()=>samples,saved:()=>saved,tick:()=>timer?.(),hide:()=>{visible=false;monitor.sync();}};
}
test("Home automatically displays existing local encoder, never opens a new capture or remote polling",async()=>{
 let state="live";
 const h=homeFixture({local:()=>state,frame:()=>({status:"ready",jpeg:"/9j/AA=="}),remoteResult:()=>{throw Error("must not poll remote");}});
 h.monitor.sync();await flush();
 assert.equal(h.samples(),1);assert.equal(h.polls(),0);assert.equal(h.image.hidden,false);assert.ok(h.classes.has("hidden"));
 state="idle";h.tick();await flush();assert.equal(h.samples(),1);assert.equal(h.image.hidden,true);assert.ok(!h.classes.has("hidden"));
 h.hide();h.tick();assert.equal(h.polls(),0);
});
test("remote return requires explicit device preference, switches from live to recording, and hides when leaving Home",async()=>{
 let live=true;
 const h=homeFixture({remoteResult:kind=>kind==="live"?{live,state:live?"live":"stopped",previewAvailable:true,frame:"/9j/AA=="}:{state:"recording",frame:"/9j/BA=="}});
 h.monitor.sync();await flush();assert.equal(h.polls(),0);
 h.button.onclick();await flush();assert.equal(h.saved(),true);assert.equal(h.polls(),1);assert.equal(h.image.src,"data:image/jpeg;base64,/9j/AA==");
 live=false;h.tick();await flush();assert.equal(h.image.src,"data:image/jpeg;base64,/9j/BA==");
 h.hide();assert.equal(h.image.src,undefined);assert.equal(h.image.hidden,true);
 const count=h.polls();h.tick();await flush();assert.equal(h.polls(),count);
});
test("a remote response that arrives after leaving Home cannot reveal a frame",async()=>{
 let resolve;
 const h=homeFixture({remote:true,remoteResult:()=>new Promise(done=>{resolve=done;})});
 h.monitor.sync();await flush();h.hide();resolve({live:true,state:"live",previewAvailable:true,frame:"/9j/AA=="});await flush();
 assert.equal(h.image.src,undefined);assert.equal(h.image.hidden,true);
});
