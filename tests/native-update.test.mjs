import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import vm from "node:vm";
import {getVerifiedAndroidUpdate} from "../server/android-update.js";
const origin="https://bob-lost-studio.onrender.com",pkg="com.boblost.studio",version="2.1.0";
const releaseUrl="https://github.com/ttvboblost/Overlay/releases/download/studio-v"+version+"/BOB-LOST-STUDIO.apk";
const good={RENDER_EXTERNAL_URL:origin,BLS_STUDIO_ANDROID_RELEASE_VERIFIED:"1",BLS_STUDIO_ANDROID_RELEASE_BUILD:"21",
 BLS_STUDIO_ANDROID_RELEASE_VERSION:version,BLS_STUDIO_ANDROID_RELEASE_SIGNER_SHA256:"a".repeat(64),BLS_STUDIO_ANDROID_RELEASE_URL:releaseUrl};
const payload=getVerifiedAndroidUpdate(good);
test("Android update metadata is off by default and excludes staging, other apps and debug artifacts",()=>{
 assert.deepEqual(payload,{applicationId:pkg,build:21,version,url:releaseUrl});
 for(const missing of [{},{...good,STUDIO_STAGING:"true"},{...good,BLS_QA_AUTH_MODE:"temporary"},
  {...good,BLS_STUDIO_ANDROID_RELEASE_SIGNER_SHA256:""},{...good,BLS_STUDIO_ANDROID_RELEASE_BUILD:"0"},
  {...good,BLS_STUDIO_ANDROID_RELEASE_URL:"https://github.com/ttvboblost/Overlay/actions/runs/1/artifacts/1"},
  {...good,BLS_STUDIO_ANDROID_RELEASE_URL:"https://play.google.com/store/apps/details?id=com.other.app"}])
   assert.equal(getVerifiedAndroidUpdate(missing),null);
});
const source=readFileSync(new URL("../public/native-update.js",import.meta.url),"utf8");
async function run({build="20",id=pkg,native=true,data=payload,response=200,loc=origin,pathname="/studio/qa_room"}={}){
 const handlers={}, nodes=[], requests=[];
 const el=tag=>({tag,events:{},classList:{toggle(){}},append(...items){this.children=items;},setAttribute(){},addEventListener(name,fn){this.events[name]=fn;}});
 const window={Capacitor:{isNativePlatform:()=>native,getPlatform:()=>"android",Plugins:{App:{getInfo:async()=>({build,id})}}},addEventListener:(n,fn)=>{handlers[n]=fn;}};
 vm.runInNewContext(source,{window,location:{origin:loc,pathname},
  document:{visibilityState:"visible",getElementById:()=>({append:n=>nodes.push(n)}),addEventListener(){},createElement:el},
  setTimeout,clearTimeout,AbortController,fetch:async(path,opts)=>{
    requests.push([path,opts]);return {status:response,ok:response===200,json:async()=>data};
  }});
 await new Promise(r=>setImmediate(r));
 return {handlers,nodes,requests};
}
test("Native notice appears only for a newer signed release, with no automatic navigation or installation",async()=>{
 const ok=await run();
 assert.equal(ok.requests[0][0],"/api/android-update");
 assert.equal(ok.requests[0][1].redirect,"error");
 assert.equal(ok.nodes[0].children[1].href,releaseUrl);
 ok.handlers["bls-live-release-media"]();
 assert.equal(ok.nodes[0].hidden,true);
 let cancelled=false;ok.nodes[0].children[1].events.click({preventDefault(){cancelled=true;}});
 assert.equal(cancelled,true);
 ok.handlers["bls-live-restore-media"]();assert.equal(ok.nodes[0].hidden,false);
 for(const options of [{build:"21"},{build:"35"},{response:204},{data:{...payload,url:"https://wrong.example"}},{native:false},{id:pkg+".homolog"},{loc:"https://bob-lost-live-qa.onrender.com"}])
   assert.equal((await run(options)).nodes.length,0);
});

test("Older Android apps can see a verified login repair without reaching the authenticated home screen",async()=>{
 const prelogin=await run({pathname:"/login"});
 assert.equal(prelogin.requests[0][0],"/api/android-update/login");
 assert.match(prelogin.nodes[0].children[0].textContent,/correção de login/);
 assert.equal(prelogin.nodes[0].children[1].href,releaseUrl);
 assert.equal((await run({pathname:"/login",response:204})).nodes.length,0);
 assert.equal((await run({pathname:"/login",native:false})).requests.length,0);
 assert.equal((await run({pathname:"/login",build:"21"})).nodes.length,0);
});
