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
const testProfileId="11111111-1111-4111-8111-111111111111";
app.get("/api/live/destinations",(_,res)=>res.json({
  savedRtmpProfiles:true,
  destinations:[{id:"custom",name:"RTMPS de teste",ready:true,auto:false,keyMasked:"••••1234"}],
  presets:[{id:testProfileId,name:"Destino salvo",ready:true,keyMasked:"••••5678",ingestUrl:"rtmps://fixture.invalid/live"}],
}));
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
    const native=await browser.newPage({viewport:{width:360,height:780},hasTouch:true,isMobile:true,serviceWorkers:"block"});
    native.setDefaultTimeout(10000);
    await native.route("**/*",route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
    await native.addInitScript(()=>{
      window.nativeStarts=[];
      window.keepWebCamera=[];
      let listeners=new Map();
      const idle={state:"idle",source:"screen"};
      window.Capacitor={
        isNativePlatform:()=>true, getPlatform:()=>"android",
        Plugins:{BobLive:{
          getCapabilities:async()=>({competitiveMode:location.hash!=="#old-native",savedRtmpProfiles:location.hash!=="#old-native",tier:"mid",ramMb:3800,freeRamMb:600,hardware1080p30:true,recommended:"720p30",internalAudio:true,canDrawOverlays:false}),
          getStatus:async()=>idle,
          addListener:async(type,cb)=>{listeners.set(type,cb);return {remove:async()=>listeners.delete(type)};},
          start:async opts=>{
            window.nativeStarts.push(opts);
            listeners.get("liveState")?.({state:"live",source:opts.source,competitive:opts.competitive,quality:opts.quality});
          },
          stop:async()=>listeners.get("liveState")?.(idle),
        }},
      };
      window.addEventListener("bls-live-release-media",e=>window.keepWebCamera.push(e.detail.keepCamera));
    });
    for(const suffix of ["?build=old#old-native","?build=new"]){
      await native.goto(origin+"/studio/pilot_room"+suffix);
      await native.locator("#openNativeLive").click();
      await native.locator("#blsLiveFab").click();
      const panel=native.getByRole("dialog",{name:"Transmissão ao vivo"});
      await panel.getByRole("heading",{name:"Onde você quer transmitir?"}).waitFor();
      await panel.getByRole("button",{name:/RTMPS de teste/}).waitFor();
      assert.equal(await panel.getByRole("button",{name:/Destino salvo/}).count(),suffix.includes("old-native")?0:1);
      await panel.getByText("Opções da transmissão",{exact:true}).click();
      await panel.getByText("Aparelho:",{exact:false}).waitFor();
      const toggle=panel.getByRole("checkbox",{name:/Modo competitivo/});
      assert.equal(await toggle.isVisible(),!suffix.includes("old-native"));
      if(suffix.includes("old-native")) continue;
      await panel.getByLabel("Áudio").selectOption("mic+internal");
      await toggle.check();
      assert.equal(await panel.getByLabel("Qualidade").isVisible(),false);
      assert.equal(await panel.getByRole("button",{name:/Permitir overlay/}).isVisible(),false);
      await panel.getByRole("button",{name:"INICIAR LIVE"}).click();
      await panel.getByRole("button",{name:"ENCERRAR LIVE"}).waitFor();
      assert.equal(await panel.getByRole("button",{name:"TROCAR PARA CÂMERA"}).isVisible(),false);
      const lite=await native.evaluate(()=>({options:window.nativeStarts[0],keep:window.keepWebCamera[0]}));
      assert.equal(lite.options.quality,"480p");
      assert.equal(lite.options.audio,"mic+internal");
      assert.equal(lite.options.competitive,true);
      assert.equal(Object.hasOwn(lite.options,"overlayUrl"),false);
      assert.equal(lite.keep,false);
      await panel.getByRole("button",{name:"ENCERRAR LIVE"}).click();
      await toggle.uncheck();
      assert.equal(await panel.getByLabel("Qualidade").inputValue(),"720p");
      await panel.getByRole("button",{name:"INICIAR LIVE"}).click();
      await panel.getByRole("button",{name:"ENCERRAR LIVE"}).waitFor();
      const normal=await native.evaluate(()=>({options:window.nativeStarts[1],keep:window.keepWebCamera[1]}));
      assert.equal(normal.options.competitive,false);
      assert.match(normal.options.overlayUrl,/\/output\/pilot_room\?native=1$/);
      assert.equal(normal.keep,true);
      await panel.getByRole("button",{name:"ENCERRAR LIVE"}).click();
      await panel.getByRole("button",{name:/Destino salvo/}).click();
      await panel.getByRole("switch",{name:/Ativar overlay/}).uncheck();
      await panel.getByRole("button",{name:"INICIAR LIVE"}).click();
      await panel.getByRole("button",{name:"ENCERRAR LIVE"}).waitFor();
      const preset=await native.evaluate(()=>({options:window.nativeStarts[2],keep:window.keepWebCamera[2]}));
      assert.equal(preset.options.destination,"custom");
      assert.equal(preset.options.presetId,testProfileId);
      for(const key of ["streamKey","ingestUrl","overlayUrl"]) assert.equal(Object.hasOwn(preset.options,key),false);
      assert.equal(preset.keep,false);
    }
    await native.close();
    assert.deepEqual(errors,[]);
    console.log("PASS mobile Studio: off parity; pilot home, silent preview, mute acknowledgement; competitive 480p without overlay; unchanged normal live and Web Source");
  }finally{
    await browser.close();
    for(const ws of wss.clients)ws.terminate();
    wss.close();
    server.close();
  }
})().catch(err=>{console.error(err);process.exitCode=1;});
