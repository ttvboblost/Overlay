"use strict";
const {chromium}=require("playwright-core"),assert=require("node:assert/strict"),express=require("express"),{createServer}=require("node:http"),{once}=require("node:events");
const app=express();
app.get("/",(_,r)=>r.redirect("/login?next=%2F"));
app.get("/studio/:room",(q,r)=>r.redirect("/login?next="+encodeURIComponent(q.originalUrl)));
app.get("/admin/support",(_,r)=>r.redirect("/login?next=%2Fadmin%2Fsupport"));
app.get("/login",(_,r)=>r.sendFile("public/login.html",{root:process.cwd()}));
app.get("/api/auth/me",(_,r)=>r.status(401).json({authenticated:false}));
app.use(express.static("public"));
const server=createServer(app);
(async()=>{
 server.listen(0,"127.0.0.1");await once(server,"listening");const origin="http://127.0.0.1:"+server.address().port;
 const browser=await chromium.launch({...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{channel:"chrome"}),args:["--no-sandbox"]});
 try{
  for(const [mode,viewport] of [["browser",{width:360,height:800}],["browser",{width:800,height:360}],["pwa",{width:360,height:800}],["pwa",{width:800,height:360}],["native",{width:360,height:800}],["native",{width:800,height:360}]]){
   const context=await browser.newContext({viewport,isMobile:true,hasTouch:true,serviceWorkers:"block"}),page=await context.newPage();
   const requests=[],errors=[];page.on("request",r=>requests.push(new URL(r.url()).pathname));page.on("pageerror",e=>errors.push(e.message));
   await page.route("**/*",r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
   if(mode==="pwa")await page.addInitScript(()=>{Object.defineProperty(navigator,"standalone",{get:()=>true});});
   if(mode==="native")await page.addInitScript(()=>{window.Capacitor={isNativePlatform:()=>true,getPlatform:()=>"android",platform:"android",Plugins:{}};});
   await page.goto(origin+"/");
   await page.getByRole("heading",{name:"Explore antes de entrar"}).waitFor();
   assert.ok(await page.locator("#guestDashboard").isVisible());
   assert.ok(await page.getByRole("heading",{name:"Início",exact:true}).isVisible());
   assert.equal(await page.locator("#guestLoginPanel").isVisible(),false);
   const purpose=page.locator('section[aria-labelledby="guest-purpose-title"]');
   assert.ok(await purpose.isVisible());
   assert.match(await purpose.textContent(),/API YouTube Data v3/);
   assert.match(await purpose.textContent(),/inteligência artificial/);
   assert.equal(await purpose.getByRole("link",{name:"Política de Privacidade"}).getAttribute("href"),"/privacy");

   assert.equal(await page.locator("video,iframe,#studio,#androidUpdateLoginHost iframe").count(),0);
   assert.equal(await page.locator("#installApp").isVisible(),mode==="browser");
   assert.equal(await page.locator("#installAppHint").isVisible(),mode==="browser");
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
   await page.locator("#guestDashboard .guest-quick button").first().click();
   await page.getByRole("dialog",{name:"Entre no seu estúdio"}).waitFor();
   const google=page.locator("#googleLogin");
   assert.ok(await google.isVisible());
   assert.equal(await google.getAttribute("href"),mode==="native"?"#":"/auth/google?next=%2F");
   assert.equal(requests.filter(x=>x.startsWith("/api/")&&!["/api/auth/me","/api/android-update/status"].includes(x)).length,0);
   await page.locator("#guestLoginClose").click();
   assert.equal(await page.locator("#guestLoginPanel").isVisible(),false);
   await page.goto(origin+"/studio/private_fixture?tab=deck");
   assert.equal(await page.locator("#installApp").isVisible(),mode==="browser");
   assert.equal(await page.locator("#studio").count(),0);
   assert.equal(await page.locator("#googleLogin").getAttribute("href"),mode==="native"?"#":"/auth/google?next="+encodeURIComponent("/studio/private_fixture?tab=deck"));
   assert.deepEqual(errors,[]);
   await context.close();
   console.log("PASS guest ",mode,viewport.width+"x"+viewport.height,"no private data/media, real Google href, install policy, validated return path");
  }
 }finally{await browser.close();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
