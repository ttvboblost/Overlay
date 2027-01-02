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
  const page=await browser.newPage({viewport:{width:360,height:780},hasTouch:true,isMobile:true,serviceWorkers:"block"});
  page.setDefaultTimeout(8000);
  const errors=[];
  page.on("pageerror",e=>errors.push(e.message));
  await page.route("**/*",q=>new URL(q.request().url()).origin===origin?q.continue():q.abort());
  await page.addInitScript(()=>{window.captureCount=0;if(navigator.mediaDevices)navigator.mediaDevices.getUserMedia=()=>{window.captureCount++;return Promise.reject(new Error("capture forbidden"));};});
  await page.goto(origin+"/studio/fixture");
  await page.locator("#carbonHomePreview").getByText("Exemplo da conta",{exact:true}).waitFor();
  assert.equal(await page.locator(".production-home-hero").count(),0);
  assert.equal(await page.locator("#carbonHomePreview iframe,#carbonHomePreview video,#openNativeLive").count(),0);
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
  await navigate("scenes");
  await page.locator("#page-scenes").waitFor();
  // HTTP can finish startup before the socket opens. This check is for the connected command path.
  await page.waitForFunction(()=>document.getElementById("connection")?.textContent?.startsWith("Conectado"));
  await page.locator("#scenes").getByRole("button",{name:"Cena B",exact:true}).click();
  await page.waitForFunction(()=>document.querySelector("#carbonHomePreview")?.childElementCount===0);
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
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  }
  await page.goto(origin+"/output/fixture");
  await page.waitForFunction(()=>document.documentElement.classList.contains("output-mode"));
  assert.equal(await page.locator("[data-studio-skin],link[href*='studio-console']").count(),0);
  await page.waitForFunction(()=>getComputedStyle(document.body).backgroundColor==="rgba(0, 0, 0, 0)");
  await page.route("**/api/auth/me",q=>q.fulfill({status:401,body:"{}"}));
  await page.goto(origin+"/login");
  assert.match(await page.getByRole("link",{name:"Entrar com Google"}).getAttribute("href"),/^\/auth\/google/);
  assert.deepEqual(errors,[]);
  console.log("Studio console: approved bottom navigation, scene switch, mixer, drawer, light preference, login and transparent Web Source passed.");
 }finally{await browser.close();for(const c of ws.clients)c.terminate();ws.close();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
