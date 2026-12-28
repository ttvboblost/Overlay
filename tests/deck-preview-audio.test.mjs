import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import {readFileSync} from "node:fs";
const ui=readFileSync(new URL("../public/studio-mod-center.js",import.meta.url),"utf8");
const source=ui.slice(ui.indexOf("function previewLock("),ui.indexOf("function mountDeckPlayer("));
for(const twitch of [true,false]){
 test((twitch?"Twitch":"YouTube")+" lock is scoped to the preview, survives player unmute and disposes",()=>{
  let tick,cleared=false,muted=false;
  const attach=vm.runInNewContext(source+";previewLock",{
   setInterval(fn){tick=fn;return 42;},clearInterval(id){cleared=id===42;}
  });
  const player=twitch?{getMuted:()=>muted,setMuted:v=>muted=v}:{isMuted:()=>muted,mute:()=>muted=true,unMute:()=>muted=false};
  const button={setAttribute(k,v){this[k]=v;}};
  const release=attach(player,twitch,button);
  assert.equal(muted,true);
  muted=false;release.sync();assert.equal(muted,true);
  muted=false;tick();assert.equal(muted,true);
  button.onclick();tick();assert.equal(muted,false);
  assert.equal(button["aria-pressed"],"false");
  button.onclick();assert.equal(muted,true);
  release();assert.equal(cleared,true);assert.equal(button.onclick,null);
  muted=false;tick();assert.equal(muted,false);
 });
}

const mountCode=ui.slice(ui.indexOf("function watchSource("),ui.indexOf("async function updatePreview("));
test("Twitch timeout keeps consent iframe mounted, handles late readiness and releases listeners",()=>{
  let timeout,ready,muted=false,disposed=0,removed=0;
  class Player {
    static READY="ready";static PLAY="play";static PLAYING="playing";
    addEventListener(name,fn){if(name==="ready")ready=fn;}
    setMuted(v){muted=v;}
    getMuted(){return muted;}
  }
  const button={setAttribute(){},remove(){removed++;}};
  const slot={style:{}};
  const ctx={playerSerial:0,location:{hostname:"test.invalid"},window:{Twitch:{Player}},state:{deckVisible:true},
    document:{createElement:n=>n==="button"?button:slot},
    setTimeout(fn){timeout=fn;return 1;},clearTimeout(){},
    setInterval(){return 5;},clearInterval(){disposed++;},fitDeckTwitch:()=>()=>{}};
  const mount=vm.runInNewContext(mountCode+";fitDeckTwitch=()=>()=>{};mountDeckPlayer",ctx);
  let changes=0;
  const item={card:{},label:{after(){}},stage:{replaceChildren(){changes++;},querySelector:()=>({})}};
  const release=mount(Player,{platform:"twitch"},{login:"test"},item,{style:{}});
  timeout();
  assert.equal(item.nativeAudio,true);
  assert.equal(changes,1);
  ready();
  assert.equal(muted,true);
  assert.equal(item.nativeAudio,false);
  assert.equal(button.disabled,false);
  release();ready();
  assert.equal(disposed,1);
  assert.equal(removed,1);
  assert.equal(button.onclick,null);
});
test("YouTube player creation failure leaves a clean fallback path",()=>{
  const mount=vm.runInNewContext(mountCode+";mountDeckPlayer",{
    document:{createElement:()=>({setAttribute(){},remove(){}})},clearTimeout(){},location:{origin:"https://test.invalid"}});
  const item={card:{},label:{},stage:{replaceChildren(){}}};
  assert.equal(mount(class{constructor(){throw Error("unavailable");}},{platform:"youtube"},{},item,{src:"https://www.youtube.com/embed/id?mute=1"}),null);
});

test("The Mod Center YouTube player surfaces failure without replacing the iframe, then removes the message on playback",()=>{
  let event;
  const doc={createElement:()=>({style:{},children:[],setAttribute(){},appendChild(x){this.children.push(x);},remove(){this.parentNode?.children.splice(this.parentNode.children.indexOf(this),1);}})};
  const ctx={document:doc,location:{origin:"https://test.invalid"},URLSearchParams,
    setTimeout(){return 7;},clearTimeout(){}};
  const mount=vm.runInNewContext(mountCode+";mountDeckPlayer",ctx);
  const stage={children:[],replaceChildren(...children){this.children=children;},appendChild(x){x.parentNode=this;this.children.push(x);}};
  const item={stage,label:{},card:{}};
  const frame={src:"https://www.youtube.com/embed/known?mute=1",style:{}};
  const release=mount(class{constructor(_,options){event=options.events;}},
    {platform:"youtube"},{videoId:"known"},item,frame,false);
  event.onError({data:153});
  assert.equal(stage.children[0],frame);
  assert.match(stage.children[1].textContent,/identificação/);
  assert.equal(stage.children[1].children[0].href,"https://www.youtube.com/watch?v=known");
  event.onStateChange({data:1});
  assert.deepEqual(stage.children,[frame]);
  release();
  event.onError({data:153});
  assert.deepEqual(stage.children,[frame]);
});

for(const twitch of [true,false]){
  test((twitch?"Twitch":"YouTube")+" resumes blocked autoplay from one tap without replacing the video",()=>{
    const handlers={},controls=[];
    let attempts=0,mounts=0;
    class Player {
      static READY="ready"; static PLAY="play"; static PLAYING="playing"; static PLAYBACK_BLOCKED="blocked";
      constructor(target,options){
        if(twitch){assert.equal(options.autoplay,true);assert.equal(options.muted,true);}
        else Object.assign(handlers,options.events);
      }
      addEventListener(name,fn){handlers[name]=fn;}
      play(){attempts++;}
      playVideo(){attempts++;}
    }
    const ctx={window:{Twitch:{Player}},state:{deckVisible:true},document:{createElement:()=>({style:{},setAttribute(){},remove(){
      const i=controls.indexOf(this);if(i>=0)controls.splice(i,1);
    }})},location:{origin:"https://test.invalid",hostname:"test.invalid"},setTimeout(){return 1;},clearTimeout(){}};
    const mount=vm.runInNewContext(mountCode+";fitDeckTwitch=()=>()=>{};mountDeckPlayer",ctx);
    const heading={appendChild(node){controls.push(node);}};
    const item={card:{parentNode:{querySelector:()=>heading}},label:{after(){}},stage:{replaceChildren(){mounts++;}}};
    const release=mount(Player,{platform:twitch?"twitch":"youtube"},{login:"sample"},item,{style:{},src:"https://www.youtube.com/embed/id?mute=1"});
    const blocked=twitch?handlers.blocked:handlers.onAutoplayBlocked;
    const resume=()=>controls.filter(b=>b.textContent==="Reproduzir");
    blocked();blocked();
    assert.equal(resume().length,1);
    resume()[0].onclick();
    assert.equal(attempts,1);
    if(twitch)handlers.playing();else handlers.onStateChange({data:1});
    assert.equal(resume().length,0);
    assert.equal(mounts,1);
    blocked();release();blocked();
    assert.equal(controls.length,0);
  });
}
