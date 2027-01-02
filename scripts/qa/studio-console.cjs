"use strict";
const {chromium}=require("playwright-core");
const assert=require("node:assert/strict");
const {once}=require("node:events");
const {createServer}=require("node:http");
const express=require("express");
const {WebSocketServer}=require("ws");
const {readFileSync}=require("fs");
const {renderStudioDocument}=require("../../server/studio-console");
const base=readFileSync("public/index.html","utf8");
const state={currentScene:"scene_a",scenes:[{id:"scene_a",name:"Cena A",orientation:"landscape"},{id:"scene_b",name:"Cena B",orientation:"portrait"}],deck:["scene_a","scene_b"],settings:{},layers:[{id:"a",type:"text",text:"Exemplo da conta",x:50,y:50,width:50,height:15,sceneId:"scene_a"},{id:"b",type:"camera",x:77,y:50,width:15,height:13,sceneId:"scene_a"},{id:"c",type:"iframe",src:"https://no-widget.example/",x:20,y:50,width:15,height:13,sceneId:"scene_a"}]};
const app=express();
app.get("/studio/:room",(_,r)=>r.type("html").send(renderStudioDocument(base,{consoleEnabled:true})));
app.get("/output/:room",(_,r)=>r.type("html").send(base.replace("</head>",'<script>window.__BOB_LOST_OUTPUT_BOOT__='+JSON.stringify(state)+';</script></head>')));
app.get("/login",(_,r)=>r.sendFile("public/login.html",{root:process.cwd()}));
app.use("/api",(q,r)=>r.json({authenticated:true,user:{role:"user"},state,connections:[],channels:[],clips:[],messages:[],assets:[]}));
app.use(express.static("public"));
const server=createServer(app),ws=new WebSocketServer({server});
const received=[];
ws.on("connection",c=>{c.send(JSON.stringify({type:"state",state}));c.on("message",m=>{try{received.push(JSON.parse(m));}catch{}})});
(async()=>{
 server.listen(0,"127.0.0.1");await once(server,"listening");
 const origin="http://127.0.0.1:"+server.address().port;
 const browser=await chromium.launch({...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{channel:"chrome"}),args:["--no-sandbox"]});
 try{
  // Real startup cover: a slow state endpoint while the socket is open but
  // has not delivered any state must never prompt an unnecessary reload.
  const delayed=await browser.newPage({viewport:{width:360,height:780},hasTouch:true,isMobile:true,serviceWorkers:"block"});
  let probes=0,ready=false;
  await delayed.route("**/*",q=>new URL(q.request().url()).origin===origin?q.continue():q.abort());
  await delayed.route("**/api/state/**",q=>{probes++;return ready?q.fulfill({json:{state}}):q.fulfill({status:503,body:"<html>Waking</html>"});});
  await delayed.routeWebSocket("**/ws/**",()=>{});
  await delayed.clock.install();
  await delayed.goto(origin+"/studio/delayed_fixture");
  await delayed.locator("#studioStartupScreen").waitFor();
  const logo=delayed.locator("#studioStartupScreen .studio-loading-logo");
  const box=await logo.boundingBox();assert.ok(box.width>=358);
  for(let i=0;i<7;i++){
    await delayed.clock.fastForward(12000);
    assert.ok(await delayed.locator("#studioStartupScreen").isVisible(),"loading remains");
    assert.equal(await delayed.locator("#studioStartupRetry").isVisible(),false,"no false retry");
    assert.equal(await delayed.locator("#studioStartupStatus").textContent(),"Carregando…");
  }
  assert.ok(probes>5,"real repeated recovery requests");
  ready=true;await delayed.clock.fastForward(12000);
  await delayed.locator("#studioStartupScreen").waitFor({state:"hidden"});
  await delayed.locator("#homeActiveScene").getByText("Cena A",{exact:true}).waitFor();
  await delayed.close();
  const page=await browser.newPage({viewport:{width:360,height:780},hasTouch:true,isMobile:true,serviceWorkers:"block"});
  page.setDefaultTimeout(8000);
  const errors=[];
  page.on("pageerror",e=>errors.push(e.message));
  await page.route("**/*",q=>new URL(q.request().url()).origin===origin?q.continue():q.abort());
  await page.addInitScript(()=>{window.captureCount=0;if(navigator.mediaDevices)navigator.mediaDevices.getUserMedia=()=>{window.captureCount++;return Promise.reject(new Error("capture forbidden"));};});
  await page.goto(origin+"/studio/fixture");
  await page.locator("#homeActiveScene").getByText("Cena A",{exact:true}).waitFor();
  assert.equal(await page.locator(".production-home-hero").count(),0);
  assert.equal(await page.locator("#page-overview iframe,#page-overview video,#carbonHomePreview,#openNativeLive").count(),0);
  assert.equal(await page.evaluate(()=>window.captureCount),0);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=360),true);
  const checkQuickNavigation=async()=>{
    assert.equal(await page.locator("#studioBottomNav > button").count(),5);
    assert.deepEqual(await page.locator("#studioBottomNav > button").allTextContents(),["Início","Deck","Live Stream","MOD","Menu"]);
    assert.equal(await page.locator("#studioHamburgerButton").isVisible(),false);
    assert.ok(await page.locator("#studioBottomNav").evaluate(el=>el.getBoundingClientRect().bottom<=innerHeight+1));
  };
  const navigate=async id=>{
    await page.locator("#zipMenuButton").click();
    await page.locator('#zipMenuDrawer [data-page="'+id+'"]').click();
  };
  await checkQuickNavigation();
  for(const viewport of [{width:320,height:592},{width:360,height:780},{width:592,height:320},{width:780,height:360}]){
    await page.setViewportSize(viewport);
    const menu=page.locator("#zipMenuButton"),drawer=page.locator("#zipMenuDrawer");
    await menu.click();await drawer.waitFor();
    assert.deepEqual(await drawer.locator(".bl-menu-category").allTextContents(),["Produção","Conteúdo","Comunidade","Configurações e ajuda"]);
    assert.deepEqual(await drawer.locator(".bl-menu-item[data-page]").evaluateAll(bs=>bs.map(b=>b.dataset.page)),["overview","live","deck","scenes","audio","overlays","library","clips","modcenter","links","settings","tutorials","bugs","support","privacy","about"]);
    const geometry=await drawer.evaluate(el=>{
      const box=el.getBoundingClientRect(),title=el.querySelector("h2").getBoundingClientRect(),close=el.querySelector(".bl-menu-header button").getBoundingClientRect();
      return {header:title.right<=close.left&&close.right<=box.right+1,within:box.left>=0&&box.right<=innerWidth+1&&box.top>=0&&box.bottom<=innerHeight+1,
        cards:[...el.querySelectorAll(".bl-menu-item")].every(b=>{const r=b.getBoundingClientRect(),p=b.parentElement.getBoundingClientRect();return r.height>=43&&r.left>=p.left&&r.right<=p.right&&r.width>=p.width-12;})};
    });
    assert.deepEqual(geometry,{header:true,within:true,cards:true},JSON.stringify(viewport));
    assert.equal(await drawer.locator('[data-page="overview"]').getAttribute("aria-current"),"page");
    if(process.env.MENU_SCREENSHOTS==="1")await page.screenshot({path:"/tmp/bls-menu-"+viewport.width+"x"+viewport.height+".png"});
    await drawer.getByRole("button",{name:"Fechar menu do Studio",exact:true}).click();await drawer.waitFor({state:"hidden"});
    assert.equal(await menu.evaluate(el=>document.activeElement===el),true);
  }
  await page.setViewportSize({width:320,height:592});
  for(const area of ["overview","scenes","overlays","library","audio","clips","links","settings","tutorials","about"]){
    await navigate(area);const section=page.locator("#page-"+area);await section.waitFor();
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),area+" page must not scroll sideways");
    if(["scenes","overlays","library","audio","links","transitions","settings","about"].includes(area)){
      assert.ok(await section.locator(":scope > .dashboard-heading").isVisible(),area+" heading visible");
    }
    if(area==="clips"){
      assert.ok(await section.locator("[data-clips-view]").evaluateAll(bs=>bs.length===5&&bs.every(b=>b.getBoundingClientRect().right<=innerWidth+1)));
    }
    if(area==="settings")assert.equal(await section.locator(".bl-settings-links-grid button").count(),3);

  }
  await navigate("scenes");
  await page.getByRole("button",{name:"Abrir editor de cenas",exact:true}).click();
  await page.waitForURL("**/scene-editor.html?**");
  await page.locator("#editorTransitions").click();
  await page.waitForURL("**/studio/fixture?area=transitions**");
  const transitionPage=page.locator("#page-transitions");await transitionPage.waitFor();
  const files=transitionPage.locator("#stingerImage,#stingerAudio");assert.equal(await files.count(),2);
  assert.ok(await files.evaluateAll(xs=>xs.every(x=>x.getBoundingClientRect().width>=200)));
  await transitionPage.getByRole("button",{name:"Voltar ao editor de cenas",exact:true}).click();
  await page.waitForURL("**/scene-editor.html?**");
  await page.locator("#back").click();await page.waitForURL("**/studio/fixture?area=scenes**");
  await page.locator("#page-scenes").waitFor();
  await navigate("modcenter");
  await page.locator("#zipMenuButton").click();
  const modSub=page.locator("#zipMenuDrawer .bl-compact-mod");
  assert.ok(await modSub.isVisible());assert.equal(await modSub.locator("button").count(),8);
  await page.locator("#zipMenuDrawer").getByRole("button",{name:"Fechar menu do Studio",exact:true}).click();
  await page.setViewportSize({width:360,height:780});
  await navigate("scenes");
  await page.locator("#page-scenes").waitFor();
  // HTTP can finish startup before the socket opens. This check is for the connected command path.
  await page.waitForFunction(()=>document.getElementById("connection")?.textContent?.startsWith("Conectado"));
  await page.locator("#scenes").getByRole("button",{name:"Cena B",exact:true}).click();
  assert.equal(await page.locator("#carbonHomePreview").count(),0);
  const changedScene=()=>received.some(x=>x.type==="scene-switch"&&x.nextSceneId==="scene_b");
  const deadline=Date.now()+3000;
  while(!changedScene()&&Date.now()<deadline)await new Promise(resolve=>setTimeout(resolve,25));
  assert.ok(changedScene(),"the existing scene-switch WebSocket command reached the server");
  await navigate("audio");
  await page.locator("#page-audio #micGain").waitFor();
  assert.equal(await page.locator("#micGain").count(),1);
  await page.locator("#zipMenuButton").click();
  await page.locator('#zipMenuDrawer [data-page="settings"]').click();
  await page.getByRole("button",{name:"Alternar tema",exact:true}).click();
  assert.equal(await page.locator("html").getAttribute("data-studio-theme"),"light");
  await page.getByRole("button",{name:"Alternar tema",exact:true}).click();
  await page.locator("#studioBottomNav [data-bl-nav=deck]").click();
  await page.locator("#chatDeckView.active").waitFor();
  await page.locator("#chatDeckButtons .chatdeck-key").first().waitFor();
  await checkQuickNavigation();
  await page.locator("#zipMenuButton").click();
  for(const name of ["overview","scenes","overlays","audio","clips","modcenter","links","deck","settings","tutorials","about"])
   assert.equal(await page.locator('#zipMenuDrawer [data-page="'+name+'"]').count(),1,name);
  await page.locator('#zipMenuDrawer [data-page="tutorials"]').click();
  const help=page.locator("#page-tutorials");
  await help.waitFor();
  for(const viewport of [{width:360,height:780},{width:780,height:360}]){
   await page.setViewportSize(viewport);
   const search=help.getByRole("searchbox",{name:"Buscar na Central de Ajuda"});
   await search.fill("gif 50 mib");
   assert.equal(await help.locator("details:visible").count(),1);
   await help.locator("details:visible summary").click();
   assert.ok(await help.locator("details:visible ol").isVisible());
   await help.locator("details:visible summary").click();
   await help.getByRole("button",{name:"Limpar busca"}).click();
   assert.equal(await help.locator("details:visible").count(),15);
   await help.getByRole("button",{name:"Produção · 9",exact:true}).click();
   assert.equal(await help.locator("details:visible").count(),9);
   assert.equal(await help.getByRole("button",{name:"Produção · 9",exact:true}).getAttribute("aria-pressed"),"true");
   await help.getByRole("button",{name:"Limpar busca"}).click();
   await help.getByRole("button",{name:"GIF passou do limite",exact:true}).click();
   assert.equal(await help.locator("details:visible").count(),1);
   await help.getByRole("button",{name:"Limpar busca"}).click();
   assert.equal(await help.locator("details:visible").count(),15);
   assert.equal(await help.getByRole("link",{name:"Reportar problema",exact:true}).getAttribute("href"),"/support#report");
   assert.equal(await help.getByRole("link",{name:"Meus chamados",exact:true}).getAttribute("href"),"/support");
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
   if(process.env.MENU_SCREENSHOTS==="1")await page.screenshot({path:"/tmp/bls-help-"+viewport.width+"x"+viewport.height+".png"});
  }
  await page.goto(origin+"/output/fixture");
  await page.waitForFunction(()=>document.documentElement.classList.contains("output-mode"));
  assert.equal(await page.locator("[data-studio-skin],link[href*='studio-console']").count(),0);
  await page.waitForFunction(()=>getComputedStyle(document.body).backgroundColor==="rgba(0, 0, 0, 0)");
  await page.route("**/api/auth/me",q=>q.fulfill({status:401,body:"{}"}));
  await page.goto(origin+"/login");
  await page.getByRole("heading",{name:"Explore antes de entrar"}).waitFor();
  assert.equal(await page.locator("#guestLoginPanel").isVisible(),false);
  await page.locator("#guestDashboard [data-guest-login]").first().click();
  assert.match(await page.getByRole("link",{name:"Entrar com Google"}).getAttribute("href"),/^\/auth\/google/);
  assert.deepEqual(errors,[]);
  console.log("Studio console: approved bottom navigation, scene switch, mixer, drawer, light preference, login and transparent Web Source passed.");
 }finally{await browser.close();for(const c of ws.clients)c.terminate();ws.close();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
