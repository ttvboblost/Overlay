"use strict";
const {chromium}=require("playwright-core");
const assert=require("node:assert/strict");
const {once}=require("node:events");
const {createServer}=require("node:http");
const {readFileSync}=require("node:fs");
const {resolve,sep}=require("node:path");
const {renderStudioDocument}=require("../../server/studio-console");

const publicDir=resolve(__dirname,"../../public");
const base=readFileSync(resolve(publicDir,"index.html"),"utf8");
const html=renderStudioDocument(base,{consoleEnabled:true});
const studioState={currentScene:"scene_a",scenes:[{id:"scene_a",name:"Cena A",orientation:"landscape"}],deck:["scene_a"],settings:{},layers:[]};
const owned=[{id:"tw",platform:"twitch",provider_id:"tw",custom_name:"Principal",login:"fixture",display_name:"Twitch de teste"},
 {id:"yt",platform:"youtube",provider_id:"yt",custom_name:"Principal",display_name:"YouTube de teste"}];
const message={provider_message_id:"fixture_msg",content:"Chat de teste",received_at:"2026-01-01T14:00:00Z",author_name:"Participante"};
const mime={".js":"text/javascript",".css":"text/css",".webmanifest":"application/manifest+json",".svg":"image/svg+xml"};
let goLive=false,scope="fixture",streamId="current-live",startedAt="2026-01-01T13:00:00Z";
const newMessage={...message,provider_message_id:"fixture_msg2",content:"Mensagem da nova live",received_at:"2026-01-01T16:00:00Z"};
const server=createServer((req,res)=>{
 const url=new URL(req.url,"http://localhost");
 const json=(data)=>{res.setHeader("Content-Type","application/json");res.end(JSON.stringify(data));};
 if(url.pathname==="/studio/fixture"){res.setHeader("Content-Type","text/html");res.end(html);return;}
 if(url.pathname==="/api/mod-center/channels"||url.pathname==="/api/mod-center/channels/owned"){json({channels:owned,scope});return;}
 if(url.pathname==="/api/mod-center/live"){json(goLive?{status:"live",streamId,startedAt,videoId:"fixture_video",login:"fixture"}:{status:"offline"});return;}
 if(url.pathname==="/api/mod-center/chat/messages"){json({live:goLive,streamId:goLive?streamId:"",startedAt,messages:streamId==="current-live"?[message]:[message,newMessage]});return;}
 if(url.pathname==="/api/platform-connections"){json({connections:[{platform:"twitch",connected:true,accountName:"Fixture Twitch"},{platform:"youtube",connected:false}]});return;}
 if(url.pathname==="/api/mod-center/workspace"){json({connections:[{platform:"twitch",status:"connected",account_name:"Fixture Twitch"}],channels:owned});return;}
 if(url.pathname.startsWith("/api/")){json({authenticated:true,user:{role:"user"},state:studioState,connections:[],channels:[],messages:[]});return;}
 const path=resolve(publicDir,"."+url.pathname);
 if(!path.startsWith(publicDir+sep)){res.writeHead(404).end();return;}
 try{const file=readFileSync(path);const ext=path.match(/\.[^.]+$/)?.[0];if(mime[ext])res.setHeader("Content-Type",mime[ext]);res.end(file);}
 catch{res.writeHead(404).end();}
});
async function main(){
 server.listen(0,"127.0.0.1");await once(server,"listening");
 const origin="http://127.0.0.1:"+server.address().port;
 const browser=await chromium.launch({...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{channel:"chrome"}),args:["--no-sandbox"]});
 try{
  const page=await browser.newPage({viewport:{width:390,height:840},hasTouch:true,isMobile:true,serviceWorkers:"block"});
  const errors=[];page.on("pageerror",e=>errors.push(e.message));
  await page.route("**/*",r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
  await page.routeWebSocket("**",route=>{if(new URL(route.url()).hostname==="127.0.0.1")route.send(JSON.stringify({type:"state",state:studioState}));});
  await page.addInitScript(()=>{
   window.authCalls=[];
   window.startStudioNativeAuth=(platform,options)=>{window.authCalls.push({platform,options});return Promise.resolve();};
   if(navigator.mediaDevices)navigator.mediaDevices.getUserMedia=()=>Promise.reject(new Error("No capture in fixture"));
  });
  await page.goto(origin+"/studio/fixture");
  await page.locator("#zipMenuButton").click();
  await page.locator('#zipMenuDrawer [data-page="modcenter"]').click();
  await page.locator('.bl-tabs [data-bl-mod-tab="connections"]').click();
  const mod=page.locator('[data-mod-management-host="connections"]');
  await mod.getByText("Conectada · Fixture Twitch").waitFor();
  assert.equal(await mod.getByRole("button",{name:/autorizar|desconectar/i}).count(),0);
  await mod.getByRole("button",{name:"Gerenciar contas em Conexões"}).click();
  await page.locator("#page-links").waitFor({state:"visible"});
  assert.equal(await page.evaluate(()=>window.authCalls.length),0);
  await page.locator("#connectNativeTwitch").click();
  assert.deepEqual(await page.evaluate(()=>window.authCalls),[{platform:"twitch",options:undefined}]);
  await page.locator("#connectNativeTwitchBroadcast").click();
  assert.deepEqual(await page.evaluate(()=>window.authCalls[1]),{platform:"twitch",options:{twitchBroadcast:true}});
  await page.evaluate(()=>window.dispatchEvent(new CustomEvent("bls-platform-oauth-result",{detail:{platform:"twitch",result:"connected"}})));
  await page.waitForFunction(()=>document.querySelector("#nativeTwitchStatus").textContent==="Conectado • Fixture Twitch");
  await page.goto(origin+"/studio/fixture?platformAuth=twitch&result=connected");
  await page.locator("#page-links").waitFor({state:"visible"});
  assert.equal(await page.evaluate(()=>location.search),"");
  assert.equal(await page.evaluate(()=>window.authCalls.length),0);
  assert.deepEqual(errors,[]);
  console.log("Centralized MOD status, canonical CTA, explicit Twitch broadcast scope, success account identity, and full redirect reentry verified.");
 }finally{await browser.close();server.close();}
}
main().catch(error=>{console.error(error);server.close();process.exitCode=1;});
