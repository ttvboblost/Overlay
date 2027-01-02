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
let authenticated=true,goLive=false,scope="fixture",streamId="current-live",startedAt="2026-01-01T13:00:00Z";
const newMessage={...message,provider_message_id:"fixture_msg2",content:"Mensagem da nova live",received_at:"2026-01-01T16:00:00Z"};
const server=createServer((req,res)=>{
 const url=new URL(req.url,"http://localhost");
 const json=(data)=>{res.setHeader("Content-Type","application/json");res.end(JSON.stringify(data));};
 if(url.pathname==="/studio/fixture"){res.setHeader("Content-Type","text/html");res.end(html);return;}
 if(url.pathname==="/api/mod-center/channels"||url.pathname==="/api/mod-center/channels/owned"){if(!authenticated){res.statusCode=401;json({error:"authentication_required"});return;}json({channels:owned,scope});return;}
 if(url.pathname==="/api/mod-center/live"){json(goLive?{status:"live",streamId,startedAt,videoId:"fixture_video",login:"fixture"}:{status:"offline"});return;}
 if(url.pathname==="/api/mod-center/chat/messages"){json({live:goLive,streamId:goLive?streamId:"",startedAt,messages:streamId==="current-live"?[message]:[message,newMessage]});return;}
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
  const page=await browser.newPage({viewport:{width:360,height:800},hasTouch:true,isMobile:true,serviceWorkers:"block"});
  const errors=[];
  page.on("pageerror",e=>errors.push(e.message));
  await page.route("**/*",r=>{
   const u=new URL(r.request().url());
   if(u.origin===origin)return r.continue();
   if(u.hostname==="embed.twitch.tv"&&u.pathname==="/embed/v1.js")
    return r.fulfill({contentType:"text/javascript",body:`
      window.twitchPlayerCalls=[];
      window.twitchViewerActions=[];
      class Player {static READY="ready";static PLAY="play";static PLAYING="playing";static PAUSE="pause";static PLAYBACK_BLOCKED="blocked";}
      class Embed {
        static VIDEO_READY="video.ready";static VIDEO_PLAY="video.play";
        constructor(id,options){
          window.twitchPlayerCalls.push({id,options});
          this.muted=options.muted;this.paused=!options.autoplay;
          this.frame=document.createElement("iframe");
          this.frame.style.cssText="width:100%;height:100%;display:block;border:0";
          this.frame.src="https://embed.twitch.tv/?"+new URLSearchParams({channel:options.channel,parent:options.parent[0],autoplay:String(options.autoplay),muted:String(options.muted),layout:options.layout});
          this.frame.dataset.sdkFixture="true";
          this.frame.dataset.playerSlot=id;
          document.getElementById(id).append(this.frame);
          this.player={setMuted:value=>{this.muted=value;window.twitchViewerActions.push([id,"muted",value]);},getMuted:()=>this.muted,isPaused:()=>this.paused,pause:()=>{this.paused=true;window.twitchViewerActions.push([id,"pause"]);},play:()=>{this.paused=false;window.twitchViewerActions.push([id,"play"]);}};
        }
        getPlayer(){return this.player;}
        addEventListener(name,handler){if(name===Embed.VIDEO_READY)queueMicrotask(handler);}
        destroy(){this.frame.remove();}
      }
      window.Twitch={Player,Embed};`});
   if((u.hostname==="embed.twitch.tv"||u.hostname==="player.twitch.tv"||u.hostname==="www.youtube.com")&&r.request().resourceType()==="document")
    return r.fulfill({contentType:"text/html",body:"<!doctype html><title>Player de teste</title>"});
   return r.abort();
  });
  await page.routeWebSocket("**",route=>{
   if(new URL(route.url()).hostname==="127.0.0.1")route.send(JSON.stringify({type:"state",state:studioState}));
  });
  await page.addInitScript(()=>{
   window.previewCaptureCount=0;
   if(navigator.mediaDevices)navigator.mediaDevices.getUserMedia=()=>{window.previewCaptureCount++;return Promise.reject(new Error("No capture in fixture"));};
  });
  await page.goto(origin+"/studio/fixture");
  await page.locator("#zipMenuButton").click();
  await page.locator('#zipMenuDrawer [data-page="modcenter"]').click();
  await page.locator('.bl-tabs [data-bl-mod-tab="live"]').click();
  const view=page.locator('#page-modcenter [data-mod-panel="live"]');
  const player=view.locator("#modCenterPlayer");
  await player.getByText("OFFLINE • ausência confirmada pela API.",{exact:true}).waitFor();
  assert.equal(await view.locator(".modcenter-chat-host").getByText(message.content,{exact:true}).count(),0);
  async function check(width,height,live=false){
   await page.setViewportSize({width,height});
   await page.waitForFunction(({w,h})=>window.innerWidth===w&&Math.abs(window.innerHeight-h)<2,{w:width,h:height});
   // Measure after ResizeObserver has fitted the iframe to the new orientation.
   if(live)await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
   const geometry=await view.evaluate(el=>{
    const b=sel=>{
     const {left,right,top,bottom,width,height}=el.querySelector(sel).getBoundingClientRect();
     return {left,right,top,bottom,width,height};
    };
    const rect={panel:b(":scope > .panel"),player:b("#modCenterPlayer"),stage:b(".single-live-stage"),chat:b(".modcenter-chat-host"),
     composer:b("[data-mod-chat-form]"),history:b("[data-mod-chat-list]"),filter:b("[data-mod-chat-channel]"),send:b("[data-mod-chat-send]"),viewport:window.innerWidth,viewH:window.innerHeight,landscape:matchMedia("(orientation:landscape)").matches,wide:matchMedia("(min-width:480px)").matches,grid:getComputedStyle(el).gridTemplateColumns,doc:document.documentElement.scrollWidth};
    if(el.querySelector("#modCenterPlayer iframe"))rect.frame=b("#modCenterPlayer iframe");
    if(el.querySelector("#modLiveSwitch .native-twitch-watch")){
      rect.watch=b("#modLiveSwitch .native-twitch-watch");rect.picker=b(".preview-picker");
      rect.select=b("#modCenterChannel");rect.switcher=b("#modLiveSwitch");
      rect.watchLabel=getComputedStyle(el.querySelector("#modLiveSwitch .native-twitch-watch-label")).display;
    }
    return rect;
   });
   const {panel,player:box,stage,chat,viewport,doc,frame}=geometry;
   const details=JSON.stringify({width,height,geometry});
   assert.ok(doc<=viewport+1,details);
   assert.ok(box.width>180&&Math.abs(box.height-box.width*9/16)<1.5,details);
   assert.ok(Math.abs((box.left-panel.left)-(panel.right-box.right))<2,details);
   assert.ok(box.top>=panel.top&&box.bottom<=panel.bottom,details);
   assert.ok(Math.abs(stage.height-box.height)<1.5&&Math.abs(stage.width-box.width)<1.5,details);
   if(width>height&&width>=480){
    assert.ok(Math.abs(panel.top-chat.top)<1.5&&panel.right<=chat.left,details);
    assert.ok(Math.abs(panel.bottom-chat.bottom)<1.5,details);
    assert.ok(panel.bottom<=height+2&&geometry.composer.bottom<=height+2,details);
    assert.ok(geometry.history.height>=32&&geometry.filter.width>=60,details);
   }else{
    assert.ok(panel.bottom<=chat.top&&Math.abs(panel.left-chat.left)<1.5,details);
   }
   if(live)assert.ok(frame&&Math.abs(frame.width-box.width)<1.5&&Math.abs(frame.height-box.height)<1.5,details);
   if(geometry.watch&&width>height&&width>=480&&height<=360){
    assert.equal(geometry.watchLabel,"none",details);
    assert.ok(Math.abs(geometry.select.top-geometry.switcher.top)<3,details);
    assert.ok(geometry.watch.width>=32&&geometry.watch.height>=32,details);
    assert.ok(geometry.watch.left>=geometry.picker.left-1&&geometry.watch.right<=geometry.picker.right+1,details);
   }
  }
  for(const [width,height] of [[360,800],[412,915],[568,320],[800,360],[915,412],[1366,768]])await check(width,height);
  assert.equal(await player.locator("iframe").count(),0);
  // Simulate the Android Browser plugin only at the user-facing viewer fallback.
  // This is not a Twitch account login, and no real provider request is made.
  await page.evaluate(()=>{
    window.viewerBrowserCalls=[];
    window.Capacitor={isNativePlatform:()=>true,getPlatform:()=>"android",Plugins:{Browser:{open:async args=>{window.viewerBrowserCalls.push(args);}}}};
  });
  goLive=true;
  await view.locator("#modCenterRefresh").click();
  await player.locator("iframe").waitFor();
  await view.getByRole("button",{name:"Assistir na Twitch",exact:true}).click();
  await page.waitForFunction(()=>window.viewerBrowserCalls.length===1);
  assert.deepEqual(await page.evaluate(()=>window.viewerBrowserCalls),[{url:"https://www.twitch.tv/fixture"}]);
  await view.locator(".modcenter-chat-host").getByText(message.content,{exact:true}).first().waitFor();
  await check(800,360,true);
  await check(568,320,true);
  await check(915,412,true);
  const initialFrame=await player.locator("iframe").elementHandle();
  await view.getByRole("button",{name:"Expandir prévia"}).click();
  await page.waitForFunction(()=>document.querySelector(".modcenter-preview-expanded")?.getBoundingClientRect().height>=window.innerHeight-2);
  assert.ok(await initialFrame.evaluate(el=>el===document.querySelector("#modCenterPlayer iframe")));
  await view.getByRole("button",{name:"Voltar à prévia / chat"}).click();
  await check(800,360,true);
  assert.ok(await initialFrame.evaluate(el=>el===document.querySelector("#modCenterPlayer iframe")));
  await check(360,800,true);
  // The MOD CENTER and Deck use the same SDK; refresh of the same account
  // retains the actual iframe rather than discarding Twitch-owned state.
  const modFrame=player.locator('iframe[data-sdk-fixture]');
  await modFrame.waitFor();
  const initial=await modFrame.elementHandle();
  const previousCalls=await page.evaluate(()=>window.twitchPlayerCalls.length);
  await view.locator("#modCenterRefresh").click();
  await page.waitForFunction(()=>document.querySelector("#modCenterLiveStatus")?.textContent.includes("1 AO VIVO"));
  assert.ok(await initial.evaluate(el=>el===document.querySelector("#modCenterPlayer iframe")));
  assert.equal(await page.evaluate(()=>window.twitchPlayerCalls.length),previousCalls);
  // Returning from the provider's own popup or returning the app to the
  // foreground both cause management refreshes. Wait for both workspace
  // fetches; the second is after the actual player update.
  async function refreshViaReturn(event){
   let workspaceResponses=0;
   const done=page.waitForResponse(r=>new URL(r.url()).pathname==="/api/mod-center/workspace"&&++workspaceResponses===2);
   await page.evaluate(event=>(
    event==="focus"?window:document
   ).dispatchEvent(new Event(event)),event);
   await done;
  }
  const providerContext=await initial.contentFrame();
  await providerContext.evaluate(()=>{window.fixtureViewerConsent="kept";});
  for(const event of ["focus","visibilitychange"]){
   await refreshViaReturn(event);
   assert.ok(await initial.evaluate(el=>el===document.querySelector("#modCenterPlayer iframe")),event+" replaced viewer iframe");
   assert.equal(await providerContext.evaluate(()=>window.fixtureViewerConsent),"kept",event+" reloaded provider document");
  }
  assert.equal(await page.evaluate(()=>window.twitchPlayerCalls.length),previousCalls);
  await page.locator("#zipMenuButton").click();
  await page.locator('#zipMenuDrawer [data-page="deck"]').click();
  const deckFrame=page.locator('#studioModCenterPreviewHost iframe[data-sdk-fixture]');
  await deckFrame.waitFor();
  const modSlot=await initial.getAttribute("data-player-slot");
  await page.waitForFunction(id=>window.twitchViewerActions.some(a=>a[0]===id&&a[1]==="pause"),modSlot);
  const deckHost=page.locator("#studioModCenterPreviewHost");
  const fallback=deckHost.getByRole("button",{name:"Assistir na Twitch",exact:true});
  const picker=deckHost.locator("details");
  if(await picker.count())await picker.locator("summary").click();
  await fallback.click();
  await page.waitForFunction(()=>window.viewerBrowserCalls.length===2);
  assert.deepEqual(await page.evaluate(()=>window.viewerBrowserCalls),[{url:"https://www.twitch.tv/fixture"},{url:"https://www.twitch.tv/fixture"}]);
  const calls=await page.evaluate(()=>window.twitchPlayerCalls);
  assert.ok(calls.some(c=>c.options.autoplay===false));
  assert.ok(calls.some(c=>c.options.autoplay===true));
  for(const call of calls){
    assert.equal(call.options.channel,"fixture");
    assert.deepEqual(call.options.parent,["127.0.0.1"]);
    assert.equal(call.options.muted,true);
    assert.equal(call.options.layout,"video");
    assert.deepEqual(Object.keys(call.options).sort(),["autoplay","channel","height","layout","muted","parent","width"]);
  }
  const deckInitial=await deckFrame.elementHandle();
  const deckSlot=await deckFrame.getAttribute("data-player-slot");
  await page.locator("#zipMenuButton").click();
  await page.locator('#zipMenuDrawer [data-page="modcenter"]').click();
  await page.locator('.bl-tabs [data-bl-mod-tab="live"]').click();
  await view.waitFor();
  // Navigation pauses and mutes the Deck, but keeps the actual provider iframe.
  await page.waitForFunction(id=>window.twitchViewerActions.some(a=>a[0]===id&&a[1]==="pause"),deckSlot);
  assert.ok(await deckInitial.evaluate(el=>el.isConnected));
  assert.ok(await page.evaluate(id=>window.twitchViewerActions.some(a=>a[0]===id&&a[1]==="muted"&&a[2]===true),deckSlot));
  await page.locator("#zipMenuButton").click();
  await page.locator('#zipMenuDrawer [data-page="deck"]').click();
  await deckFrame.waitFor();
  assert.ok(await deckInitial.evaluate(el=>el===document.querySelector("#studioModCenterPreviewHost iframe")));
  await page.locator("#zipMenuButton").click();
  await page.locator('#zipMenuDrawer [data-page="modcenter"]').click();
  await page.locator('.bl-tabs [data-bl-mod-tab="live"]').click();
  await view.waitFor();
  // Other MOD CENTER routes retain their independent, ordinary layout.
  await page.locator("#zipMenuButton").click();
  await page.locator('#zipMenuDrawer [data-page="modcenter"]').click();
  await page.locator('.bl-tabs [data-bl-mod-tab="channels"]').click();
  assert.notEqual(await page.locator("#page-modcenter").evaluate(e=>getComputedStyle(e).position),"fixed");
  await page.locator("#zipMenuButton").click();
  await page.locator('#zipMenuDrawer [data-page="modcenter"]').click();
  await page.locator('.bl-tabs [data-bl-mod-tab="live"]').click();
  await view.waitFor();
  assert.ok(await initial.evaluate(el=>el===document.querySelector("#modCenterPlayer iframe")));
  // Account scope changes must discard a previously mounted iframe.
  scope="different-fixture-account";
  await refreshViaReturn("focus");
  await page.waitForFunction(el=>!el.isConnected,initial);
  await page.waitForFunction(el=>!el.isConnected,deckInitial);
  await player.locator('iframe[data-sdk-fixture]').waitFor();
  assert.equal(await player.locator("iframe").count(),1);
  // Explicit Studio OAuth can change the account and must still discard
  // the old MOD iframe, even when the mocked account remains identical.
  const beforeOAuth=await player.locator("iframe").elementHandle();
  const oauthDone=page.waitForResponse(r=>new URL(r.url()).pathname==="/api/mod-center/workspace");
  await page.evaluate(()=>window.dispatchEvent(new CustomEvent("bls-platform-oauth-result",{detail:{platform:"twitch",result:"connected"}})));
  await oauthDone;
  await page.waitForFunction(el=>!el.isConnected,beforeOAuth);
  await player.locator('iframe[data-sdk-fixture]').waitFor();
  await view.locator('#modLiveSwitch button[data-platform="youtube"]').click();
  await page.waitForFunction(()=>document.querySelector("#modCenterPlayer iframe")?.src.includes("youtube.com"));
  await check(915,412,true);
  assert.equal(await player.locator("iframe").count(),1);
  // Simulate a new broadcast without an observed offline gap; the fixture
  // deliberately returns an old message too. It must not reappear.
  streamId="next-live";startedAt="2026-01-01T15:00:00Z";
  await view.locator("[data-mod-chat-refresh]").click();
  await view.locator(".modcenter-chat-host").getByText(newMessage.content,{exact:true}).first().waitFor();
  assert.equal(await view.locator(".modcenter-chat-host").getByText(message.content,{exact:true}).count(),0);
  goLive=false;
  await view.locator("[data-mod-chat-refresh]").click();
  await view.locator(".modcenter-chat-host").getByText(newMessage.content,{exact:true}).first().waitFor({state:"detached"});
  assert.equal(await page.evaluate(()=>window.previewCaptureCount),0);
  assert.deepEqual(errors,[]);
  const beforeExpired=await player.locator("iframe").elementHandle();
  authenticated=false;
  await refreshViaReturn("visibilitychange");
  await page.waitForFunction(el=>!el.isConnected,beforeExpired);
  assert.equal(await player.locator("iframe").count(),0);
  console.log("PASS Mod Center → Prévia / Chat: official viewer-auth Embed in both views, same-account refresh and Deck navigation retain iframe, scope change resets; Android official-channel fallback no credential transfer; 16:9 and chat, offline/live switching without capture.");
 }finally{await browser.close();}
}
main().catch(err=>{console.error(err);process.exitCode=1;}).finally(()=>server.close());
