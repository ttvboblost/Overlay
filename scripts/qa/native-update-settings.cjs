"use strict";
const {chromium}=require("playwright-core");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const {renderStudioDocument}=require("../../server/studio-console");
const origin="https://bob-lost-studio.onrender.com";
const studio=renderStudioDocument(fs.readFileSync("public/index.html","utf8"),{consoleEnabled:true,activeLive:false});
const state={currentScene:"s1",scenes:[{id:"s1",name:"Início",orientation:"landscape"}],layers:[],deck:["s1"],settings:{}};
const release={applicationId:"com.boblost.studio",versionCode:16,versionName:"1.0.15",apkUrl:"https://github.com/ttvboblost/Overlay/releases/download/studio-v1.0.15/BOB-LOST-STUDIO.apk",sha256:"b".repeat(64)};
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||"/usr/bin/chromium",args:["--no-sandbox"]});
 try{
  for(const viewport of [{width:360,height:760},{width:760,height:360}]){
   let advertised=false,requests=0;
   const page=await browser.newPage({viewport,hasTouch:true,serviceWorkers:"block"});
   await page.addInitScript(()=>{
    window.nativeUpdateCalls=[];
    window.Capacitor={isNativePlatform:()=>true,getPlatform:()=>"android",Plugins:{
     App:{getInfo:async()=>({id:"com.boblost.studio",build:"15",version:"1.0.14"})},
     StudioAndroidUpdate:{status:async()=>({state:"idle"}),prepare:async info=>{window.nativeUpdateCalls.push(info);return {state:"ready",versionCode:16,canInstall:true};}}
    }};
   });
   await page.route("**/*",async route=>{
    const url=new URL(route.request().url());
    if(url.origin!==origin)return route.abort();
    if(url.pathname==="/studio/fixture_room")return route.fulfill({contentType:"text/html",body:studio});
    if(url.pathname==="/api/android-update"){requests++;return route.fulfill(advertised?{json:release}:{status:204});}
    if(url.pathname.startsWith("/api/"))return route.fulfill({json:{authenticated:true,user:{role:"user"},state,connections:[],channels:[],messages:[]}});
    const target=path.resolve("public","."+url.pathname);
    if(target.startsWith(path.resolve("public")+path.sep)&&fs.existsSync(target)&&fs.statSync(target).isFile())return route.fulfill({path:target});
    return route.fulfill({status:404,body:"not found"});
   });
   await page.routeWebSocket("wss://bob-lost-studio.onrender.com/**",ws=>ws.send(JSON.stringify({type:"state",state})));
   await page.goto(origin+"/studio/fixture_room");
   await page.locator("#nativeStudioUpdateSettings").waitFor({state:"attached"});
   // Use actual Studio navigation, not a fabricated Settings node.
   await page.locator("#studioHamburgerButton").click();
   await page.locator("#studioMenuDrawer").getByRole("button",{name:"Configurações",exact:true}).click();
   const card=page.locator("#nativeStudioUpdateSettings");
   await card.waitFor({state:"visible"});
   await card.getByText("Versão instalada: 1.0.14 (build 15)").waitFor();
   await card.getByText("Nenhuma atualização disponível.").waitFor();
   advertised=true;
   const before=requests;
   await card.getByRole("button",{name:"Verificar atualizações"}).click();
   await card.getByText("Versão 1.0.15 disponível.").waitFor();
   assert.equal(requests,before+1);
   await card.getByRole("button",{name:"Baixar atualização"}).waitFor();
   assert.deepEqual(await page.evaluate(()=>window.nativeUpdateCalls),[]);
   await page.evaluate(()=>window.dispatchEvent(new CustomEvent("bls-native-live-active",{detail:true})));
   assert.equal(await card.getByRole("button",{name:"Baixar atualização"}).isVisible(),false);
   await page.evaluate(()=>window.dispatchEvent(new CustomEvent("bls-native-live-active",{detail:false})));
   await card.getByRole("button",{name:"Baixar atualização"}).waitFor();
   await page.close();
   console.log("Configurações Android: "+viewport.width+"x"+viewport.height+" OK");
  }
 }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
