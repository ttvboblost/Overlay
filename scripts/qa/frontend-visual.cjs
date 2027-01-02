"use strict";
const assert=require("node:assert/strict");
const {once}=require("node:events"),{createServer}=require("node:http");
const express=require("express"),{WebSocketServer}=require("ws"),{chromium}=require("playwright-core");
const {readFileSync}=require("node:fs"),{resolve}=require("node:path");
const {renderStudioDocument}=require("../../server/studio-console");
const state={currentScene:"scene_a",scenes:[{id:"scene_a",name:"Cena A",orientation:"landscape"},{id:"scene_b",name:"Cena B",orientation:"portrait"}],deck:["scene_a","scene_b"],settings:{},layers:[{id:"text",sceneId:"scene_a",type:"text",text:"Composição de teste",color:"#ffffff",x:50,y:50,width:40,height:15,visible:true}]};
const html=readFileSync("public/index.html","utf8");
const app=express();
app.get("/studio/:room",(_,r)=>r.type("html").send(renderStudioDocument(html,{consoleEnabled:true})));
app.get("/output/:room",(_,r)=>r.type("html").send(html.replace("</head>",'<script>window.__BOB_LOST_OUTPUT_BOOT__='+JSON.stringify(state)+'</script></head>')));
app.get("/login",(_,r)=>r.sendFile(resolve("public/login.html")));
app.get("/support",(_,r)=>r.sendFile(resolve("public/support.html")));
require("../../server/privacy-page")(app,"test@example.invalid",{controllerName:"Controlador Sintético"});
app.use("/api",(req,r)=>r.json({authenticated:true,user:{role:"user"},state,connections:[],channels:[],clips:[],messages:[],assets:[],tickets:[]}));
app.use(express.static("public"));
const server=createServer(app),ws=new WebSocketServer({server});
ws.on("connection",socket=>socket.send(JSON.stringify({type:"state",state,sceneVersions:{scene_a:"1",scene_b:"1"}})));
(async()=>{
  server.listen(0,"127.0.0.1");await once(server,"listening");
  const origin="http://127.0.0.1:"+server.address().port;
  const browser=await chromium.launch(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{channel:"chrome"});
  try{
    for(const [width,height] of [[360,800],[800,360]]){
      const page=await browser.newPage({viewport:{width,height},isMobile:true,hasTouch:true,serviceWorkers:"block"});
      const errors=[];page.on("pageerror",e=>errors.push(e.message));
      await page.route("**/*",route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
      await page.goto(origin+"/studio/fixture");
      await page.locator("#homeActiveScene").getByText("Cena A",{exact:true}).waitFor();
      assert.equal(await page.locator("#page-overview video,#page-overview iframe,#carbonHomePreview").count(),0);
      const nav=async id=>{
        if(["overview","deck","modcenter"].includes(id)){
          await page.locator('#studioBottomNav [data-bl-nav="'+id+'"]').click();
          await page.locator(id==="deck"?"#chatDeckView.active":"#page-"+id).waitFor();
          assert.equal(await page.locator('#studioBottomNav [data-bl-nav="'+id+'"]').getAttribute("aria-current"),"page");
          return;
        }
        await page.locator("#zipMenuButton").click();
        await page.locator('#zipMenuDrawer [data-page="'+id+'"]').click();
        if(id==="modcenter")await page.locator('.bl-tabs [data-bl-mod-tab="live"]').click();
        if(id==="deck")await page.locator("#chatDeckView.active").waitFor();
        else await page.locator("#page-"+id).waitFor();
      };
      const verifyTheme=async (theme,expectedBg,expectedGreen)=>{
        await page.waitForFunction(({theme,expectedBg,expectedGreen})=>{
          const root=document.documentElement,c=getComputedStyle(root);
          return root.dataset.studioTheme===theme&&c.getPropertyValue("--bl-bg").trim()===expectedBg&&c.getPropertyValue("--bl-primary").trim()===expectedGreen;
        },{theme,expectedBg,expectedGreen});
      };
      for(const [theme,bg,green] of [["dark","#121415","#00d68f"],["light","#f4f6f7","#00875a"]]){
        if(theme==="light"){
          await nav("overview");await page.locator(".bl-head .bl-theme").click();
        }
        await verifyTheme(theme,bg,green);
        assert.equal(await page.locator("#studioBottomNav > button").count(),5);
        await page.locator("#studioBottomNav").waitFor({state:"visible"});
        await page.locator("#studioBottomNav [data-bl-nav=live]").click();
        await page.getByRole("dialog").getByText("O servidor não habilitou",{exact:false}).waitFor();
        await page.getByRole("dialog").getByRole("button",{name:"Voltar",exact:true}).click();
        assert.equal(await page.locator("#studioHamburgerButton").isVisible(),false);
        assert.deepEqual(await page.locator("#studioBottomNav > button").allTextContents(),["Início","Deck","Live Stream","MOD","Menu"]);
        await page.evaluate(()=>document.fonts.ready);
        assert.equal(await page.evaluate(()=>document.fonts.check("650 14px StudioManrope")),true);
        for(const id of ["overview","scenes","overlays","audio","clips","links","settings","tutorials","about","modcenter","deck"]){
          await nav(id);
          const element=id==="deck"?"#chatDeckView":"#page-"+id;
          assert.ok(await page.locator(element).isVisible(),id);
          assert.ok(await page.evaluate(w=>document.documentElement.scrollWidth<=w+1,width),id+" "+theme+" "+width);
          assert.equal(await page.locator("#studioBottomNav").evaluate(el=>{
            const r=el.getBoundingClientRect(),b=el.querySelector('[data-bl-nav="menu"]').getBoundingClientRect();
            const hit=document.elementFromPoint(b.x+b.width/2,b.y+b.height/2); if(!(r.height>0&&r.bottom<=innerHeight+1&&hit?.closest("#studioBottomNav")===el))return {nav:r.toJSON(),button:b.toJSON(),hit:hit?.outerHTML.slice(0,250),visibility:getComputedStyle(el).visibility,display:getComputedStyle(el).display};return true;
          }),true,id+" bottom navigation visible");
          assert.equal(await page.locator("#studio").evaluate(e=>getComputedStyle(e).fontFamily.includes("StudioManrope")),true);
          if(id==="modcenter"){
            const bounds=await page.locator(".modcenter-live-chat-view").evaluate(el=>{
              const p=el.querySelector(":scope>.panel").getBoundingClientRect(),c=el.querySelector(":scope>.modcenter-chat-host").getBoundingClientRect(),f=el.querySelector("[data-mod-chat-form]").getBoundingClientRect();
              return {p:p.toJSON(),c:c.toJSON(),f:f.toJSON()};
            });
            if(width>height){assert.ok(bounds.p.right<=bounds.c.left&&Math.abs(bounds.p.top-bounds.c.top)<2);assert.ok(bounds.f.bottom<=height-38+2,JSON.stringify(bounds));}
            else assert.ok(bounds.p.bottom<=bounds.c.top);
            assert.equal(await page.locator(".modcenter-live-chat-view [data-mod-chat-send]").count(),1);
            assert.equal(await page.locator(".modcenter-live-chat-view #studioMixerPane,.modcenter-live-chat-view #chatDeckButtons").count(),0);
            if(height>width){
              await page.locator('[data-bl-mod-tab="chat"]').click();
              assert.equal(await page.locator(".modcenter-live-chat-view>.panel").isVisible(),false);
              assert.equal(await page.locator(".modcenter-live-chat-view [data-mod-chat-send]").count(),1);
              await page.locator('[data-bl-mod-tab="live"]').click();
              await page.locator(".modcenter-live-chat-view>.panel").waitFor();
            }
          }
          if(id==="deck"){
            assert.equal(await page.locator("#chatDeckView [data-mod-chat-input]").count(),0);
            assert.equal(await page.locator("#chatDeckView #studioMixerPane").count(),1);
            const css=await page.locator("#chatDeckView").evaluate(e=>getComputedStyle(e).getPropertyValue("--deck-lime").trim());
            assert.equal(css,green);
          }
          if(process.env.BL_VISUAL_SCREENSHOTS==="1"&&["overview","scenes","modcenter","deck"].includes(id))
            await page.screenshot({path:"/tmp/bl-visual-"+width+"-"+theme+"-"+id+".png"});
        }
      }
      // The new shortcuts call current Studio controls and routes.
      await nav("overview");
      page.once("dialog",dialog=>dialog.dismiss());
      await page.locator("#homeNewScene").click();
      await page.locator("#page-scenes").waitFor();
      assert.equal(await page.locator("#scenes button").count(),2);
      await page.locator("#zipMenuButton").click();
      await page.locator('#zipMenuDrawer [data-page="library"]').click();
      await page.locator("#page-library #assetFile").waitFor();
      assert.equal(await page.locator("#assetFile").count(),1);
      await nav("overlays");await page.locator("#page-overlays #assetFile").waitFor();
      // Transições agora ficam em Cenas → Editor de cenas → Transições.
      await page.locator("#zipMenuButton").click();
      assert.equal(await page.locator('#zipMenuDrawer [data-page="transitions"],#zipMenuDrawer [data-page="editor"]').count(),0);
      await page.locator('#zipMenuDrawer [data-page="scenes"]').click();
      await page.locator('#page-scenes [data-scene-card="scene_b"]').click();
      await page.waitForURL("**/scene-editor.html?room=fixture&scene=scene_b");
      await page.locator("#sceneName").getByText("Cena B").waitFor();
      await page.locator("#editorTransitions").click();
      await page.waitForURL("**/studio/fixture?area=transitions&scene=scene_b");
      await page.locator("#page-transitions #transitionSettings").waitFor();
      assert.equal(await page.locator("#transitionSettings").count(),1);
      await page.getByRole("button",{name:"Voltar ao editor de cenas",exact:true}).click();
      await page.waitForURL("**/scene-editor.html?room=fixture&scene=scene_b");
      await page.locator("#sceneName").getByText("Cena B").waitFor();
      await page.goto(origin+"/studio/fixture");
      await page.locator("#homeActiveScene").getByText("Cena A",{exact:true}).waitFor();
      assert.equal(await page.locator("#page-overview video,#page-overview iframe,#carbonHomePreview").count(),0);
      await nav("settings");assert.equal(await page.locator("#page-settings #transitionSettings").count(),0);
      await nav("scenes");await page.getByRole("button",{name:"Abrir editor de cenas",exact:true}).click();
      await page.waitForURL("**/scene-editor.html?room=fixture");
      // The theme survives navigation into the standalone real editor.
      await page.locator("#stage [data-layer]").first().waitFor();await verifyTheme("light","#f4f6f7","#00875a");
      assert.ok(await page.locator("#stage [data-layer]").count()>=1);
      if(process.env.BL_VISUAL_SCREENSHOTS==="1")await page.screenshot({path:"/tmp/bl-visual-"+width+"-light-editor.png"});
      await page.goto(origin+"/privacy");await verifyTheme("light","#f4f6f7","#00875a");
      await page.getByRole("heading",{name:"Política de Privacidade do Bob Lost Studio"}).waitFor();
      assert.equal(await page.getByText("Controlador Sintético",{exact:true}).first().isVisible(),true);
      await page.getByRole("link",{name:"Central de Privacidade",exact:true}).first().click();
      await page.waitForURL(origin+"/privacy-center");
      await page.getByRole("heading",{name:"Central de Privacidade",exact:true}).waitFor();
      await verifyTheme("light","#f4f6f7","#00875a");
      assert.ok(await page.evaluate(w=>document.documentElement.scrollWidth<=w+1,width));
      assert.equal(await page.locator('a[href="mailto:test@example.invalid"]').count(),1);
      assert.equal(await page.locator('a[href="/support?area=privacidade"]').count(),0);
      await page.getByRole("link",{name:"Política de Privacidade",exact:true}).click();
      await page.waitForURL(origin+"/privacy");
      await page.goto(origin+"/support");await verifyTheme("light","#f4f6f7","#00875a");
      await page.route("**/api/auth/me",route=>route.fulfill({status:401,body:"{}"}));
      await page.goto(origin+"/login");await verifyTheme("light","#f4f6f7","#00875a");
      assert.match(await page.locator("#googleLogin").getAttribute("href"),/^\/auth\/google/);
      await page.locator("#guestDashboard [data-guest-login]").first().click();
      if(width>height){const login=await page.locator("#googleLogin").boundingBox();assert.ok(login.y>=0&&login.y+login.height<=height+1);}
      if(process.env.BL_VISUAL_SCREENSHOTS==="1")await page.screenshot({path:"/tmp/bl-visual-"+width+"-light-login.png"});
      // The cold-start cover is self-contained; do not wait for a font or
      // stylesheet from the sleeping server before drawing it.
      const startup=readFileSync("public/startup.html","utf8");
      assert.doesNotMatch(startup,/bl-visual\/(?:visual\.css|theme\.js|font\.woff2)/);
      const boot=readFileSync("public/boot.html","utf8");
      assert.doesNotMatch(boot,/bl-visual\/(?:visual\.css|theme\.js|font\.woff2)/);
      await page.goto(origin+"/output/fixture");
      await page.waitForFunction(()=>document.documentElement.classList.contains("output-mode"));
      assert.equal(await page.locator("[data-bl],link[href*='bl-ui']").count(),0);
      await page.waitForFunction(()=>getComputedStyle(document.body).backgroundColor==="rgba(0, 0, 0, 0)");
      assert.deepEqual(errors,[]);
      await page.close();
      console.log("PASS real Studio UI: green/gray + green/white, "+width+"×"+height+", navigation, editor, login, support, privacy, Deck/Mod and unchanged transparent output.");
    }
  }finally{await browser.close();for(const c of ws.clients)c.terminate();ws.close();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
