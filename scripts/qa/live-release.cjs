"use strict";
const { chromium } = require("playwright-core");
const assert = require("node:assert/strict");
const { once } = require("node:events");
const fs = require("node:fs");
const express = require("express");
const { WebSocketServer } = require("ws");
const { createServer } = require("node:http");

const role=(name)=>({id:"scene",name,orientation:"landscape"});
const layer=(id,type,extra={})=>({id,sceneId:"scene",type,x:50,y:50,width:40,height:30,...extra});
const state={currentScene:"scene", scenes:[role("Cena sintética")], deck:["scene"],settings:{},
  layers:[layer("text","text",{text:"Camada visível"}),layer("camera","camera"),layer("widget","iframe",{src:"https://widget.invalid/"})]};
const html=fs.readFileSync("public/index.html","utf8");
let polls=0,command=null;
const session={ok:true,sessionId:"fixture_session",state:"live",live:true,muted:false};
const app=express();app.use(express.json());
app.get("/studio/:room",(req,res)=>res.type("html").send(req.params.room==="pilot_room"?
  html.replace("</head>",'<meta name="bls-studio-native-live" content="1"></head>'):html));
app.get("/output/:room",(_,res)=>res.type("html").send(html.replace("</head>",'<script>window.__BOB_LOST_OUTPUT_BOOT__='+JSON.stringify(state)+'</script></head>')));
app.get("/api/live/status",(_,res)=>{polls++;res.json({...session,command});});
app.post("/api/live/command",(req,res)=>{assert.equal(req.body.sessionId,session.sessionId);command={...req.body,status:"pending"};res.status(202).json({ok:true,command});});
app.use("/api",(_req,res)=>res.json({authenticated:true,user:{role:"user"},state,connections:[],channels:[],messages:[]}));
app.use(express.static("public"));
const server=createServer(app);
const wss=new WebSocketServer({server});
wss.on("connection", ws=>ws.send(JSON.stringify({type:"state",state})));
(async()=>{
  server.listen(0,"127.0.0.1");
  await once(server,"listening");
  const origin="http://127.0.0.1:"+server.address().port;
  const browser=await chromium.launch({...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{channel:"chrome"}),args:["--no-sandbox"]});
  try{
    const page=await browser.newPage({viewport:{width:360,height:780},hasTouch:true,isMobile:true,serviceWorkers:"block"});
    page.setDefaultTimeout(10000);
    const errors=[];
    page.on("pageerror",e=>errors.push(e.message));
    await page.route("**/*",route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
    await page.addInitScript(()=>{
      window.unexpectedCapture=0;
      if(navigator.mediaDevices)navigator.mediaDevices.getUserMedia=()=>{window.unexpectedCapture++;return Promise.reject(new Error("Capture not allowed in fixture"));};
    });
    await page.goto(origin+"/studio/normal_room");
    await page.locator("#dashboardPages").waitFor({state:"attached"});
    assert.equal(await page.locator("#openNativeLive,#page-live,#deckLiveControls").count(),0);
    assert.equal(polls,0);
    assert.equal(await page.locator('#studioMenuDrawer [data-page="deck"]').count(),1);
    assert.equal(await page.locator('#studioMenuDrawer [data-page="clips"]').count(),1);

    await page.goto(origin+"/studio/pilot_room");
    const home=page.locator("#openNativeLive");
    await home.tap();
    const preview=page.locator("#liveCompositionPreview");
    await preview.getByText("Camada visível").waitFor();
    await preview.getByText("Câmera (não capturada)").waitFor();
    await preview.getByText("Widget (não carregado)").waitFor();
    assert.equal(await preview.locator("iframe,video,audio").count(),0);
    assert.equal(await page.evaluate(()=>window.unexpectedCapture),0);
    const mute=page.locator("#liveRemoteControls").getByRole("button",{name:"Mutar mic do transmissor",exact:true});
    await mute.tap();
    await page.locator("#liveRemoteControls").getByText("Comando enviado — aguardando o transmissor").waitFor();
    assert.equal(command.kind,"mute");
    command={...command,status:"executed"};session.muted=true;
    await page.locator("#liveRemoteControls").getByRole("button",{name:"Desmutar mic do transmissor",exact:true}).waitFor();
    await page.locator("#studioHamburgerButton").tap();
    await page.locator('#studioMenuDrawer [data-page="overview"]').tap();
    assert.equal(await preview.locator(".studio-preview-layer").count(),0);
    assert.equal(await page.evaluate(()=>window.unexpectedCapture),0);
    const output=await page.goto(origin+"/output/pilot_room");
    assert.equal(output.status(),200);
    assert.equal(await page.locator("#openNativeLive,#deckLiveControls").count(),0);
    assert.deepEqual(errors,[]);
    console.log("PASS mobile Studio: off parity; pilot home, silent preview, mute acknowledgement; unchanged Web Source");
  }finally{
    await browser.close();
    for(const ws of wss.clients)ws.terminate();
    wss.close();
    server.close();
  }
})().catch(err=>{console.error(err);process.exitCode=1;});
