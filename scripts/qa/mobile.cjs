"use strict";
const {chromium}=require("playwright-core");
const assert=require("node:assert/strict");
const express=require("express");
const {WebSocketServer}=require("ws");
const path=require("node:path");
const app=express();
const room="/studio/room_123";
const state={currentScene:"first",scenes:[{id:"first",name:"Live",layers:[]}],deck:["first"],cameraUrl:"",layers:[],settings:{},updatedAt:Date.now()};
app.get(room,(req,res)=>{
  const delay=req.get("sec-fetch-mode")==="navigate"?3000:0;
  setTimeout(()=>res.sendFile(path.resolve("public/index.html")),delay);
});
const owned=[{id:"tw",platform:"twitch",custom_name:"Principal",login:"studio_test",display_name:"Teste Twitch"},
  {id:"yt",platform:"youtube",custom_name:"Principal",provider_id:"yt_test",display_name:"Teste YouTube"}];
let savedDeck=null;
let twitchPongs=0,lastTwitch;
app.get("/api/mod-center/channels/owned",(_,res)=>res.json({channels:owned,scope:"test-account",deck:savedDeck}));
app.post("/api/mod-center/deck",express.json(),(req,res)=>{
  if(req.body.scope!=="test-account"||req.body.revision!==(savedDeck?.revision??null))return res.sendStatus(409);
  savedDeck={options:req.body.options,revision:"test-revision"};
  res.json({saved:true,deck:savedDeck});
});
app.get("/api/mod-center/channels",(_,res)=>res.json({channels:[...owned,{id:"third",platform:"youtube",provider_id:"third",display_name:"Moderado"}]}));
app.get("/api/mod-center/live",(req,res)=>res.json({
  status:"live",streamId:"live-"+req.query.channelId,startedAt:"2026-01-01T00:00:00Z",videoId:"test_video",privacy:"public",
  imageUrl:req.query.channelId==="yt"?"https://i.ytimg.com/vi/test_video/hqdefault.jpg":
    "https://static-cdn.jtvnw.net/previews-ttv/live_user_test-640x360.jpg"
}));
const deckImageSvg='<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><path fill="#23b" d="M0 0h640v360H0z"/></svg>';
const mockYoutubePreview=page=>page.route("https://i.ytimg.com/**",r=>r.fulfill({contentType:"image/svg+xml",body:deckImageSvg}));

app.get("/api/mod-center/chat/messages",(req,res)=>res.json({live:true,streamId:"live-"+req.query.channelId,startedAt:"2026-01-01T00:00:00Z",messages:[{
  emotes:req.query.channelId==="tw"?"25:12-16":"",provider_message_id:"1",content:"Mensagem "+req.query.channelId+" Kappa",received_at:"2026-01-01T10:00:00Z"
}]}));
app.use("/api",(_,res)=>res.json({authenticated:true,user:{role:"user"},connections:[],channels:[],messages:[],state}));
app.use(express.static("public"));
const server=app.listen(0,"127.0.0.1",async()=>{
  let browser;
  try{
    const origin="http://127.0.0.1:"+server.address().port;
    browser=await chromium.launch({...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{channel:"chrome"}),args:["--use-fake-device-for-media-stream","--use-fake-ui-for-media-stream"]});
    const page=await browser.newPage({viewport:{width:360,height:800},hasTouch:true,isMobile:true});
    page.setDefaultTimeout(15000);
    const errors=[];
    page.on("pageerror",e=>{errors.push(e.message);console.error("[primary browser page]",e.stack||e.message);});
    page.on("framenavigated",f=>{if(f===page.mainFrame())console.log("Navigation",f.url());});
    await page.route("https://**/*",r=>r.abort());
    await require("./deck-twitch.cjs").fixture(page);
    await mockYoutubePreview(page);
    await page.route("https://static-cdn.jtvnw.net/**",r=>r.fulfill({contentType:"image/svg+xml",body:'<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"></svg>'}));
    // Redirect only Twitch to a local IRC fixture. Keep native WebSocket lifecycle for Studio.
    const installTwitchFixture=async target=>target.addInitScript(({endpoint})=>{
      const NativeWebSocket=window.WebSocket;
      window.WebSocket=class extends NativeWebSocket {
        constructor(url,protocols){
          const parsed=new URL(String(url),location.href);
          const target=parsed.hostname==="irc-ws.chat.twitch.tv"?endpoint:url;
          if(protocols===undefined)super(target);else super(target,protocols);
        }
      };
    },{endpoint:origin.replace(/^http/,"ws")+"/mock-twitch"});
    await installTwitchFixture(page);
    await page.goto(origin+"/icon.svg");
    await page.evaluate(async()=>{await navigator.serviceWorker.register("/sw.js");await navigator.serviceWorker.ready;});
    await page.waitForFunction(()=>navigator.serviceWorker.controller!==null);
    await page.goto(origin+room+"?tab=deck",{waitUntil:"domcontentloaded"});
    await page.locator("#productionOpenDeck").waitFor();
    assert.equal(page.url(),origin+room+"?tab=deck");
    const hamburger=page.locator("#studioHamburgerButton");
    const mod=page.locator('#studioMenuDrawer [data-page="modcenter"]');
    const submenu=page.locator("#studioModSections");
    await hamburger.click();
    assert.equal(await submenu.count(),1);
    assert.ok(await submenu.isHidden());
    assert.ok(await page.locator('#studioMenuDrawer [data-page="overview"]').evaluate(el=>
      el.getBoundingClientRect().top>=document.querySelector(".studio-menu-heading").getBoundingClientRect().bottom-1));
    await mod.click();
    await submenu.waitFor();
    assert.equal(await mod.getAttribute("aria-expanded"),"true");
    assert.ok(await submenu.evaluate(el=>el.previousElementSibling.dataset.page==="modcenter"));
    assert.deepEqual(await page.locator("#studioMenuDrawer [data-mod-view]").evaluateAll(items=>items.map(el=>el.dataset.modView)),
      ["live","channels","events","moderation","settings","connections","about"]);
    await mod.click();
    assert.ok(await submenu.isHidden());
    await mod.click();
    await submenu.locator('[data-mod-view="live"]').click();
    const switchLive=async (host,controls,platform)=>{
      await page.locator(controls+' button[data-platform="'+platform+'"]').click();
      await page.waitForFunction(({host,platform})=>{
        const frames=document.querySelectorAll(host+" iframe");
        return frames.length===1&&frames[0].src.includes(platform+".");
      },{host,platform});
    };
    await switchLive("#modCenterPlayer","#modLiveSwitch","youtube");
    await switchLive("#modCenterPlayer","#modLiveSwitch","twitch");
    assert.ok(await page.locator("#modCenterPlayer").evaluate(box=>{
      const frame=box.querySelector("iframe");
      return box.clientWidth>0&&box.clientHeight>0&&frame.clientWidth>=box.clientWidth-2&&frame.clientHeight>=box.clientHeight-2;
    }));
    await hamburger.click();
    await mod.click();
    await submenu.locator('[data-mod-view="settings"]').click();
    const preview=page.locator("#deckPreviewChannel");
    await preview.waitFor();
    assert.equal(await preview.locator("option").count(),2);
    await preview.selectOption("yt");
    await page.locator("#deckPreferences input").nth(1).uncheck();
    const refreshed=page.waitForResponse(r=>r.url()===origin+"/api/mod-center/workspace");
    await page.evaluate(()=>{
      window.beforeRefresh=document.querySelector("#page-modcenter [data-mod-panel=settings] form");
      document.querySelector("#modCenterRefreshTop").click();
    });
    await refreshed;
    await page.waitForFunction(()=>window.beforeRefresh&&!window.beforeRefresh.isConnected);
    assert.equal(await preview.inputValue(),"yt");
    assert.equal(await page.locator("#deckPreferences input").nth(1).isChecked(),false);
    const savedResponse=page.waitForResponse(response=>response.url()===origin+"/api/mod-center/deck"&&response.request().method()==="POST");
    await page.locator("#deckPreferences button").click();
    const response=await savedResponse;
    assert.equal(response.status(),200);
    assert.equal(savedDeck.options.preview,"yt");
    try{
      await page.waitForFunction(()=>document.querySelector("#deckPreviewChannel")?.value==="yt" && !document.querySelector("#studioModCenterPreviewHost iframe"));
    }catch(error){
      console.error("Deck preview diagnostics",await page.locator("#studioModCenterPreviewHost").innerHTML(),JSON.stringify(savedDeck));
      await page.screenshot({path:"mobile-deck-failure.png"});
      throw error;
    }
    const deckMessages=page.locator('[data-scope="deck"] article');
    assert.equal(await deckMessages.count(),1);
    assert.match(await deckMessages.first().textContent(),/Mensagem tw/);
    assert.equal(await deckMessages.locator('img[alt="Kappa"]').count(),1);
    assert.equal(await deckMessages.locator("button").count(),0);
    assert.equal(await page.locator('[data-scope="deck"] [data-mod-chat-form]').count(),0);
    const modMessages=page.locator('[data-scope="modcenter"] article');
    await modMessages.first().waitFor({state:"attached",timeout:5000});
    assert.ok(await modMessages.locator('button[title="Excluir mensagem na plataforma"]').count());
    // Only one browser is open here. Require a new JOIN and a PONG on a new socket.
    const waitForPong=async previous=>{
      for(let i=0;i<100;i++){
        if(lastTwitch&&lastTwitch!==previous&&lastTwitch.readyState===1)return lastTwitch;
        await page.waitForTimeout(100);
      }
      throw Error("Twitch did not rejoin the channel");
    };
    const initialSocket=await waitForPong(null);
    initialSocket.send(":tmi.twitch.tv RECONNECT\r\n");
    const rejoined=await waitForPong(initialSocket);
    rejoined.terminate();
    await waitForPong(rejoined);
    assert.equal(await deckMessages.count(),1);
    const other=await browser.newPage({viewport:{width:800,height:360},isMobile:true,hasTouch:true});
    other.on("pageerror",error=>{errors.push(error.message);console.error("[secondary browser page]",error.stack||error.message);});
    await other.route("https://**/*",r=>r.abort());
    await mockYoutubePreview(other);
    await installTwitchFixture(other);
    await other.goto(origin+room,{waitUntil:"domcontentloaded"});
    await other.waitForFunction(()=>document.querySelector("#deckPreviewChannel")?.value==="yt" && !document.querySelector("#studioModCenterPreviewHost iframe"));
    assert.equal(await other.locator('[data-scope="deck"] article').count(),1);
    assert.match(await other.locator('[data-scope="deck"] article').textContent(),/Mensagem tw/);
    for(const [width,height] of [[800,360],[360,800],[320,568],[568,320],[412,915],[915,412]]){
      await other.setViewportSize({width,height});
      for(const theme of ["light","dark"]){
        await other.evaluate(theme=>{
          if(document.documentElement.dataset.studioTheme!==theme)document.getElementById("studioThemeToggle").click();
        },theme);
        for(const id of ["overview","scenes","overlays","audio","clips","modcenter","links","settings","tutorials","about"]){
          const layout=await other.evaluate(async id=>{
            document.querySelector('#studioMenuDrawer [data-page="'+id+'"]').click();
            await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
            const page=document.getElementById("page-"+id);
            return {theme:document.documentElement.dataset.studioTheme,active:!page.classList.contains("hidden"),width:page.getBoundingClientRect().width,overflow:document.documentElement.scrollWidth-innerWidth};
          },id);
          assert.equal(layout.theme,theme);
          assert.ok(layout.active&&layout.width>0&&layout.overflow<=1,JSON.stringify({id,width,layout}));
        }
      }
    }
    for(const id of ["nativeCameraDevice","layerType","layerValue","layerScene","layerX","layerY","layerW","layerH","assetFile"]){
      const control=other.locator("#"+id);
      assert.ok(await control.evaluate(el=>Array.from(el.labels||[]).some(l=>l.textContent.trim())),id);
    }
    await other.evaluate(()=>window.dispatchEvent(new Event("pageshow")));
    await other.waitForFunction(()=>document.querySelector("#deckPreviewChannel")?.value==="yt" && !document.querySelector("#studioModCenterPreviewHost iframe"));
    await other.locator('#studioMenuDrawer [data-page="scenes"]').evaluate(el=>el.click());
    for(const id of ["layerValue","layerX","layerY","layerW","layerH"]){
      const field=other.locator("#"+id);
      await other.locator('label[for="'+id+'"]').tap();
      assert.ok(await field.evaluate(el=>document.activeElement===el),id);
    }
    await other.locator('#studioMenuDrawer [data-page="overlays"]').evaluate(el=>el.click());
    await other.evaluate(()=>{
      const devices=navigator.mediaDevices;
      const original=devices.getUserMedia.bind(devices);
      devices.getUserMedia=async constraints=>{
        const stream=await original(constraints);
        if(constraints.video)window.lastCameraTrack=stream.getVideoTracks()[0];
        return stream;
      };
    });
    await other.locator("#refreshNativeCameras").click();
    await other.waitForFunction(()=>window.lastCameraTrack?.readyState==="ended");
    await other.close();
    await require("./secondary.cjs")(browser,origin);
    await hamburger.click();
    await mod.click();
    await submenu.locator('[data-mod-view="about"]').click();
    await page.locator('#page-modcenter [data-mod-panel="about"]').waitFor();
    await hamburger.click();
    assert.ok(await submenu.isHidden());
    await page.locator('#studioMenuDrawer [data-page="tutorials"]').click();
    const topics=page.locator("#page-tutorials details");
    assert.equal(await topics.count(),15);
    const helpSearch=page.getByRole("searchbox",{name:"Buscar na Central de Ajuda"});
    await helpSearch.fill("gif 50 mib");
    assert.equal(await page.locator("#page-tutorials details:visible").count(),1);
    assert.match(await page.locator("#page-tutorials details:visible").textContent(),/50 MiB/);
    await helpSearch.fill("audio");
    assert.ok(await page.locator("#page-tutorials details:visible").count()>=2);
    await helpSearch.fill("inexistente xyz");
    assert.equal(await page.locator("#page-tutorials details:visible").count(),0);
    assert.match(await page.locator(".studio-help-count").textContent(),/Nenhum guia/);
    await page.getByRole("button",{name:"Limpar busca"}).click();
    assert.equal(await page.locator("#page-tutorials details:visible").count(),15);
    assert.equal(await helpSearch.inputValue(),"");

    for(const topic of await topics.all()){
      await topic.locator("summary").click();
      assert.ok(await topic.locator("ol").isVisible());
      await topic.locator("summary").click();
    }
    await hamburger.click();
    await page.locator('#studioMenuDrawer [data-page="audio"]').click();
    for(const id of ["micExternal","micDevice","refreshMicDevices","micNoiseSuppression","micEchoCancellation","micGain","micStart","micMute","micStop","micMeter"]){
      const control=page.locator("#page-audio #"+id);
      assert.equal(await control.count(),1,id);
      if(id!=="micMeter")assert.ok(await control.isVisible(),id);
    }
    await page.locator("#page-audio #micStart").click();
    await page.waitForFunction(()=>!document.getElementById("micMute").disabled);
    const compressor=page.locator("#page-audio #micCompressor");
    const limiter=page.locator("#page-audio #micLimiter");
    assert.ok(await limiter.isChecked());
    assert.ok(!await compressor.isChecked());
    await compressor.check();
    await limiter.uncheck();
    await limiter.check();
    assert.ok(await page.locator("#micMute").isEnabled());
    assert.equal(await page.locator("#micStart").innerText(),"DESATIVAR MIC");
    await page.locator("#micMute").click();
    await page.locator("#micStart").click();
    await page.locator("#micStart").click();
    await page.waitForFunction(()=>!document.getElementById("micMute").disabled);
    assert.equal(await page.locator("#micMute").innerText(),"DESMUTAR");
    assert.match(await page.locator("#micStatus").textContent(),/MUTADO/);
    await hamburger.click();
    await page.locator('#studioMenuDrawer [data-page="overview"]').click();
    await page.locator("#productionOpenDeck").click();
    await page.locator("#chatDeckView").waitFor();
    assert.equal(await page.locator("#chatDeckView #micMute").innerText(),"DESMUTAR");
    await page.locator("#micMute").click();
    const deckPreview=page.locator("#studioModCenterPreviewHost");
    await deckPreview.locator('iframe[src*="youtube.com/embed/test_video?autoplay=1&mute=1"]').waitFor();
    await deckPreview.locator("summary").click();
    await deckPreview.locator('button[data-platform="twitch"]').click();
    await deckPreview.locator('iframe[src*="player.twitch.tv"][src*="autoplay=true"]').waitFor();
    await require("./deck-twitch.cjs").check(page);
    await deckPreview.locator("summary").click();
    await deckPreview.getByRole("button",{name:"Ver miniatura",exact:true}).click();
    await page.waitForFunction(()=>document.querySelector("#studioModCenterPreviewHost img")?.naturalWidth>0 &&
      !document.querySelector("#studioModCenterPreviewHost iframe"));
    assert.equal(await deckMessages.count(),1);
    assert.match(await deckMessages.first().textContent(),/Mensagem tw/);
    await page.waitForFunction(()=>!document.getElementById("micMute").disabled);
    for(const [width,height] of [[360,800],[800,360],[412,915],[915,412]]){
      await page.setViewportSize({width,height});
      await page.locator("#micMute").click();
      assert.equal(await page.locator("#micMute").innerText(),"DESMUTAR");
      await page.locator("#micMute").click();
      assert.equal(await page.locator("#micMute").innerText(),"MUTAR");
      assert.equal(await page.locator("#micGainValue").textContent(),await page.locator("#micGain").inputValue()+"%");
      await page.waitForTimeout(500);
      await page.screenshot({path:"mobile-"+width+".png"});
      const result=await page.evaluate(()=>{
        const rect=id=>document.getElementById(id).getBoundingClientRect();
        const a=rect("micMute"),b=rect("micGain");
        for(const id of ["micStart","micMute","micGain","micMeter"]){
          const box=id==='micMeter'?document.getElementById(id).parentElement.getBoundingClientRect():rect(id);
          if(!box.width||!box.height||box.left<0||box.right>innerWidth+1||box.bottom>innerHeight+1)throw Error("Offscreen: "+id);
        }
        if(!document.querySelector("#studioMixerPane #micStart")||!document.querySelector("#deckMicKeys #micMute")||
          ["micStop","micStatus","micLowCut"].some(id=>rect(id).height>0)||
          document.querySelector("#studioMixerPane #micSettingsButton")||
          document.getElementById("micStart").closest(".audio-control").scrollHeight>document.getElementById("micStart").closest(".audio-control").clientHeight+1)throw Error("Deck microphone placement");
        for(const id of ["micStart","micMute","micGain","micSettingsButton"]){
          const box=rect(id);
          if(document.elementFromPoint(box.x+box.width/2,box.y+box.height/2)?.id!==id)throw Error("Blocked control: "+id);
        }
        for(const id of ["micStart","micMute"]){
          const key=document.getElementById(id),text=key.firstChild;
          for(const match of text.textContent.matchAll(/\S+/g)){
            const range=document.createRange();
            range.setStart(text,match.index);
            range.setEnd(text,match.index+match[0].length);
            if(range.getClientRects().length>1)throw Error("Split microphone label: "+id);
          }
          if(key.scrollWidth>key.clientWidth+1)throw Error("Overflowing microphone label: "+id);
        }
        const overlap=a.left<b.right&&a.right>b.left&&a.top<b.bottom&&a.bottom>b.top;
        const x=a.left+a.width/2,y=a.top+a.height/2;
        return {gainVisible:b.width>0&&b.height>0&&b.bottom<=innerHeight,overlap,visible:a.width>0&&a.height>0&&x>=0&&y>=0&&x<innerWidth&&y<innerHeight,
          scroll:document.documentElement.scrollWidth,viewport:innerWidth,composer:!!document.querySelector("#chatDeckView textarea,#chatDeckView input[type=text]")};
      });
      console.log(width,result);
      if(!result.gainVisible||result.overlap||!result.visible||result.composer||result.scroll>result.viewport+1)errors.push("Deck layout "+width);
    }
    await page.locator("#micSettingsButton").click();
    await page.locator("#micSettings").waitFor();
    assert.ok(await page.locator("#micSettings #micCompressor").isChecked());
    assert.ok(await page.locator("#micSettings #micLimiter").isChecked());
    await page.locator("#micNoiseSuppression").uncheck();
    assert.ok(await page.locator("#micMute").isDisabled());
    await page.locator("#micExternal").check();
    assert.equal(await page.locator("#micGain").inputValue(),"100");
    assert.equal(await page.locator("#micDevice").inputValue(),"");
    await page.locator("#micSettings form button").click();
    await page.locator("#micStart").click();
    await page.locator("#micSettings").waitFor();
    assert.ok(await page.locator("#micMute").isDisabled());
    assert.ok(twitchPongs>0,"Twitch fixture must receive at least one PONG through a native WebSocket");
    assert.deepEqual(errors,[]);
  }catch(error){console.error(error);process.exitCode=1;}
  finally{await browser?.close();server.close();server.closeAllConnections();}
});
new WebSocketServer({server}).on("connection",(socket,request)=>{
  if(request.url==="/mock-twitch"){
    let pingSent=false;
    socket.on("message",raw=>{
      const message=String(raw);
      if(!pingSent&&message.startsWith("JOIN ")&&socket.readyState===1){
        pingSent=true;
        socket.send("PING :studio-test\r\n");
      }else if(message.trim()==="PONG :studio-test"){twitchPongs++;lastTwitch=socket;}
    });
    return;
  }
  socket.send(JSON.stringify({type:"state",state}));
});
