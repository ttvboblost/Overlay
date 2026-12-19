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
