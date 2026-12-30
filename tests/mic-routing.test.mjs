import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const app=readFileSync(new URL("../public/studio-app.js",import.meta.url),"utf8");
const audio=app.slice(app.indexOf("let micStream="),app.indexOf("async function ensureAudioReceiverRunning"));
function mixer(){
  const calls=[], packets=[], elements={};
  const getElementById=id=>elements[id]??={
    value:"",style:{},options:[],setAttribute(key,value){this[key]=value;},replaceChildren(){this.value="";this.options=[];},appendChild(option){this.options.push(option);},showModal(){this.open=true;}
  };
  const track={enabled:true,getSettings:()=>({deviceId:"v8"}),stop(){this.stopped=true;},addEventListener(){}};
  const stream={active:true,getTracks:()=>[track],getAudioTracks:()=>[track]};
  const devices={
    ids:["v8","phone"],
    async enumerateDevices(){
      const labels={"v8":"Mesa V8","focusrite":"Scarlett 2i2 USB","phone":"Microfone","speaker":"Speakerphone","ear":"Headset earpiece","unlabelled":""};
      return this.ids.map(deviceId=>({deviceId,kind:deviceId==="ear"?"audiooutput":"audioinput",label:labels[deviceId]}));
    },
    async getUserMedia(options){calls.push(options);return stream;}
  };
  const node=()=>({connect(){},disconnect(){}});
  let processor,gain;
  class Context {
    sampleRate=48000;
    createGain(){return gain={...node(),gain:{}};}
    createMediaStreamSource(){return node();}
    createAnalyser(){return {...node(),frequencyBinCount:8,getByteTimeDomainData(a){a.fill(128);}};}
    createScriptProcessor(){return processor=node();}
    resume(){}
    async close(){}
  }
  const prefs=new Map();
  const env={key:"room",localStorage:{getItem:k=>prefs.get(k)},document:{getElementById,createElement:()=>({dataset:{}})},
    navigator:{mediaDevices:devices},window:{AudioContext:Context},WebSocket:{OPEN:1},
    ws:{readyState:1,send:b=>packets.push(new Int16Array(b))},
    requestAnimationFrame:()=>1,cancelAnimationFrame(){},setInterval:()=>1,clearInterval(){}};
  getElementById("micDevice").value="v8";
  getElementById("micExternal").checked=true;
  const api=vm.runInNewContext(audio+`
    restoreMicGain();
    ({start:startStudioMicrophone,mute:toggleStudioMute,stop:stopStudioMicrophone,refresh:refreshMicrophoneDevices,
      gain:()=>{restoreMicGain();return micInputGain;}})`,env);
  return {...api,devices,calls,track,packets,prefs,el:getElementById,silent:()=>gain.gain.value,
    frame:()=>processor.onaudioprocess({inputBuffer:{getChannelData:()=>new Float32Array([.5,0,-.5,0])}})};
}
test("devicechange and live refresh never open another capture",async()=>{
  const m=mixer();
  await m.refresh({type:"devicechange"});
  assert.equal(m.calls.length,0);
  await m.start();
  await m.refresh(true);
  assert.equal(m.calls.length,1);
  assert.equal(m.calls[0].audio.deviceId.exact,"v8");
  assert.equal(m.calls[0].audio.autoGainControl,false);
});
test("unplug stops capture and never selects phone on subsequent refresh",async()=>{
  const m=mixer();
  await m.start();
  m.devices.ids=["phone"];
  await m.refresh();
  await m.refresh();
  await m.start();
  assert.ok(m.track.stopped);
  assert.equal(m.calls.length,1);
  assert.equal(m.el("micDevice").value,"");
  assert.ok(m.el("micSettings").open);
});
test("external mode rejects default and mismatched capture",async()=>{
  const m=mixer();
  m.el("micDevice").value="default";
  await m.start();
  assert.equal(m.calls.length,0);
  m.el("micDevice").value="v8";
  m.track.getSettings=()=>({deviceId:"phone"});
  await m.start();
  assert.ok(m.track.stopped);
  assert.match(m.el("micStatus").textContent,/Falha/);
});
test("mute blocks queued PCM, local monitor stays silent and PCM is 24 kHz",async()=>{
  const m=mixer();
  await m.start();
  assert.equal(m.silent(),0);
  m.frame();
  assert.deepEqual([...m.packets[0]],[16384,-16384]);
  m.mute();
  m.frame();
  assert.equal(m.packets.length,1);
  m.mute();
  m.frame();
  assert.equal(m.packets.length,2);
});
test("capture resolved after cancellation is discarded",async()=>{
  const m=mixer();
  const pending=m.start();
  m.stop();
  await pending;
  assert.ok(m.track.stopped);
  assert.equal(m.el("micStart").disabled,false);
});
test("external gain defaults to unity and is scoped by room and mode",()=>{
  const m=mixer();
  m.prefs.set("studio.mic.other.externalGain","3");
  assert.equal(m.gain(),1);
  m.prefs.set("studio.mic.room.externalGain","1.25");
  assert.equal(m.gain(),1.25);
  m.el("micExternal").checked=false;
  assert.equal(m.gain(),1);
  m.prefs.set("studio.mic.room.gain","4");
  assert.equal(m.gain(),4);
  m.el("micExternal").checked=true;
  assert.equal(m.gain(),1.25);
});

function dynamics(compressor,limiter){
  return vm.runInNewContext(audio+`
    micInputGain=1;compressVoice=${compressor};limitPeaks=${limiter};
    ({sample:processMicSample,block:pcm16FromFloat,reset:resetDynamics})
  `,{});
}
test("limiter catches either polarity on the first sample, even across blocks",()=>{
  const dsp=dynamics(false,true);
  const ceiling=10**(-1/20);
  const pcm=dsp.block([4,-8,0,1,-1],24000);
  assert.equal(pcm[0],Math.round(ceiling*32767));
  assert.equal(pcm[1],-Math.round(ceiling*32768));
  assert.equal(pcm[2],0);
  assert.ok(Math.abs(dsp.block([.4],24000)[0])<5000);
  for(let i=0;i<24000;i++)dsp.sample(0);
  assert.ok(Math.abs(dsp.sample(.4)-.4)<.00001);
});
test("3:1 compressor reaches expected steady state and preserves quiet voice",()=>{
  const dsp=dynamics(true,false);
  assert.equal(dsp.sample(.04),.04);
  let result;
  for(let i=0;i<12000;i++)result=dsp.sample(1);
  assert.ok(Math.abs(20*Math.log10(result)+12)<.001);
  dsp.reset();
  assert.equal(dsp.sample(-.05),-.05);
});
test("dynamics preserve duration and bypass, no invalid or overflowing PCM",()=>{
  const off=dynamics(false,false),on=dynamics(true,true);
  assert.deepEqual([...off.block([0,.5,-.5,4,-4],24000)],[0,16384,-16384,32767,-32768]);
  assert.equal(on.sample(NaN),0);
  const input=Float32Array.from({length:48000},(_,i)=>4*Math.sin(2*Math.PI*i*440/48000));
  const output=on.block(input,48000);
  assert.equal(output.length,24000);
  assert.ok(output.every(n=>Math.abs(n)<=29205));
  assert.ok(output.some(n=>Math.abs(n)>1000));
});

test("reconnecting a muted desk keeps the new track silent until explicit unmute",async()=>{
  const m=mixer();
  await m.start();
  m.mute();
  m.devices.ids=["phone"];
  await m.refresh();
  m.devices.ids=["phone","v8"];
  await m.refresh();
  assert.equal(m.el("micDevice").value,"");
  m.el("micDevice").value="v8";
  const next={...m.track,enabled:true,stopped:false};
  m.devices.getUserMedia=async()=>({active:true,getTracks:()=>[next],getAudioTracks:()=>[next]});
  await m.start();
  assert.equal(next.enabled,false);
  assert.equal(m.el("micMute").textContent,"DESMUTAR");
  m.frame();
  assert.equal(m.packets.length,0);
  m.mute();m.frame();
  assert.equal(m.packets.length,1);
});
test("capture reports pending audio and respects independent echo and noise options",async()=>{
  const m=mixer();
  m.el("micEchoCancellation").checked=false;
  m.el("micNoiseSuppression").checked=true;
  await m.start();
  assert.equal(m.calls[0].audio.echoCancellation,false);
  assert.equal(m.calls[0].audio.noiseSuppression,true);
  assert.match(m.el("micStatus").textContent,/aguardando o primeiro pacote/);
  m.frame();m.mute();
  assert.match(m.el("micStatus").textContent,/MUTADO/);
  assert.equal(m.packets.length,1);
});

test("browser relay excludes output-like and unnamed entries instead of inventing labels",async()=>{
  const m=mixer();
  m.devices.ids=["phone","v8","speaker","ear","unlabelled"];
  await m.refresh();
  assert.deepEqual(m.el("micDevice").options.map(o=>o.value),["","phone","v8"]);
});


test("external browser mixer opens another brand via its actual device ID",async()=>{
  const m=mixer();
  m.devices.ids=["v8","focusrite","phone"];
  m.el("micDevice").value="focusrite";
  m.track.getSettings=()=>({deviceId:"focusrite"});
  await m.start();
  assert.equal(m.calls[0].audio.deviceId.exact,"focusrite");
  assert.equal(m.track.stopped,undefined);
  assert.match(m.el("micStatus").textContent,/Scarlett 2i2 USB/);
});
