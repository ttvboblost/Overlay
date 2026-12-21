"use strict";
const { chromium } = require("playwright-core");
const assert = require("node:assert/strict");
const { EventEmitter, once } = require("node:events");
const switchEvents=new EventEmitter();
const fs = require("node:fs");
const express = require("express");
const { WebSocketServer } = require("ws");
const { createServer } = require("node:http");

const sceneNames=["Início","Gameplay","Volto já","Chat","Fim de live","Câmera"];
const scenes=sceneNames.map((name,i)=>({id:"s"+i,name,orientation:"landscape"}));
const state={currentScene:"s2",scenes,deck:scenes.map(s=>s.id),settings:{},layers:[]};
const untouched=fs.readFileSync("public/index.html","utf8");
const html=untouched.replace(/<html(?=\s|>)/,'<html data-studio-skin="carbon"')
 .replace("</head>",'<link rel="stylesheet" href="/studio-carbon.css"><link rel="stylesheet" href="/studio-console-deck.css"></head>');
const person=(id,platform)=>({id,platform,provider_id:id,login:id,display_name:id});
const a=person("own","twitch"),b=person("youtubeown","youtube"),others=person("moderated","twitch");
const ownMessages=[
 {provider_message_id:"1",author_name:"BiaPlay",content:"A cena mudou certinho.",received_at:"2026-12-21T05:14:00.000Z",platform:"twitch"},
 {provider_message_id:"2",author_name:"Rafa",content:"Tudo certo com o áudio.",received_at:"2026-12-21T05:15:00.000Z",platform:"twitch"},
 {provider_message_id:"3",author_name:"Duda",content:"Bora pro jogo!",received_at:"2026-12-21T05:16:00.000Z",platform:"twitch"},
];
let clipRequests=0,command=null,switches=[],unexpectedRequests=[];
const app=express();app.use(express.json());
app.get("/studio/:room",(req,res)=>res.type("html").send(req.query.legacy?untouched:
  req.params.room==="pilot_room"?html.replace("</head>",'<meta name="bls-studio-native-live" content="1"></head>'):html));
app.get("/output/:room",(_,res)=>res.type("html").send(untouched.replace("</head>",'<script>window.__BOB_LOST_OUTPUT_BOOT__='+JSON.stringify(state)+'</script></head>')));
app.get("/api/mod-center/channels",(_,res)=>res.json({channels:[a,b,others]}));
app.get("/api/mod-center/channels/owned",(_,res)=>res.json({scope:"fixture-user",channels:[a,b],deck:{preview:a.id,chat:[a.id],time:true,revision:1}}));
app.get("/api/mod-center/chat/messages",(req,res)=>res.json({messages:req.query.channelId==="own"?ownMessages:
 req.query.channelId==="moderated"?[{...ownMessages[0],provider_message_id:"a",author_name:"Canal Alheio"}]:[]}));
app.get("/api/mod-center/live",(_,res)=>res.json({status:"offline"}));
app.get("/api/mod-center/chat/poll",(_,res)=>res.json({live:false,messages:[],pollingIntervalMillis:5000}));
app.post("/api/clip",(_,res)=>{clipRequests++;res.json({ok:true,clipUrl:"https://fixture.invalid/clip"});});
const session={ok:true,sessionId:"fixture_session",state:"live",live:true,muted:false};
app.get("/api/live/status",(_,res)=>res.json({...session,command}));
app.post("/api/live/command",(req,res)=>{assert.equal(req.body.sessionId,session.sessionId);command={...req.body,status:"pending"};res.status(202).json({ok:true,command});});
app.use("/api",(_req,res)=>res.json({authenticated:true,user:{role:"user"},state,connections:[],channels:[],messages:[]}));
app.use(express.static("public"));
const server=createServer(app);
const wss=new WebSocketServer({server});
wss.on("connection", ws=>{
 ws.send(JSON.stringify({type:"state",state}));
 ws.on("message",raw=>{
  const msg=JSON.parse(raw);
  if(msg.type==="scene-switch"){switches.push(msg.nextSceneId);switchEvents.emit("scene-switch",msg.nextSceneId);}
 });
});
(async()=>{
  server.listen(0,"127.0.0.1");
  await once(server,"listening");
  const origin="http://127.0.0.1:"+server.address().port;
  const browser=await chromium.launch({...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{channel:"chrome"}),args:["--no-sandbox"]});
  const test=async({width,height,pilot=false,mobile=false,legacy=false})=>{
    const page=await browser.newPage({viewport:{width,height},hasTouch:mobile,isMobile:mobile,serviceWorkers:"block"});
    const errors=[];
    page.setDefaultTimeout(8000);
    page.on("pageerror",err=>errors.push(err.message));
    await page.route("**/*",route=>{
      const req=new URL(route.request().url());
      if(req.origin!==origin){unexpectedRequests.push(req.href);return route.abort();}
      return route.continue();
    });
    await page.goto(origin+"/studio/"+(pilot?"pilot_room":"normal_room")+(legacy?"?legacy=1":""));
    await page.locator("#studioHamburgerButton").click();
    await page.locator('#studioMenuDrawer [data-page="deck"]').click();
    const deck=page.locator("#chatDeckView");
    await deck.waitFor();
    await deck.getByText("BiaPlay",{exact:true}).waitFor();
    assert.equal(await deck.getByText("Canal Alheio",{exact:true}).count(),0);
    assert.equal(await deck.locator("[data-mod-chat-form],[data-mod-chat-send],[data-mod-chat-input]").count(),0);
    if(legacy){
      assert.equal(await deck.getByRole("heading",{name:"STREAM DECK"}).count(),1);
      assert.equal(await deck.locator("[data-scene-icon]").count(),0);
    }else{
      const measures=await deck.evaluate(el=>{
        const elStyle=getComputedStyle(el);
        const box=(selector)=>{
          const {x,y,width,height}=el.querySelector(selector).getBoundingClientRect();return {x,y,width,height};
        };
        return {
          areas:elStyle.gridTemplateAreas, rows:elStyle.gridTemplateRows,
          preview:box(".studio-preview-pane"),deck:box(".chatdeck-pane:has(#chatDeckButtons)"),chat:box(".studio-main-chat-pane"),mixer:box("#studioMixerPane"),scroll:[el.clientWidth,el.scrollWidth],
          keyBg:getComputedStyle(el.querySelector(".chatdeck-key.active")).backgroundColor,
          keyFx:getComputedStyle(el.querySelector(".chatdeck-key.active")).boxShadow,
        };
      });
      const {preview,deck:keys,chat,mixer}=measures;
      assert.deepEqual(measures.scroll,[width,width],JSON.stringify(measures));
      if(width>=760){
        assert.ok(preview.x<keys.x&&keys.x<chat.x&&preview.y===keys.y&&keys.y===chat.y,JSON.stringify(measures));
        assert.ok(mixer.y>=preview.y+preview.height&&mixer.width>=preview.width+keys.width+chat.width-2,JSON.stringify(measures));
      }else {
        assert.ok(preview.y<keys.y&&keys.y<chat.y&&chat.y<mixer.y,JSON.stringify(measures));
        assert.ok(preview.x===keys.x&&keys.x===chat.x&&chat.x===mixer.x,JSON.stringify(measures));
      }
      assert.equal(measures.keyBg,"rgb(198, 248, 9)");
      assert.equal(measures.keyFx,"none");
      assert.equal(await deck.getByRole("button",{name:"Volto já",exact:true}).getAttribute("aria-pressed"),"true");
      await deck.locator("#studioModCenterPreviewHost").getByRole("button",{name:"YouTube",exact:true}).click();
      await deck.locator("#studioModCenterPreviewHost").getByText(/youtubeown.*OFFLINE/i).waitFor();
      if(process.env.CARBON_DECK_SCREENSHOTS==="1")await page.screenshot({path:"/tmp/carbon-deck-"+width+".png"});
    }
    if(!legacy){
      // The HTTP startup can render the Deck before its socket has opened.
      await page.waitForFunction(()=>document.getElementById("connection")?.textContent?.startsWith("Conectado"));
      const [receipt]=await Promise.all([
        once(switchEvents,"scene-switch",{signal:AbortSignal.timeout(7000)}),
        deck.locator("#chatDeckButtons").getByRole("button",{name:"Gameplay",exact:true}).click(),
      ]);
      assert.deepEqual(receipt,["s1"]);
      assert.equal(await deck.getByRole("button",{name:"Gameplay",exact:true}).getAttribute("aria-pressed"),"true");
    }
    await deck.locator("#chatDeckButtons .clip").click();
    if(!legacy)await deck.getByRole("link",{name:"Abrir clip"}).waitFor();
    if(!legacy){
      await deck.locator("#micSettingsButton").click();
      const input=page.locator("dialog#micSettings");
      await input.waitFor();
      await input.getByRole("button",{name:/fechar/i}).click();
      await input.waitFor({state:"hidden"});
      const gain=deck.locator("#micGain");
      await gain.focus();
      await gain.press("ArrowRight");
      assert.match(await deck.locator("#micGainValue").textContent(),/%$/);
      await deck.locator("#micStart").waitFor();
      await deck.locator("#micMute").waitFor();
      if(pilot){
        const mute=deck.locator("#deckLiveControls").getByRole("button",{name:"Mutar mic do transmissor",exact:true});
        await mute.click();
        await deck.locator("#deckLiveControls").getByText(/Comando enviado/).waitFor();
        assert.equal(command.kind,"mute");
      }
      await deck.getByRole("button",{name:"Abrir controles do chat"}).click();
      await deck.waitFor({state:"hidden"});
      await page.locator("#page-modcenter").waitFor();
    }
    assert.deepEqual(errors,[]);
    await page.close();
  };
  try{
    await test({width:1280,height:850});
    await test({width:800,height:360,pilot:true,mobile:true});
    await test({width:650,height:360,mobile:true});
    await test({width:360,height:760,mobile:true});
    await test({width:1280,height:850,legacy:true});
    assert.deepEqual(switches,["s1","s1","s1","s1"]);
    assert.equal(clipRequests,5);
    const page=await browser.newPage({serviceWorkers:"block"});
    await page.goto(origin+"/output/fixture");
    await page.waitForFunction(()=>document.documentElement.classList.contains("output-mode"));
    await page.waitForFunction(()=>getComputedStyle(document.body).backgroundColor==="rgba(0, 0, 0, 0)");
    const output=await page.evaluate(()=>[document.documentElement.dataset.studioSkin,getComputedStyle(document.body).backgroundColor,Array.from(document.styleSheets).some(sheet=>sheet.href?.endsWith("studio-console-deck.css"))]);
    assert.deepEqual(output,[undefined,"rgba(0, 0, 0, 0)",false]);
    console.log("PASS real Studio menu: Carbon Deck landscape 1280/800, stacked 650/360, owned chat, channel switch, scene command, Clips, mic input/gain, pilot remote mute, Mod Center, legacy fallback and transparent output.");
  }finally{
    await browser.close();
    for(const ws of wss.clients)ws.terminate();
    wss.close();server.close();
  }
})().catch(err=>{console.error(err);process.exitCode=1;});
