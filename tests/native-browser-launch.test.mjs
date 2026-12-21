import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import test from "node:test";
import vm from "node:vm";

const script=readFileSync(new URL("../public/native-auth.js",import.meta.url),"utf8");
const origin="https://bob-lost-studio.onrender.com";
const url=origin+"/auth/native/open?id="+"A".repeat(43);

function fixture({available=true,responseUrl=url,failedBrowser=false,failedStart=false}={}){
  const calls=[];
  const status={textContent:"",setAttribute(){}};
  let click;
  const google={insertAdjacentElement(){},addEventListener(_event,handler){click=handler;}};
  const open=name=>async ({url})=>{calls.push([name,url]);if(failedBrowser)throw Error("unavailable");};
  const Capacitor={getPlatform:()=>"android",isNativePlatform:()=>true,isPluginAvailable:()=>available,Plugins:{
    Browser:{open:open("tabs")},StudioAuthBrowser:{open:open("external")},
    App:{addListener(){},getLaunchUrl:async()=>null}
  }};
  const window={Capacitor};
  vm.runInNewContext(script,{window,URL,location:{origin},document:{getElementById:()=>google,createElement:()=>status},
    alert(){},fetch:async(_url,options)=>{calls.push(["start",JSON.parse(options.body).platform]);return {
      ok:!failedStart,json:async()=>({url:responseUrl})
    };}});
  return {window,calls,status,click};
}
test("Google starts a native handoff then opens the verified URL in the default browser",async()=>{
  const f=fixture();
  await f.window.startStudioNativeAuth("google");
  assert.deepEqual(f.calls,[["start","google"],["external",url]]);
  assert.match(f.status.textContent,/Conclua/);
});
test("installed older APKs and non-Google integrations still use their existing browser path",async()=>{
  const old=fixture({available:false});await old.window.startStudioNativeAuth("google");
  const other=fixture();await other.window.startStudioNativeAuth("twitch");
  assert.deepEqual(old.calls,[["start","google"],["tabs",url]]);
  assert.deepEqual(other.calls,[["start","twitch"],["tabs",url]]);
});
test("a rejected browser launch and failed handoff get separately actionable messages",async()=>{
  const launch=fixture({failedBrowser:true});await launch.window.startStudioNativeAuth("google");
  const start=fixture({failedStart:true});await start.window.startStudioNativeAuth("google");
  const wrong=fixture({responseUrl:"https://example.org/auth/native/open"});await wrong.window.startStudioNativeAuth("google");
  assert.match(launch.status.textContent,/navegador padrão/);
  assert.match(start.status.textContent,/preparar o login/);
  assert.equal(wrong.calls.length,1);
});
