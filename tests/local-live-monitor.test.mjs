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
