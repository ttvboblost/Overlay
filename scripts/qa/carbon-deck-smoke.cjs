"use strict";
const { chromium } = require("playwright-core");
const assert = require("node:assert/strict");
const { EventEmitter, once } = require("node:events");
const switchEvents=new EventEmitter();
const fs = require("node:fs");
const express = require("express");
const { WebSocketServer } = require("ws");
const { createServer } = require("node:http");
const {renderStudioDocument}=require("../../server/studio-console");
const {updateDeckFacecam}=require("../../server/deck-facecam");

const sceneNames=["Início","Gameplay","Volto já","Chat","Fim de live","Câmera"];
const scenes=sceneNames.map((name,i)=>({id:"s"+i,name,orientation:"landscape"}));
const state={currentScene:"s2",scenes,deck:scenes.map(s=>s.id),settings:{},layers:[{id:"facecam",sceneId:"s1",type:"camera",visible:true}]};
const untouched=fs.readFileSync("public/index.html","utf8");
const person=(id,platform)=>({id,platform,provider_id:id,login:id,display_name:id});
const a=person("own","twitch"),b=person("youtubeown","youtube"),others=person("moderated","twitch");
const ownMessages=[
 {provider_message_id:"1",author_name:"BiaPlay",content:"A cena mudou certinho.",received_at:"2026-12-21T05:14:00.000Z",platform:"twitch"},
 {provider_message_id:"2",author_name:"Rafa",content:"Tudo certo com o áudio.",received_at:"2026-12-21T05:15:00.000Z",platform:"twitch"},
 {provider_message_id:"3",author_name:"Duda",content:"Bora pro jogo!",received_at:"2026-12-21T05:16:00.000Z",platform:"twitch"},
 ...Array.from({length:18},(_,i)=>({provider_message_id:String(10+i),author_name:"Pessoa "+i,content:"Mensagem de teste "+i,received_at:"2026-12-21T05:16:00.000Z",platform:"twitch"})),
];
let clipRequests=0,releaseClip,command=null,switches=[],unexpectedRequests=[];
const deckCommands=[];
let recordPhase="idle",previewError=false;
let kickLinked=false,kickMessages=[];
const kickChannel={...person("kick-owner","kick"),chatWrite:true};
const kickSends=[];
const app=express();app.use(express.json());
app.get("/studio/:room",(req,res)=>res.type("html").send(renderStudioDocument(untouched,{
 consoleEnabled:!req.query.legacy,activeLive:req.params.room==="pilot_room"
})));
app.get("/output/:room",(_,res)=>res.type("html").send(untouched.replace("</head>",'<script>window.__BOB_LOST_OUTPUT_BOOT__='+JSON.stringify(state)+'</script></head>')));
app.get("/api/mod-center/channels",(_,res)=>res.json({channels:kickLinked?[a,b,others,kickChannel]:[a,b,others]}));
app.get("/api/mod-center/channels/owned",(_,res)=>res.json({scope:"fixture-user",channels:kickLinked?[a,b,kickChannel]:[a,b],deck:{options:{preview:a.id,chat:[a.id],time:true},revision:1}}));
app.get("/api/mod-center/chat/messages",(req,res)=>res.json({live:req.query.channelId!=="youtubeown",streamId:"live-"+req.query.channelId,startedAt:"2026-12-21T00:00:00Z",messages:req.query.channelId==="own"?ownMessages:
 req.query.channelId==="moderated"?[{...ownMessages[0],provider_message_id:"a",author_name:"Canal Alheio"}]:req.query.channelId===kickChannel.id?kickMessages:[]}));
app.get("/api/mod-center/live",(req,res)=>previewError&&req.query.channelId==="youtubeown"?
 res.status(502).json({status:"error",message:"Não foi possível confirmar o status da plataforma. Confira a conexão e tente novamente."}):res.json(req.query.channelId===kickChannel.id?
 {status:"live",login:kickChannel.login,streamId:"live-"+kickChannel.id,startedAt:"2026-12-21T00:00:00Z"}:req.query.channelId==="youtubeown"?{status:"offline"}:{status:"live",login:req.query.channelId,streamId:"live-"+req.query.channelId,startedAt:"2026-12-21T00:00:00Z"}));
app.post("/api/mod-center/chat/send",(req,res)=>{kickSends.push(req.body);res.json({sent:true});});
app.get("/api/kick/chat/stream",(req,res)=>{
 if(!kickLinked||req.query.channelId!==kickChannel.id)return res.sendStatus(403);
 res.set({"Content-Type":"text/event-stream","Cache-Control":"no-cache"});res.flushHeaders();
 const tick=()=>res.write("event: messages\ndata: "+JSON.stringify({live:true,streamId:"live-"+kickChannel.id,startedAt:"2026-12-21T00:00:00Z",messages:kickMessages,lastDelivery:kickMessages.at(-1)?.received_at||null})+"\n\n");tick();
 const timer=setInterval(tick,500);res.on("close",()=>clearInterval(timer));
});
app.get("/api/kick/status",(_,res)=>res.json({configured:kickLinked,connected:kickLinked,channel:kickChannel.login}));
app.get("/api/mod-center/chat/poll",(_,res)=>res.json({live:false,messages:[],pollingIntervalMillis:5000}));
app.post("/api/clip",(_,res)=>{
 clipRequests++;
 releaseClip=()=>res.json({ok:true,clipUrl:"https://fixture.invalid/clip"});
 switchEvents.emit("clip-request");
});
const session={ok:true,sessionId:"fixture_session",state:"live",live:true,muted:false,musicState:"active"};
app.get("/api/live/status",(_,res)=>res.json({...session,command,liveRecordingState:recordPhase}));
app.post("/api/live/command",(req,res)=>{assert.equal(req.body.sessionId,session.sessionId);command={...req.body,status:"pending"};deckCommands.push(req.body.kind);res.status(202).json({ok:true,command});});
app.use("/api",(_req,res)=>res.json({authenticated:true,user:{role:"user"},state,connections:[],channels:[],messages:[]}));
app.use(express.static("public"));
const server=createServer(app);
const wss=new WebSocketServer({server});
wss.on("connection", ws=>{
 let selectedState=state;
 ws.send(JSON.stringify({type:"state",state}));
 ws.on("message",raw=>{
  const msg=JSON.parse(raw);
  if(msg.type==="scene-switch"){
    selectedState={...selectedState,currentScene:msg.nextSceneId};
    ws.send(JSON.stringify({type:"saved",updatedAt:Date.now()}));
    switches.push(msg.nextSceneId);switchEvents.emit("scene-switch",msg.nextSceneId);
  }
  if(msg.type==="deck-facecam"){
    const updated=updateDeckFacecam(selectedState,msg);
    if(updated){
      selectedState=updated;
      ws.send(JSON.stringify({type:"state",state:selectedState}));
    }
    ws.send(JSON.stringify({type:"deck-facecam-result",requestId:msg.requestId,ok:Boolean(updated)}));
  }
 });
});
(async()=>{
  server.listen(0,"127.0.0.1");
  await once(server,"listening");
  const origin="http://127.0.0.1:"+server.address().port;
  const browser=await chromium.launch({...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{channel:"chrome"}),args:["--no-sandbox","--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1"]});
  const test=async({width,height,pilot=false,mobile=false,legacy=false,rotate=false})=>{
    command=null;recordPhase=null;deckCommands.length=0;previewError=false;
    const page=await browser.newPage({viewport:{width,height},hasTouch:mobile,isMobile:mobile,serviceWorkers:"block"});
    const errors=[];
    page.setDefaultTimeout(8000);
    page.on("pageerror",err=>errors.push(err.message));
    await page.route("**/*",route=>{
      const req=new URL(route.request().url());
      if(req.origin!==origin){unexpectedRequests.push(req.href);return route.abort();}
      return route.continue();
    });
    await page.routeWebSocket(u=>u.host!==new URL(origin).host,ws=>ws.close());
    const tiny=(width===592&&height===320)||(width===320&&height===592);
    if(tiny)await require("./deck-twitch.cjs").fixture(page);
    await page.goto(origin+"/studio/"+(pilot?"pilot_room":"normal_room")+(legacy?"?legacy=1":""));
    assert.equal(await page.locator(".carbon-console-nav,[data-console-page]").count(),0);
    if(!legacy){
      const home=page.locator("#page-overview");
      // Approved 2.0 Home: four operational shortcuts, no rendered program return.
      assert.deepEqual(await home.locator(".bl-home [data-quick]").evaluateAll(buttons=>buttons.map(button=>button.dataset.quick)),["live","record","scenes","audio"]);
      assert.equal(await home.locator("video,iframe,#carbonHomePreview,.home-encoder-frame").count(),0);
      assert.ok(await home.locator("#homeActiveScene").isVisible());
      assert.ok(await home.locator("#homeConnection-twitch").isVisible());
      assert.deepEqual(await page.locator("#studioBottomNav > button").allTextContents(),["Início","Deck","Live Stream","MOD","Menu"]);
      if(pilot){
        await home.getByRole("button",{name:"Abrir central",exact:true}).click();
        await page.locator("#page-live").waitFor();
      }
    }
    if(legacy){
    await page.locator("#studioHamburgerButton").click();
    const drawer=page.locator("#studioMenuDrawer");
    await drawer.waitFor();
    const dismiss=drawer.getByRole("button",{name:"Fechar menu do Studio",exact:true});
    await dismiss.waitFor();
    assert.equal(await page.locator("#studioHamburgerButton").evaluate(el=>getComputedStyle(el).visibility),"hidden");
    await page.waitForFunction(()=>document.activeElement?.classList.contains("studio-menu-close"));
    assert.equal(await drawer.locator(".carbon-nav-group").count(),0);
    assert.deepEqual(await drawer.locator(".dashboard-nav > section:first-child > button").evaluateAll(bs=>bs.map(b=>b.dataset.page)),
      pilot ? ["overview","live"] : ["overview"]);
    if(pilot)assert.equal(await drawer.locator('[data-page="live"] .production-nav-icon').evaluate(icon=>getComputedStyle(icon,"::before").display),"none");
    assert.deepEqual(await drawer.locator(".production-nav-label").allTextContents(),["PRODUÇÃO","PLATAFORMAS","PREFERÊNCIAS"]);
    const geometry=await drawer.evaluate(el=>{
      const title=el.querySelector(".studio-menu-heading-copy").getBoundingClientRect();
      const close=el.querySelector(".studio-menu-close").getBoundingClientRect();
      const start=el.querySelector('[data-page="overview"]').getBoundingClientRect();
      const drawer=el.getBoundingClientRect();
      return [title.right<=close.left,Math.max(title.bottom,close.bottom)<start.top,close.right<=drawer.right+1];
    });
    assert.deepEqual(geometry,[true,true,true]);
    if(process.env.CARBON_DECK_SCREENSHOTS==="1") await page.screenshot({path:"/tmp/studio-menu-"+width+".png"});
    await dismiss.click();
    await drawer.waitFor({state:"hidden"});
    assert.equal(await page.locator("#studioHamburgerButton").evaluate(el=>document.activeElement===el),true);
    await page.locator("#studioHamburgerButton").click();
    await page.locator('#studioMenuDrawer [data-page="deck"]').click();
    }else{
      const menu=page.locator("#zipMenuButton"),drawer=page.locator("#zipMenuDrawer");
      assert.equal(await page.locator("#studioHamburgerButton").isVisible(),false);
      await menu.click();await drawer.waitFor();
      const close=drawer.getByRole("button",{name:"Fechar menu do Studio",exact:true});await close.waitFor();
      assert.deepEqual(await drawer.locator(".bl-menu-category").allTextContents(),["Produção","Conteúdo","Comunidade","Configurações e ajuda"]);
      assert.deepEqual(await drawer.locator(".bl-menu-item[data-page]").evaluateAll(bs=>bs.map(b=>b.dataset.page)),["overview","live","deck","scenes","audio","overlays","library","clips","modcenter","links","settings","tutorials","bugs","support","privacy","about"]);
      assert.equal(await drawer.locator(".bl-menu-item").evaluateAll(items=>items.every(b=>{
        const r=b.getBoundingClientRect(),p=b.parentElement.getBoundingClientRect();return r.height>=44-1&&r.left>=p.left&&r.right<=p.right&&r.width>=p.width-12;
      })),true,"Every route fills its card without overlap");
      const geometry=await drawer.evaluate(el=>{
        const title=el.querySelector("h2").getBoundingClientRect(),close=el.querySelector(".bl-row button").getBoundingClientRect(),start=el.querySelector('[data-page="overview"]').getBoundingClientRect(),box=el.getBoundingClientRect();
        return [title.right<=close.left,Math.max(title.bottom,close.bottom)<start.top,close.right<=box.right+1];
      });
      assert.deepEqual(geometry,[true,true,true]);
      if(process.env.CARBON_DECK_SCREENSHOTS==="1")await page.screenshot({path:"/tmp/studio-menu-"+width+".png"});
      await close.click();await drawer.waitFor({state:"hidden"});
      assert.equal(await menu.evaluate(el=>document.activeElement===el),true);
      await page.locator("#studioBottomNav [data-bl-nav=deck]").click();
    }
    const deck=page.locator("#chatDeckView");
    await deck.waitFor();
    await deck.getByText("BiaPlay",{exact:true}).waitFor();
    assert.equal(await deck.getByText("Canal Alheio",{exact:true}).count(),0);
    assert.equal(await deck.locator("[data-mod-chat-form],[data-mod-chat-send],[data-mod-chat-input]").count(),0);
    if(legacy){
      assert.equal(await deck.getByRole("heading",{name:"STREAM DECK"}).count(),1);
      assert.equal(await deck.locator("[data-scene-icon]").count(),0);
    }else{
      const spec=await deck.evaluate(root=>{
        const grid=root.querySelector("#chatDeckButtons");
        const keys=[...grid.querySelectorAll(":scope > button:not([hidden])")];
        const box=node=>node.getBoundingClientRect();
        const rows=new Map();
        for(const key of keys){
          const rect=box(key);rows.set(rect.y,(rows.get(rect.y)||0)+1);
        }
        const mixer=root.querySelector("#studioMixerPane");
        const heading=box(mixer.querySelector("h2"));
        const panel=box(mixer.querySelector(".audio-control"));
        return {
          columns:getComputedStyle(grid).gridTemplateColumns.split(" ").length,
          rows:[...rows.values()], heights:[...new Set(keys.map(key=>box(key).height))],
          gap:[getComputedStyle(grid).rowGap,getComputedStyle(grid).columnGap],
          localKeys:["micStart","micMute",document.getElementById("deckLiveRecord")?"deckLiveRecord":"micSettingsButton"].every(id=>document.getElementById(id).parentElement===grid),
          outerButtons:[...root.querySelectorAll("#studioMixerPane button,#deckLiveControls button")]
            .filter(button=>box(button).height>0).map(button=>button.id||button.textContent),
          mixerClear:heading.width>0&&heading.height>0&&(matchMedia("(orientation: portrait) and (min-width:601px)").matches
            ? heading.bottom<=panel.top+1 : heading.right<=panel.left+1),
          showsNotice:box(mixer.querySelector("#micStatus")).height>0,
        };
      });
      assert.equal(spec.columns,width<height?4:width>=1280?3:2,JSON.stringify(spec));
      assert.ok(spec.rows.every(row=>row<=spec.columns));
      assert.deepEqual(spec.heights,[60]);
      assert.ok(spec.gap.every(g=>g==="5px"||g==="6px"));
      assert.equal(spec.localKeys,true);
      assert.deepEqual(spec.outerButtons,[]);
      assert.equal(spec.mixerClear,true);
      assert.equal(spec.showsNotice,true);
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
      if(width>height){
        assert.ok(preview.x<keys.x&&keys.x<chat.x&&preview.y===keys.y&&keys.y===chat.y,JSON.stringify(measures));
        assert.ok(mixer.y>=preview.y+preview.height&&mixer.width>=preview.width+keys.width+chat.width-2,JSON.stringify(measures));
      }else {
        assert.ok(preview.y<keys.y&&keys.y<mixer.y&&mixer.y<chat.y,JSON.stringify(measures));
        assert.ok(preview.x===keys.x&&keys.x===chat.x&&chat.x===mixer.x,JSON.stringify(measures));
      }
      assert.equal(measures.keyBg,"rgb(22, 60, 49)");
      assert.equal(measures.keyFx,"none");
      assert.equal(await deck.getByRole("button",{name:"Volto já",exact:true}).getAttribute("aria-pressed"),"true");
      if(mobile){
        const fit=await deck.evaluate(root=>{
          const box=el=>el.getBoundingClientRect();
          const r=box(root);
          const fullyVisible=el=>{const b=box(el);return b.width>0&&b.height>0&&b.top>=r.top-1&&b.bottom<=r.bottom+1&&b.left>=r.left-1&&b.right<=r.right+1;};
          const chat=root.querySelector("[data-mod-chat-list]");
          const mix=root.querySelector("#studioMixerPane"),status=mix.querySelector("#micStatus");
          const controls=root.querySelector(".chatdeck-pane:has(#chatDeckButtons)");
          return {outer:[root.clientHeight,root.scrollHeight,root.clientWidth,root.scrollWidth],
            visible:[root.querySelector(".studio-preview-pane"),controls,mix,root.querySelector(".studio-main-chat-pane"),chat,root.querySelector(".carbon-deck-mod-link"),status].every(fullyVisible),
            chatH:box(chat).height, mixer:[mix.clientHeight,mix.scrollHeight],
            controlPane:[controls.clientHeight,controls.scrollHeight]};
        });
        assert.ok(fit.outer[1]<=fit.outer[0]+1&&fit.outer[3]<=fit.outer[2]+1,JSON.stringify(fit));
        assert.ok(fit.visible&&fit.chatH>=50&&fit.mixer[0]+1>=fit.mixer[1],JSON.stringify(fit));
        if(tiny){
          // The 60px keys cannot all fit in a phone viewport. Verify controls
          // can scroll into reach in their own panel without moving the
          // preview, mixer, chat or root.
          const grid=deck.locator("#chatDeckButtons");
          const last=grid.locator(":scope > button:not([hidden])").last();
          assert.ok(fit.controlPane[1]>fit.controlPane[0]);
          await last.scrollIntoViewIfNeeded();
          const after=await last.evaluate(last=>{
            const root=last.closest("#chatDeckView"),panel=last.closest(".chatdeck-pane");
            const r=last.getBoundingClientRect(),p=panel.getBoundingClientRect(),head=panel.querySelector("h2").getBoundingClientRect();
            const center=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);
            return {visible:r.top>=head.bottom-1&&r.bottom<=p.bottom+1&&last.contains(center),outer:root.scrollTop,inner:panel.scrollTop,height:r.height};
          });
          assert.ok(after.visible&&after.outer===0&&after.inner>0&&after.height===60,JSON.stringify(after));
          await grid.evaluate(el=>{el.closest(".chatdeck-pane").scrollTop=0;});
          const chatScroll=await deck.evaluate(root=>{
            const chat=root.querySelector("[data-mod-chat-list]"),control=root.querySelector(".chatdeck-pane:has(#chatDeckButtons)");
            chat.scrollTop=60;
            const r=[chat.scrollTop,control.scrollTop,root.scrollTop];
            chat.scrollTop=0;return r;
          });
          assert.ok(chatScroll[0]>0&&chatScroll[1]===0&&chatScroll[2]===0,JSON.stringify(chatScroll));

          const preview=deck.locator("#studioModCenterPreviewHost");
          const toggle=preview.getByRole("button",{name:"Expandir prévia",exact:true});
          const iframe=preview.locator('iframe[src*="player.twitch.tv"]');
          const player=preview.frameLocator('iframe[src*="player.twitch.tv"]');
          await player.getByRole("button",{name:"Aceitar",exact:true}).waitFor();
          await iframe.evaluate(el=>{window.__twitchFixtureFrame=el;});
          await toggle.tap();
          const expanded=preview.getByRole("button",{name:"Voltar ao Deck",exact:true});
          await expanded.waitFor();
          const frameBounds=await iframe.boundingBox();
          const relative=await player.getByRole("button",{name:"Aceitar",exact:true}).evaluate(el=>{
            const b=el.getBoundingClientRect();
            return {x:b.x/innerWidth,y:b.y/innerHeight,w:b.width/innerWidth,h:b.height/innerHeight};
          });
          const button={x:frameBounds.x+relative.x*frameBounds.width,y:frameBounds.y+relative.y*frameBounds.height,w:relative.w*frameBounds.width,h:relative.h*frameBounds.height};
          assert.ok(button.h>=38&&button.x>=0&&button.y>=0&&button.x+button.w<=width+1&&button.y+button.h<=height+1,JSON.stringify(button));
          await page.touchscreen.tap(button.x+button.w/2,button.y+button.h/2);
          await player.getByText("VÍDEO DE TESTE",{exact:true}).waitFor();
          await expanded.tap();
          await toggle.waitFor();
          assert.equal(await iframe.evaluate(el=>el===window.__twitchFixtureFrame),true);
          assert.equal(await deck.getByRole("button",{name:"Volto já",exact:true}).getAttribute("aria-pressed"),"true");
          await page.waitForFunction(()=>document.querySelector("#chatDeckView").scrollTop===0);
          previewError=true;
        }
      }
      await deck.locator("#studioModCenterPreviewHost summary").click();
      await deck.locator("#studioModCenterPreviewHost").getByRole("button",{name:"YouTube",exact:true}).click();
      if(tiny){
        const retry=deck.locator("#studioModCenterPreviewHost").getByRole("button",{name:"↻ Tentar novamente",exact:true});
        await retry.waitFor();
        await retry.scrollIntoViewIfNeeded();
        assert.ok(await retry.evaluate(el=>{
          const b=el.getBoundingClientRect(),root=document.getElementById("chatDeckView"),r=root.getBoundingClientRect();
          return b.top>=r.top&&b.bottom<=r.bottom+1&&el.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2))&&root.scrollTop===0;
        }));
        previewError=false;
        await retry.tap();
      }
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
      await page.waitForFunction(()=>document.getElementById("connection")?.textContent==="Conectado • alterações salvas");
      const facecam=deck.locator("[data-deck-action=facecam]");
      assert.equal(await facecam.getAttribute("aria-pressed"),"true");
      await (mobile?facecam.tap():facecam.click());
      await deck.getByRole("button",{name:"Ligar facecam",exact:true}).waitFor();
      assert.equal(await facecam.getAttribute("aria-pressed"),"false");
      assert.equal(await deck.getByRole("button",{name:"Gameplay",exact:true}).getAttribute("aria-pressed"),"true");
      // Throttle applies on the production server, not in this disposable fixture.
      await (mobile?facecam.tap():facecam.click());
      await deck.getByRole("button",{name:"Desligar facecam",exact:true}).waitFor();
      assert.equal(await facecam.getAttribute("aria-pressed"),"true");
      if(rotate){
        const before=await deck.evaluate(root=>{
          const gain=root.querySelector("#micGain"), list=root.querySelector("[data-mod-chat-list]"), preview=root.querySelector("#studioModCenterPreviewHost");
          gain.value="120";gain.dispatchEvent(new Event("input",{bubbles:true}));
          list.scrollTop=36;
          window.__rotationNodes={gain,list,preview};
          return list.scrollTop;
        });
        assert.ok(before>0);
        for(const size of [{width:650,height:360},{width,height}]){
          await page.setViewportSize(size);
          const layout=await deck.evaluate(root=>{
            const {gain,list,preview}=window.__rotationNodes;
            const rect=sel=>root.querySelector(sel).getBoundingClientRect();
            const p=rect(".studio-preview-pane"), d=rect(".chatdeck-pane:has(#chatDeckButtons)"), c=rect(".studio-main-chat-pane"),m=rect("#studioMixerPane");
            return {
              side:p.x<d.x&&d.x<c.x&&p.y===d.y&&d.y===c.y&&m.y>=p.bottom,
              stack:p.y<d.y&&d.y<m.y&&m.y<c.y,
              same:gain===root.querySelector("#micGain")&&list===root.querySelector("[data-mod-chat-list]")&&preview===root.querySelector("#studioModCenterPreviewHost"),
              scroll:list.scrollTop,gain:gain.value, horizontalOverflow:root.scrollWidth>root.clientWidth
            };
          });
          assert.equal(size.width>size.height?layout.side:layout.stack,true,JSON.stringify(layout));
          assert.equal(layout.same,true);assert.equal(layout.gain,"120");
          assert.equal(layout.scroll,before);assert.equal(layout.horizontalOverflow,false);
          assert.equal(await deck.getByRole("button",{name:"Gameplay",exact:true}).getAttribute("aria-pressed"),"true");
          await deck.locator("#studioModCenterPreviewHost").getByText(/youtubeown.*OFFLINE/i).waitFor();
        }
      }
    }
    const clip=deck.locator("#chatDeckButtons [data-deck-action=clip]");
    const clipLabel=await clip.textContent();
    const selected=deck.locator("#chatDeckButtons .chatdeck-key.active");
    const selectedBefore=await selected.allTextContents();
    assert.deepEqual(selectedBefore,[legacy?"Volto já":"Gameplay"]);
    const switchCount=switches.length;
    const clipCount=clipRequests;
    assert.equal(await clip.getAttribute("aria-pressed"),null);
    await Promise.all([
      once(switchEvents,"clip-request",{signal:AbortSignal.timeout(7000)}),
      mobile?clip.tap():clip.click(),
    ]);
    assert.equal(await clip.isDisabled(),true);
    assert.equal(await clip.getAttribute("aria-busy"),"true");
    // Even a competing event while the request is in flight cannot clip twice.
    await clip.dispatchEvent("click");
    assert.deepEqual(await selected.allTextContents(),selectedBefore);
    releaseClip();
    if(!legacy)await deck.getByRole("link",{name:"Abrir clip"}).waitFor();
    await page.waitForFunction(()=>!document.querySelector("[data-deck-action=clip]")?.disabled);
    assert.equal(clipRequests,clipCount+1);
    assert.equal(switches.length,switchCount);
    assert.equal(await clip.getAttribute("aria-pressed"),null);
    assert.equal(await clip.getAttribute("aria-busy"),null);
    assert.equal(await clip.textContent(),clipLabel);
    assert.deepEqual(await selected.allTextContents(),selectedBefore);
    if(!legacy){
      if(pilot&&process.env.CARBON_DECK_SCREENSHOTS==="1"){
        await deck.locator('#chatDeckButtons > #deckLiveRecord').scrollIntoViewIfNeeded();
        if(width<height)await deck.evaluate(el=>{el.scrollTop+=el.querySelector("#chatDeckButtons").getBoundingClientRect().top-100;});
        await page.screenshot({path:"/tmp/carbon-controles-"+width+".png"});
      }
      if(pilot){
        const rec=deck.locator("#deckLiveRecord");
        await rec.waitFor();
        assert.equal(await rec.textContent(),"REC");
        assert.equal(await rec.isDisabled(),true);
        assert.equal(await rec.evaluate(node=>node.previousElementSibling?.id),"micStart");
        assert.equal(await deck.locator("#chatDeckButtons > #micSettingsButton").count(),0);
        await page.locator("#zipMenuButton").click();
        await page.locator('#zipMenuDrawer [data-page="audio"]').click();
        await page.locator("#page-audio #micDevice").waitFor();
        await page.locator("#studioBottomNav [data-bl-nav=deck]").click();
      }else{
        await deck.locator("#micSettingsButton").click();
        const input=page.locator("dialog#micSettings");
        await input.waitFor();
        await input.getByRole("button",{name:/fechar/i}).click();
        await input.waitFor({state:"hidden"});
      }
      const gain=deck.locator("#micGain");
      await gain.focus();
      await gain.press("ArrowRight");
      assert.match(await deck.locator("#micGainValue").textContent(),/%$/);
      await deck.locator("#micStart").waitFor();
      await deck.locator("#micMute").waitFor();
      if(pilot){
        const mute=deck.locator("#chatDeckButtons").getByRole("button",{name:"Mutar mic do transmissor",exact:true});
        const stop=deck.locator("#chatDeckButtons").getByRole("button",{name:"Encerrar live",exact:true});
        await stop.waitFor();
        assert.equal(await deck.locator("#chatDeckButtons").getByRole("button",{name:"Sem Música (Manter Call)",exact:true}).isEnabled(),true);
        page.once("dialog",dialog=>dialog.dismiss());
        await stop.click();
        assert.deepEqual(deckCommands,[]);
        const record=deck.locator("#chatDeckButtons").getByRole("button",{name:"Gravar",exact:true});
        recordPhase="idle";
        await Promise.all([page.waitForResponse(r=>r.url().endsWith("/api/live/command")),record.click()]);
        assert.equal(command.kind,"record-start");
        recordPhase="recording";command.status="executed";
        const stopRecord=deck.locator("#chatDeckButtons").getByRole("button",{name:"Parar gravação",exact:true});
        await Promise.all([page.waitForResponse(r=>r.url().endsWith("/api/live/command")),stopRecord.click()]);
        assert.equal(command.kind,"record-stop");
        recordPhase="saved";command.status="executed";
        await deck.locator("#deckLiveControls").getByText(/Gravação salva na galeria/).waitFor();
        assert.deepEqual(deckCommands,["record-start","record-stop"]);
        await stop.waitFor();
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
    await test({width:360,height:760,pilot:true,mobile:true,rotate:true});
    await test({width:592,height:320,pilot:true,mobile:true});
    await test({width:320,height:592,pilot:true,mobile:true});
    await test({width:1280,height:850,legacy:true});
    assert.deepEqual(switches,["s1","s1","s1","s1","s1","s1"]);
    assert.equal(clipRequests,7);
    kickLinked=true;
    const kickPage=await browser.newPage({viewport:{width:360,height:760},isMobile:true,hasTouch:true,serviceWorkers:"block"});
    const embeds=[];
    await kickPage.route("**/*",r=>{
      const u=new URL(r.request().url());
      if(u.hostname==="player.kick.com"){embeds.push(u.href);return r.fulfill({contentType:"text/html",body:"<p>Player oficial simulado</p>"});}
      if(u.hostname==="files.kick.com")return r.fulfill({contentType:"image/gif",body:Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7","base64")});
      return u.origin===origin?r.continue():r.abort();
    });
    await kickPage.routeWebSocket(u=>u.host!==new URL(origin).host,ws=>ws.close());
    await kickPage.goto(origin+"/studio/pilot_room");
    await kickPage.locator("#studioBottomNav [data-bl-nav=deck]").click();
    const deck=kickPage.locator("#chatDeckView");
    const preview=deck.locator("#studioModCenterPreviewHost");
    await preview.locator("summary").waitFor();
    kickMessages=[{provider_message_id:"kick-msg",author_name:"Kick Chat",content:"Chegou pelo webhook",received_at:new Date().toISOString(),platform:"kick"}];
    await deck.getByText("Chegou pelo webhook",{exact:true}).waitFor({timeout:13000});
    await deck.locator("[data-kick-chat-health][data-kick-phase=live]").waitFor();
    kickMessages.push({provider_message_id:"kick-emote",author_name:"Kick Chat",content:"[emote:4147914:duckPls]",received_at:new Date().toISOString(),platform:"kick"});
    const emoji=deck.locator('img[alt="duckPls"]');
    await emoji.waitFor();
    assert.equal(await emoji.getAttribute("src"),"https://files.kick.com/emotes/4147914/fullsize");
    const originalEmoji=await emoji.elementHandle();
    kickMessages.push({provider_message_id:"kick-next",author_name:"Kick Chat",content:"Mais uma",received_at:new Date().toISOString(),platform:"kick"});
    await deck.getByText("Mais uma",{exact:true}).waitFor();
    assert(await originalEmoji.evaluate(el=>el.isConnected),"GIF node remained mounted on subsequent chat");

    assert.equal(await preview.getByRole("button",{name:"Kick",exact:true}).isVisible(),false);
    await preview.locator("summary").click();
    await preview.getByRole("button",{name:"Kick",exact:true}).click();
    assert.equal(await preview.locator("details").getAttribute("open"),null);
    await preview.locator("iframe").waitFor();
    await preview.frameLocator("iframe").getByText("Player oficial simulado").waitFor();
    assert.equal(embeds.length,1);
    assert.equal(await preview.locator("iframe").getAttribute("src"),"https://player.kick.com/kick-owner?muted=true&autoplay=true");
    assert.equal(await deck.getByText("BiaPlay",{exact:true}).count(),1);
    await preview.locator("summary").click();
    await preview.getByRole("button",{name:"Ver miniatura",exact:true}).click();
    await preview.locator("iframe").waitFor({state:"detached"});
    await deck.getByRole("button",{name:"Abrir controles do chat"}).click();
    const mod=kickPage.locator("#page-modcenter");
    await mod.waitFor();
    const target=mod.locator("[data-mod-chat-target]");
    await target.locator('option[value="kick"]').waitFor({state:"attached"});
    assert.equal(await target.locator('option[value="all"]').textContent(),"Twitch + YouTube + Kick");
    await mod.getByText("Chegou pelo webhook",{exact:true}).waitFor();
    await mod.locator('img[alt="duckPls"]').waitFor();
    await target.selectOption("kick");
    await mod.locator("[data-mod-chat-input]").fill("Teste local");
    await mod.locator("[data-mod-chat-send]").click();
    await kickPage.waitForFunction(()=>document.querySelector("#page-modcenter [data-mod-chat-status]")?.textContent.includes("Mensagem enviada"));
    assert.deepEqual(kickSends,[{channelId:kickChannel.id,message:"Teste local"}]);
    await target.selectOption("all");
    await mod.locator("[data-mod-chat-input]").fill("Teste multicanal");
    await mod.locator("[data-mod-chat-send]").click();
    await kickPage.waitForFunction(()=>document.querySelector("#page-modcenter [data-mod-chat-status]")?.textContent.includes("3 canal"));
    assert.deepEqual(kickSends.slice(1).map(m=>m.channelId).sort(),[a.id,b.id,kickChannel.id].sort());
    assert(kickSends.slice(1).every(m=>m.message==="Teste multicanal"));
    await kickPage.close();
    kickLinked=false;

    const page=await browser.newPage({serviceWorkers:"block"});
    await page.goto(origin+"/output/fixture");
    await page.waitForFunction(()=>document.documentElement.classList.contains("output-mode"));
    await page.waitForFunction(()=>getComputedStyle(document.body).backgroundColor==="rgba(0, 0, 0, 0)");
    const output=await page.evaluate(()=>[document.documentElement.dataset.studioSkin,getComputedStyle(document.body).backgroundColor,Array.from(document.styleSheets).some(sheet=>sheet.href?.endsWith("studio-console-deck.css"))]);
    assert.deepEqual(output,[undefined,"rgba(0, 0, 0, 0)",false]);
    console.log("PASS real Studio menu: Carbon Deck landscape 1280/800/650, portrait 360/320, landscape 592, internal Deck/chat scroll, compact Twitch consent and retry, same-session rotation, owned chat, channel switch, scene command, Clips, mic input/gain, pilot remote mute, Mod Center, legacy fallback and transparent output.");
  }finally{
    await browser.close();
    for(const ws of wss.clients)ws.terminate();
    wss.close();server.close();
  }
})().catch(err=>{console.error(err);process.exitCode=1;});
