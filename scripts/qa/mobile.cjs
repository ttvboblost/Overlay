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
    await page.goto(origin+"/icon.svg");
    await page.evaluate(async()=>{await navigator.serviceWorker.register("/sw.js");await navigator.serviceWorker.ready;});
    await page.waitForFunction(()=>navigator.serviceWorker.controller!==null);
    await page.goto(origin+room+"?tab=deck",{waitUntil:"domcontentloaded"});
    await page.locator("#productionOpenDeck").waitFor();
    assert.equal(page.url(),origin+room+"?tab=deck");
    await page.locator("#productionOpenDeck").click();
    await page.locator("#chatDeckView").waitFor();
    await page.locator("#micStart").click();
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
