import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import vm from "node:vm";
import {getVerifiedAndroidUpdate} from "../server/android-update.js";
const origin="https://bob-lost-studio.onrender.com",pkg="com.boblost.studio",version="2.1.0";
const releaseUrl="https://github.com/ttvboblost/Overlay/releases/download/studio-v"+version+"/BOB-LOST-STUDIO.apk";
const signer="98a23f3e472615204e72bc5d08c0132189a2534a1cd922a2564a3d1692affc60",digest="b".repeat(64);
const good={RENDER_EXTERNAL_URL:origin,BLS_STUDIO_ANDROID_RELEASE_VERIFIED:"1",BLS_STUDIO_ANDROID_RELEASE_BUILD:"21",
 BLS_STUDIO_ANDROID_RELEASE_VERSION:version,BLS_STUDIO_ANDROID_RELEASE_SIGNER_SHA256:signer,BLS_STUDIO_ANDROID_RELEASE_URL:releaseUrl,
 BLS_STUDIO_ANDROID_RELEASE_APK_SHA256:digest};
const payload=getVerifiedAndroidUpdate(good);
test("Android update metadata is off by default and excludes staging, other apps and debug artifacts",()=>{
 assert.deepEqual(payload,{applicationId:pkg,versionCode:21,versionName:version,apkUrl:releaseUrl,sha256:digest,build:21,version,url:releaseUrl});
 for(const missing of [{},{...good,STUDIO_STAGING:"true"},{...good,BLS_QA_AUTH_MODE:"temporary"},
  {...good,BLS_STUDIO_ANDROID_RELEASE_SIGNER_SHA256:"a".repeat(64)},{...good,BLS_STUDIO_ANDROID_RELEASE_BUILD:"0"},
  {...good,BLS_STUDIO_ANDROID_RELEASE_APK_SHA256:"no"},{...good,BLS_STUDIO_ANDROID_RELEASE_APK_SHA256:signer},
  {...good,BLS_STUDIO_ANDROID_RELEASE_URL:"https://github.com/ttvboblost/Overlay/actions/runs/1/artifacts/1"},
  {...good,BLS_STUDIO_ANDROID_RELEASE_URL:"https://play.google.com/store/apps/details?id=com.other.app"}])
   assert.equal(getVerifiedAndroidUpdate(missing),null);
});
const source=readFileSync(new URL("../public/native-update.js",import.meta.url),"utf8");
async function run({build="20",id=pkg,native=true,data=payload,response=200,loc=origin,pathname="/studio/qa_room",bridge=null,active=()=>false,settings=false,result=null}={}){
 const handlers={}, nodes=[], requests=[], ticks=[];
 const observers=[];
 const el=tag=>({tag,events:{},children:[],classList:{toggle(){},contains(){return false;}},
  remove(){if(this.parentElement){const children=this.parentElement.children;children.splice(children.indexOf(this),1);this.parentElement=null;}},
  append(...items){for(const item of items){item.remove();this.children.push(item);item.parentElement=this;}},
  setAttribute(){},addEventListener(name,fn){this.events[name]=fn;}});
 const homepage=el("home");homepage.children=nodes;
 const settingsPage=settings?el("settings"):null;
 let settingsVisible=false;
 if(settingsPage)settingsPage.classList.contains=name=>name==="hidden"&&!settingsVisible;
 const navigateSettings=visible=>{settingsVisible=visible;for(const observer of observers)observer.fn();};
 class MutationObserver{constructor(fn){this.fn=fn;observers.push(this);}observe(){}disconnect(){}}
 const window={Capacitor:{isNativePlatform:()=>native,getPlatform:()=>"android",Plugins:{App:{getInfo:async()=>({build,id,version:"2.0.0"})},StudioAndroidUpdate:bridge}},blsAndroidUpdateMediaActive:active,addEventListener:(n,fn)=>{handlers[n]=fn;},setInterval:(fn,ms)=>ticks.push([fn,ms])};
 vm.runInNewContext(source,{window,location:{origin:loc,pathname},
  document:{visibilityState:"visible",documentElement:el("html"),getElementById:id=>id==="page-settings"?settingsPage:homepage,addEventListener(){},createElement:el},
  setTimeout,clearTimeout,AbortController,MutationObserver,fetch:async(path,opts)=>{
    requests.push([path,opts]);if(result)return result();return {status:response,ok:response===200,json:async()=>data};
  }});
 await new Promise(r=>setImmediate(r));
 return {handlers,nodes,requests,ticks,settingsPage,navigateSettings};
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
 for(const options of [{build:"21"},{build:"35"},{response:204},{data:{...payload,apkUrl:"https://wrong.example"}},{native:false},{id:pkg+".homolog"},{loc:"https://bob-lost-live-qa.onrender.com"}])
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

test("Ready APK is downloaded internally only on user action; no installer during capture",async()=>{
 const called=[];
 let active=false;
 const bridge={
  status:async()=>({state:"idle"}),
  prepare:async details=>{called.push(["download",JSON.parse(JSON.stringify(details))]);return {state:"ready",versionCode:21,canInstall:true};},
  install:async()=>{called.push(["system-installer"]);return {state:"cancelled"};},
 };
 const ok=await run({bridge,active:()=>active});
 assert.equal(ok.ticks[0][1],300000);
 const [_,button,cancel,status]=ok.nodes[0].children;
 assert.equal(button.tag,"button");
 assert.equal(button.textContent,"Baixar atualização");
 assert.deepEqual(called,[]);
 active=true; await button.events.click();
 assert.deepEqual(called,[]);
 assert.match(status.textContent,/Encerre/);
 active=false; await button.events.click();
 assert.deepEqual(called,[["download",{applicationId:pkg,versionCode:21,versionName:version,apkUrl:releaseUrl,sha256:digest}]]);
 assert.equal(button.textContent,"Instalar atualização");
 active=true; await button.events.click();
 assert.equal(called.length,1);
 active=false; await button.events.click();
 assert.deepEqual(called[1],["system-installer"]);
 assert.equal(cancel.hidden,true);
 assert.match(status.textContent,/cancelada/);
});

test("Sources permission is explicit and denial never opens installer",async()=>{
 let allow=false, permissions=0, installs=0;
 const bridge={
  status:async()=>({state:"idle"}),
  prepare:async()=>({state:"ready",versionCode:21,canInstall:false}),
  requestInstallPermission:async()=>{permissions++;return {granted:allow};},
  install:async()=>{installs++;return {state:"installer_closed"};},
 };
 const {nodes}=await run({bridge});
 const [_,button,,status]=nodes[0].children;
 await button.events.click();
 assert.equal(button.textContent,"Permitir instalação");
 assert.equal(permissions,0);
 await button.events.click();
 assert.equal(installs,0);
 assert.match(status.textContent,/não concedida/);
 allow=true;await button.events.click();
 assert.equal(button.textContent,"Instalar atualização");
 assert.equal(installs,0);
 await button.events.click();
 assert.equal(installs,1);
});

test("Download cancellation prevents a late download result from opening installer or reviving ready state",async()=>{
 let finish,installs=0,cancels=0;
 const bridge={status:async()=>({state:"idle"}),prepare:()=>new Promise(r=>{finish=r;}),
 cancel:async()=>{cancels++;},install:async()=>{installs++;}};
 const {nodes}=await run({bridge});
 const [_,button,cancel,status]=nodes[0].children;
 const pending=button.events.click();
 assert.equal(cancel.hidden,false);
 await cancel.events.click();
 finish({state:"ready",versionCode:21,canInstall:true});
 await pending;
 assert.equal(cancels,1);assert.equal(installs,0);
 assert.equal(button.textContent,"Baixar atualização");
 assert.match(status.textContent,/cancelado/);
});

test("Play Store updates and old metadata without a file digest never use the native downloader",async()=>{
 const bridge={prepare:()=>assert.fail("must not access direct downloader")};
 const play="https://play.google.com/store/apps/details?id="+pkg;
 const viaPlay=getVerifiedAndroidUpdate({...good,BLS_STUDIO_ANDROID_RELEASE_URL:play});
 assert.equal(viaPlay.apkUrl,null);
 assert.equal(viaPlay.sha256,null);
 assert.equal((await run({bridge,data:viaPlay})).nodes[0].children[1].href,play);
 const legacy=getVerifiedAndroidUpdate({...good,BLS_STUDIO_ANDROID_RELEASE_APK_SHA256:""});
 assert.equal(legacy.sha256,null);
 assert.equal((await run({bridge,data:legacy})).nodes[0].children[1].href,releaseUrl);
});


test("Settings always shows installed version and explicitly checks again without waiting for the interval",async()=>{
 let current=204;
 const app=await run({settings:true,result:()=>({status:current,ok:current===200,json:async()=>payload})});
 const card=app.settingsPage.children[0];
 const [title,version,row,status,host]=card.children;
 assert.equal(title.textContent,"Atualização do aplicativo");
 assert.equal(version.textContent,"Versão instalada: 2.0.0");
 assert.equal(status.textContent,"Nenhuma atualização disponível.");
 const check=row.children[0];
 assert.equal(check.disabled,false);
 app.navigateSettings(true);
 current=200;
 await check.events.click();
 assert.equal(app.requests.length,2);
 assert.equal(app.nodes.length,0);
 assert.equal(host.children.length,1);
 assert.equal(host.children[0].children[1].href,releaseUrl);
 assert.match(status.textContent,/2.1.0 disponível/);
 const samePanel=host.children[0];
 app.navigateSettings(false);
 assert.equal(app.nodes[0],samePanel);
 app.navigateSettings(true);
 assert.equal(host.children[0],samePanel);
 current=503;
 await check.events.click();
 assert.match(status.textContent,/Não foi possível/);
 assert.equal(check.disabled,false);
 current=204;
 await check.events.click();
 assert.equal(host.children.length,0);
 assert.match(status.textContent,/Nenhuma atualização/);
});

test("Settings check works without starting a download and the existing installer stays blocked during live",async()=>{
 const calls=[];
 const bridge={status:async()=>({state:"idle"}),prepare:async()=>{calls.push("prepare");return {state:"ready",versionCode:21,canInstall:true};},install:async()=>calls.push("install")};
 const app=await run({bridge,settings:true});
 const [,,row,status,host]=app.settingsPage.children[0].children;
 app.navigateSettings(true);
 app.handlers["bls-native-live-active"]({detail:true});
 await row.children[0].events.click();
 assert.match(status.textContent,/Encerre/);
 assert.equal(host.children[0].hidden,true);
 assert.deepEqual(calls,[]);
 app.handlers["bls-native-live-active"]({detail:false});
 const release=host.children[0], action=release.children[1];
 assert.equal(release.hidden,false);
 await action.events.click();
 assert.deepEqual(calls,["prepare"]);
 app.navigateSettings(false);
 assert.equal(app.nodes[0],release);
 app.navigateSettings(true);
 assert.equal(host.children[0].children[1].textContent,"Instalar atualização");
});
