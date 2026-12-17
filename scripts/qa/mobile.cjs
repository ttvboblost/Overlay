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
app.get("/api/mod-center/channels/owned",(_,res)=>res.json({channels:owned}));
app.get("/api/mod-center/channels",(_,res)=>res.json({channels:[...owned,{id:"third",platform:"youtube",provider_id:"third",display_name:"Moderado"}]}));
app.get("/api/mod-center/live",(_,res)=>res.json({status:"live",videoId:"test_video"}));
app.get("/api/mod-center/chat/messages",(req,res)=>res.json({messages:[{
  provider_message_id:"1",content:"Mensagem "+req.query.channelId,received_at:"2026-01-01T10:00:00Z"
}]}));
app.use("/api",(_,res)=>res.json({authenticated:true,user:{role:"user"},connections:[],channels:[],messages:[],state}));
app.use(express.static("public"));
const server=app.listen(0,"127.0.0.1",async()=>{
  let browser;
  try{
    const origin="http://127.0.0.1:"+server.address().port;
    browser=await chromium.launch({channel:"chrome",args:["--use-fake-device-for-media-stream","--use-fake-ui-for-media-stream"]});
    const page=await browser.newPage({viewport:{width:360,height:800},hasTouch:true,isMobile:true});
    page.setDefaultTimeout(15000);
    const errors=[];
    page.on("pageerror",e=>{errors.push(e.message);console.error(e.message);});
    page.on("framenavigated",f=>{if(f===page.mainFrame())console.log("Navigation",f.url());});
    await page.route("https://**/*",r=>r.abort());
    await page.routeWebSocket(/wss:.*chat\.twitch\.tv/,()=>{});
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
    await page.locator("#deckPreferences button").click();
    await page.waitForFunction(()=>document.querySelector("#studioModCenterPreviewHost iframe")?.src.includes("youtube.com/embed/test_video"));
    const deckMessages=page.locator('[data-scope="deck"] article');
    assert.equal(await deckMessages.count(),1);
    assert.match(await deckMessages.first().textContent(),/Mensagem tw/);
    await hamburger.click();
    await mod.click();
    await submenu.locator('[data-mod-view="about"]').click();
    await page.locator('#page-modcenter [data-mod-panel="about"]').waitFor();
    await hamburger.click();
    assert.ok(await submenu.isHidden());
    await page.locator('#studioMenuDrawer [data-page="tutorials"]').click();
    const topics=page.locator("#page-tutorials details");
    assert.equal(await topics.count(),15);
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
    await hamburger.click();
    await page.locator('#studioMenuDrawer [data-page="overview"]').click();
    await page.locator("#productionOpenDeck").click();
    await page.locator("#chatDeckView").waitFor();
    assert.equal(await page.locator("#chatDeckView #micMute").innerText(),"ATIVAR MIC");
    await page.locator("#micMute").click();
    await switchLive("#studioModCenterPreviewHost","#studioModCenterPreviewHost","twitch");
    assert.equal(await deckMessages.count(),1);
    assert.match(await deckMessages.first().textContent(),/Mensagem tw/);
    await page.waitForFunction(()=>!document.getElementById("micMute").disabled);
    for(const [width,height] of [[360,800],[800,360],[412,915],[915,412]]){
      await page.setViewportSize({width,height});
      await page.locator("#micMute").click();
      assert.equal(await page.locator("#micMute").innerText(),"ATIVAR MIC");
      await page.locator("#micMute").click();
      assert.equal(await page.locator("#micMute").innerText(),"MUTAR");
      assert.equal(await page.locator("#micGainValue").textContent(),await page.locator("#micGain").inputValue()+"%");
      await page.waitForTimeout(500);
      await page.screenshot({path:"mobile-"+width+".png"});
      const result=await page.evaluate(()=>{
        const rect=id=>document.getElementById(id).getBoundingClientRect();
        const a=rect("micMute"),b=rect("micGain");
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
    assert.deepEqual(errors,[]);
  }catch(error){console.error(error);process.exitCode=1;}
  finally{await browser?.close();server.close();server.closeAllConnections();}
});
new WebSocketServer({server}).on("connection",socket=>socket.send(JSON.stringify({type:"state",state})));
