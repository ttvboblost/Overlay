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
const {renderStudioDocument}=require("../../server/studio-console");
let polls=0,command=null,destinationReads=0;
let dualFixture=false, multiFixture=false;
let recState="unknown", recStop=0, recViews=0;
const jpeg="/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAAJABADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDmaKKK+pPHP//Z";
const session={ok:true,sessionId:"fixture_session",state:"live",live:true,muted:false,audioPeak:37};
const app=express();app.use(express.json());
app.get("/studio/:room",(req,res)=>res.type("html").send(req.params.room==="pilot_room"?
  renderStudioDocument(html,{consoleEnabled:true,activeLive:true,recordingFacecam:req.query.facecam==="1"}):html));
app.get("/output/:room",(_,res)=>res.type("html").send(html.replace("</head>",'<script>window.__BOB_LOST_OUTPUT_BOOT__='+JSON.stringify(state)+'</script></head>')));
const testProfileId="11111111-1111-4111-8111-111111111111";
app.get("/api/live/destinations",(_,res)=>{destinationReads++;res.json({
  savedRtmpProfiles:true,...(multiFixture?{multiTargets:4}:{}),
  destinations:[{id:"custom",name:"RTMPS de teste",ready:true,auto:false,keyMasked:"••••1234"},...((dualFixture||multiFixture)?[
    {id:"youtube",name:"YouTube",ready:true,auto:true,hint:"Conectado"},
    {id:"twitch",name:"Twitch",ready:true,automaticReady:true,auto:false,ingestUrl:"rtmps://live.twitch.tv/app"},
    {id:"youtube+twitch",name:"YouTube + Twitch",ready:true,auto:true,hint:"Duas plataformas"}
  ]:[])],
  presets:[{id:testProfileId,name:"Destino salvo",ready:true,keyMasked:"••••5678",ingestUrl:"rtmps://fixture.invalid/live"}],
});});
app.get("/api/live/status",(_,res)=>{polls++;res.json({...session,command});});
app.post("/api/live/command",(req,res)=>{assert.equal(req.body.sessionId,session.sessionId);command={...req.body,status:"pending"};res.status(202).json({ok:true,command});});
app.get("/api/live/recording/status",(req,res)=>{
  if(req.query.preview==="1")recViews++;
  res.json({state:recState,id:"remote_record_fixture",...(recState==="recording"&&req.query.preview==="1"?{frame:jpeg}:{})});
});
app.post("/api/live/recording/stop",(req,res)=>{
  assert.equal(req.body.id,"remote_record_fixture");recStop++;recState="stopping";res.status(202).json({ok:true});
});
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
    const home=page.locator(".bl-home [data-quick=live]");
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
    await page.locator("#zipMenuButton").tap();
    await page.locator('#zipMenuDrawer [data-page="overview"]').tap();
    assert.equal(await preview.locator(".studio-preview-layer").count(),0);
    assert.equal(await page.evaluate(()=>window.unexpectedCapture),0);
    recState="recording";
    await page.locator("#zipMenuButton").tap();
    await page.locator('#zipMenuDrawer [data-page="deck"]').tap();
    const recCard=page.locator('#deckLiveControls [aria-label="Gravação no outro celular"]');
    await page.locator("#studioModCenterPreviewHost summary").click();
    const recPreview=page.getByRole("group",{name:"Prévia do Deck"}).getByRole("button",{name:"Gravação",exact:true});
    await recPreview.waitFor();
    assert.equal(recViews,0);
    await page.waitForFunction(()=>document.getElementById("micMeter")?.parentElement?.getAttribute("aria-label")==="ÁUDIO DO TRANSMISSOR • 37%");
    await recPreview.click();
    const recordingImage=page.getByRole("img",{name:"Prévia sem áudio da gravação no outro celular"});
    await recordingImage.waitFor();
    await page.waitForFunction(()=>Array.from(document.images).some(img=>img.alt.startsWith("Prévia sem áudio")&&img.naturalWidth===16));
    assert.equal(await page.locator("#studioModCenterPreviewHost iframe,#studioModCenterPreviewHost video,#studioModCenterPreviewHost audio").count(),0);
    page.once("dialog",d=>d.accept());
    await page.locator("#chatDeckButtons").getByRole("button",{name:"Parar gravação",exact:true}).click();
    await recCard.getByText(/aguardando salvar/).waitFor();
    assert.equal(recStop,1);
    await recordingImage.waitFor({state:"detached"});
    recState="unknown";
    await recCard.getByText(/Sem confirmação/).waitFor();
    assert.equal(await recCard.getByText("Gravação salva no outro celular.").count(),0);
    recState="saved";
    await recCard.getByText("Gravação salva no outro celular.").waitFor();
    const output=await page.goto(origin+"/output/pilot_room");
    assert.equal(output.status(),200);
    assert.equal(await page.locator("#openNativeLive,#deckLiveControls").count(),0);
    const native=await browser.newPage({viewport:{width:360,height:780},hasTouch:true,isMobile:true,serviceWorkers:"block"});
    native.setDefaultTimeout(10000);
    native.on("pageerror",e=>errors.push(e.message));
    await native.route("**/*",route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
    await native.addInitScript(()=>{
      window.nativeStarts=[];
      window.recordStarts=[];
      window.keepWebCamera=[];
      window.facecamCalls=[];
      Object.defineProperty(document,"hasFocus",{value:()=>true});
      let listeners=new Map();
      const idle={state:"idle",source:"screen"};
      let nativeStatus=idle;
      window.Capacitor={
        isNativePlatform:()=>true, getPlatform:()=>"android",
        Plugins:{App:{addListener:async()=>({remove:async()=>{}}),getLaunchUrl:async()=>null},BobLive:{
          getCapabilities:async()=>({screenComposition:location.hash!=="#old-native",sourceVideoFilters:location.hash!=="#old-native",wiredMixerAudio:location.hash!=="#old-native",wiredMixerDetected:true,nativeScreenFacecam:true,nativeSceneCamera:new URLSearchParams(location.search).has("facecam")&&!new URLSearchParams(location.search).has("legacy"),recordingFacecamA01:true,localRecording:location.hash!=="#old-native",recordingDeck:location.hash==="#recording",multistream:location.hash==="#dual"||location.hash==="#multi",multiTargets:location.hash==="#multi"?4:undefined,savedRtmpProfiles:location.hash!=="#old-native",competitiveMode:location.hash!=="#old-native",tier:"mid",ramMb:3800,freeRamMb:600,hardware1080p30:true,recommended:"720p30",internalAudio:true,canDrawOverlays:location.hash==="#recording"}),
          requestFacecamPermission:async()=>({granted:!new URLSearchParams(location.search).has("deny")}),
          setFacecamConfig:async(options)=>{window.facecamCalls.push(options.enabled);return idle;},
          getStatus:async()=>nativeStatus,
          addListener:async(type,cb)=>{listeners.set(type,cb);return {remove:async()=>listeners.delete(type)};},
          start:async opts=>{
            window.nativeStarts.push(opts);
            nativeStatus={state:"live",source:opts.source,competitive:opts.competitive,quality:opts.quality};
            if(!window.omitNativeStartEvent)listeners.get("liveState")?.(nativeStatus);
            if(location.hash==="#multi"&&window.failNativeAfterStart){
              listeners.get("liveState")?.({state:"error",message:"Destino sintético indisponível."});
              nativeStatus=idle;
              listeners.get("liveState")?.(idle);
            }
            if(window.nativeStartDoesNothing)nativeStatus=idle;
            return {ok:true};
          },
          startRecording:async opts=>{
            window.recordStarts.push(opts);
            listeners.get("liveState")?.({state:"recording",source:opts.source,recording:true,quality:opts.quality});
          },
          stop:async()=>{nativeStatus=idle;listeners.get("liveState")?.(window.recordStarts.length?{...idle,message:"Gravação salva em Vídeos › Bob Lost Studio."}:idle);},
        }},
      };
      window.addEventListener("bls-live-release-media",e=>window.keepWebCamera.push(e.detail.keepCamera));
    });
    for(const suffix of ["?build=old#old-native","?build=new"]){
      await native.goto(origin+"/studio/pilot_room"+suffix);
      await native.locator(".bl-home [data-quick=live]").click();
      await native.locator("#blsLiveFab").click();
      const panel=native.getByRole("dialog",{name:"Transmissão ao vivo"});
      await panel.getByRole("heading",{name:"Onde você quer transmitir?"}).waitFor();
      await panel.getByRole("button",{name:/RTMPS de teste/}).waitFor();
      assert.equal(await panel.getByRole("button",{name:/Destino salvo/}).count(),suffix.includes("old-native")?0:1);
      await panel.getByText("Opções da transmissão",{exact:true}).click();
      await panel.getByText("Aparelho:",{exact:false}).waitFor();
      const toggle=panel.getByRole("checkbox",{name:/Modo competitivo/});
      assert.equal(await toggle.isVisible(),!suffix.includes("old-native"));
      if(suffix.includes("old-native")) { assert.equal(await panel.getByRole("button",{name:"Gravar",exact:true}).isVisible(),false); continue; }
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
    // The existing, installed APK may not support custom screen geometry. A
    // full-frame MediaProjection layer is equivalent to its original output;
    // requiring a new APK solely because that layer exists blocks normal live.
    for(const [viewport,geometry] of [
      [{width:320,height:592},{x:50,y:50,width:100,height:100}],
      [{width:592,height:320},{x:50,y:50,width:100,height:100}],
      [{width:320,height:592},{x:42,y:50,width:65,height:80}],
    ]){
      const screen=layer("screen","screen",geometry);
      state.layers.unshift(screen);
      await native.setViewportSize(viewport);
      try{
        await native.goto(origin+"/studio/pilot_room?build=old&screen="+viewport.width+"-"+geometry.width+"#old-native");
        await native.locator('#studioBottomNav [data-bl-nav="live"]').tap();
        await native.locator("#liveCompositionPreview").getByText("Camada visível").waitFor();
        await native.locator("#page-live #blsLiveFab").tap();
        const panel=native.getByRole("dialog",{name:"Transmissão ao vivo"});
        await panel.getByRole("button",{name:/RTMPS de teste/}).waitFor();
        await panel.getByRole("switch",{name:/Ativar overlay/}).check();
        await panel.getByRole("button",{name:"INICIAR LIVE"}).tap();
        if(geometry.width===100){
          await panel.getByRole("button",{name:"ENCERRAR LIVE"}).waitFor();
          assert.equal(await native.evaluate(()=>window.nativeStarts.length),1);
          const start=await native.evaluate(()=>window.nativeStarts[0]);
          assert.equal(start.source,"screen");
          assert.match(start.overlayUrl,/\/output\/pilot_room\?native=1$/);
          await panel.getByRole("button",{name:"ENCERRAR LIVE"}).tap();
        }else{
          const error=panel.getByText(/Atualize o APK para redimensionar a captura de tela/);
          await error.waitFor();
          const visibleError=await error.evaluate(node=>{const rect=node.getBoundingClientRect();return rect.top>=0&&rect.bottom<=innerHeight;});
          assert.equal(visibleError,true,"Start failure must be visible on screen, not above the scrolled picker.");
          assert.equal(await native.evaluate(()=>window.nativeStarts.length),0);
        }
      }finally{state.layers.shift();}
    }
    // Old APKs must permit neutral filters, reject a real effect before starting,
    // and capable clients must send the native requirement with the start.
    for(const [profile,hash,allowed] of [
      ["natural","#old-native",true],["youcut","#old-native",false],["youcut","#filter-native",true]
    ]){
      const model=require("../../public/source-video-filters");
      state.layers.unshift(layer("screen","screen",{x:50,y:50,width:100,height:100,videoFilters:model.preset(profile)}));
      try{
        await native.setViewportSize({width:360,height:780});
        await native.goto(origin+"/studio/pilot_room?filter="+profile+"&cap="+hash.slice(1)+hash);
        await native.locator('#studioBottomNav [data-bl-nav="live"]').tap();
        await native.locator("#page-live #blsLiveFab").tap();
        const panel=native.getByRole("dialog",{name:"Transmissão ao vivo"});
        await panel.getByRole("button",{name:/RTMPS de teste/}).waitFor();
        await panel.getByRole("switch",{name:/Ativar overlay/}).check();
        await panel.getByRole("button",{name:"INICIAR LIVE"}).tap();
        if(allowed){
          await panel.getByRole("button",{name:"ENCERRAR LIVE"}).waitFor();
          assert.equal(await native.evaluate(()=>window.nativeStarts[0].requireSourceFilters),profile!=="natural");
          await panel.getByRole("button",{name:"ENCERRAR LIVE"}).tap();
        }else{
          await panel.getByText(/Atualize o APK para usar filtros de vídeo/).waitFor();
          assert.equal(await native.evaluate(()=>window.nativeStarts.length),0);
        }
      }finally{state.layers.shift();}
    }
    await native.setViewportSize({width:360,height:780});
    dualFixture=true;
    await native.goto(origin+"/studio/pilot_room?build=dual#dual");
    await native.locator(".bl-home [data-quick=live]").click();
    await native.locator("#blsLiveFab").click();
    const dualPanel=native.getByRole("dialog",{name:"Transmissão ao vivo"});
    const youtubeCard=dualPanel.locator('[data-destination="youtube"]');
    const twitchCard=dualPanel.locator('[data-destination="twitch"]');
    await youtubeCard.waitFor();
    await youtubeCard.click();
    await twitchCard.click();
    assert.equal(await youtubeCard.getAttribute("aria-pressed"),"true");
    assert.equal(await twitchCard.getAttribute("aria-pressed"),"true");
    await dualPanel.getByRole("button",{name:"INICIAR LIVE"}).click();
    await dualPanel.getByRole("button",{name:"ENCERRAR LIVE"}).waitFor();
    const dualStart=await native.evaluate(()=>window.nativeStarts[0]);
    assert.equal(dualStart.destination,"youtube+twitch");
    assert.equal(Object.hasOwn(dualStart,"streamKey"),false);
    await dualPanel.getByRole("button",{name:"ENCERRAR LIVE"}).click();
    dualFixture=false;
    // Newer native multi-destination capability must reach the same start
    // bridge via the actual bottom navigation. Preserve errors emitted by the
    // native engine before it publishes the final idle state.
    multiFixture=true;
    await native.goto(origin+"/studio/pilot_room?build=multi#multi");
    await native.locator('#studioBottomNav [data-bl-nav="live"]').tap();
    await native.locator("#page-live #blsLiveFab").tap();
    const multiPanel=native.getByRole("dialog",{name:"Transmissão ao vivo"});
    const multiCards=multiPanel.locator('.dst-card');
    await multiCards.first().waitFor();
    for(const card of await multiCards.all()){
      const id=await card.getAttribute("data-destination");
      const shouldSelect=["twitch","youtube"].includes(id);
      if((await card.getAttribute("aria-pressed")==="true")!==shouldSelect)await card.click();
    }
    await multiPanel.getByRole("button",{name:"INICIAR LIVE"}).tap();
    await multiPanel.getByRole("button",{name:"ENCERRAR LIVE"}).waitFor();
    const multiStart=await native.evaluate(()=>window.nativeStarts[0]);
    assert.equal(multiStart.destination,"multi");
    assert.deepEqual([...multiStart.targets].sort(),["twitch","youtube"]);
    await multiPanel.getByRole("button",{name:"ENCERRAR LIVE"}).tap();
    await native.evaluate(()=>window.failNativeAfterStart=true);
    await multiPanel.getByRole("button",{name:"INICIAR LIVE"}).tap();
    await multiPanel.getByText("Destino sintético indisponível.",{exact:true}).waitFor();
    assert.equal(await multiPanel.getByRole("button",{name:"INICIAR LIVE"}).isVisible(),true);
    await native.evaluate(()=>{window.failNativeAfterStart=false;window.omitNativeStartEvent=true;});
    await multiPanel.getByRole("button",{name:"INICIAR LIVE"}).tap();
    await multiPanel.getByRole("button",{name:"ENCERRAR LIVE"}).waitFor();
    assert.equal(await native.evaluate(()=>window.nativeStarts.length),3,"Status recovery must not start a second live.");
    await multiPanel.getByRole("button",{name:"ENCERRAR LIVE"}).tap();
    await native.evaluate(()=>window.failNativeAfterStart=true);
    await multiPanel.getByRole("button",{name:"INICIAR LIVE"}).tap();
    await multiPanel.getByText("Destino sintético indisponível.",{exact:true}).waitFor();
    assert.equal(await native.evaluate(()=>window.nativeStarts.length),4);
    await native.evaluate(()=>{window.failNativeAfterStart=false;window.nativeStartDoesNothing=true;});
    await multiPanel.getByRole("button",{name:"INICIAR LIVE"}).tap();
    await multiPanel.getByText(/O Android não confirmou o início da live/).waitFor();
    assert.equal(await native.evaluate(()=>window.nativeStarts.length),5);
    multiFixture=false;
    await native.goto(origin+"/studio/pilot_room?build=recording#recording");
    await native.locator("#zipMenuButton").click();
    await native.locator("#zipMenuDrawer").getByRole("button",{name:/Transmissão e gravação/}).click();
    await native.getByRole("heading",{name:"Transmita ou grave",exact:true}).waitFor();
    await native.locator("#zipMenuDrawer").waitFor({state:"hidden"});
    await native.locator("#page-live #blsLiveFab").waitFor();
    await native.locator("#page-live #blsRecordFab").waitFor();
    const readsBeforeRecording=destinationReads;
    await native.locator("#blsRecordFab").click();
    const recorder=native.getByRole("dialog",{name:"Gravar no celular"});
    await recorder.getByRole("button",{name:"Gravar",pressed:true,exact:true}).waitFor();
    assert.equal(await recorder.getByLabel("Destino",{exact:true}).isVisible(),false);
    await recorder.getByLabel("Áudio").selectOption("v8+internal");
    await recorder.getByText("Entrada P2 detectada.",{exact:false}).waitFor();
    await recorder.getByRole("checkbox",{name:/Permitir prévia e controle pelo Deck/}).check();
    await recorder.getByRole("button",{name:"INICIAR GRAVAÇÃO",exact:true}).tap();
    await recorder.getByRole("button",{name:"PARAR GRAVAÇÃO",exact:true}).waitFor();
    const recorded=await native.evaluate(()=>({record:window.recordStarts,streams:window.nativeStarts}));
    assert.equal(destinationReads,readsBeforeRecording,"Entering and starting recording must not request live destinations");
    assert.equal(recorded.streams.length,0);
    assert.equal(recorded.record.length,1);
    assert.match(recorded.record[0].overlayUrl,/\/output\/pilot_room\?native=1$/);
    assert.equal(recorded.record[0].audio,"v8+internal");
    assert.equal(recorded.record[0].recordingDeck,true);
    assert.equal(Object.hasOwn(recorded.record[0],"destination"),false);
    await recorder.getByRole("button",{name:"PARAR GRAVAÇÃO",exact:true}).tap();
    await recorder.getByText("Gravação salva em Vídeos › Bob Lost Studio.",{exact:true}).waitFor();

    for(const source of ["g42","a01","g42-denied","g42-legacy"]){
      await native.goto(origin+"/studio/pilot_room?facecam=1&case="+source+(source.endsWith("denied")?"&deny=1":source.endsWith("legacy")?"&legacy=1":"")+"#recording");
      await native.locator("#zipMenuButton").click();
      await native.locator('#zipMenuDrawer [data-page="live"]').click();
      await native.locator("#blsRecordFab").click();
      const capture=native.getByRole("dialog",{name:"Gravar no celular"});
      await capture.getByLabel("Facecam da gravação").selectOption(source==="a01"?"a01":"g42");
      await capture.getByRole("button",{name:"INICIAR GRAVAÇÃO",exact:true}).tap();
      if(source.endsWith("denied")||source.endsWith("legacy")){
        await capture.getByText(source.endsWith("legacy")?/Atualize o APK para usar a câmera deste celular na cena/:/Permita a câmera neste aparelho/).waitFor();
        assert.deepEqual(await native.evaluate(()=>[window.recordStarts.length,window.facecamCalls.length]),[0,0]);
        continue;
      }
      await capture.getByRole("button",{name:"PARAR GRAVAÇÃO",exact:true}).waitFor();
      const offer=await native.evaluate(()=>({options:window.recordStarts[0],facecam:window.facecamCalls,web:window.keepWebCamera}));
      assert.deepEqual(offer.facecam,[source==="g42"]);
      assert.equal(offer.options.recordingFacecamA01,source==="a01"?true:undefined);
      assert.equal(offer.options.recordingDeck,false);
      assert.equal(offer.web[0],false);
      assert.equal(new URL(offer.options.overlayUrl).searchParams.get("facecam"),source);
      assert.equal(new URL(offer.options.overlayUrl).searchParams.get("hideCamera"),source==="g42"?"1":null);
      assert.equal(new URL(offer.options.overlayUrl).searchParams.get("sceneCamera"),source==="g42"?"1":null);
    }
    await native.close();
    assert.deepEqual(errors,[]);
    console.log("PASS mobile Studio: off parity; pilot home, silent preview, mute acknowledgement; competitive 480p, fullscreen legacy and custom geometry; compact bottom Live Stream; multistream and lost native event recovery; visible start errors; normal live, recording, and Web Source");
  }finally{
    await browser.close();
    for(const ws of wss.clients)ws.terminate();
    wss.close();
    server.close();
  }
})().catch(err=>{console.error(err);process.exitCode=1;});
