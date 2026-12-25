"use strict";
const {chromium}=require("playwright-core");
const {once}=require("node:events");
const assert=require("node:assert/strict");
const express=require("express");
const {WebSocketServer}=require("ws");
const {createServer}=require("node:http");
const path=require("node:path");

const publicRoot=process.env.PUBLIC_ROOT || path.resolve("public");
const patched=process.env.BASELINE!=="1";
const state={currentScene:"first",scenes:[{id:"first",name:"Live",orientation:"landscape"}],deck:["first"],cameraUrl:"",layers:[],settings:{},updatedAt:1};
const domain="https://library-fixture.invalid";
const gif=Buffer.from("R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==","base64");
const asset=(name,mime,size)=>({name,mime,size,path:"room/"+name,url:domain+"/storage/v1/object/public/studio-assets/room/"+name});
let items=[
  ...[8,9,7,10].map(mib=>mib*1024*1024).map((n,i)=>asset("overlay-"+i+".gif","image/gif",n)),
  asset("stinger.mp3","audio/mpeg",18000)
];
let operations=[],media=[],writes=[],uploads=0;
const app=express();app.use(express.json());
app.post("/api/studio-sync",(req,res)=>{
 const {action,roomKey,name}=req.body;
 assert.equal(roomKey,"asset_test");
 operations.push(action);
 if(action==="load")return res.json({state});
 if(action==="list-assets")return res.json({assets:items});
 if(action==="create-upload")return res.json({projectUrl:domain,bucket:"studio-assets",path:"room/"+name,token:"fixture_token"});
 if(action==="delete-asset"){items=items.filter(item=>item.path!==req.body.path);return res.json({ok:true});}
 return res.sendStatus(400);
});
app.get("/studio/:room",(_,res)=>res.sendFile(path.join(publicRoot,"index.html")));
app.use("/api",(_,res)=>res.json({authenticated:true,user:{role:"user"},state,connections:[],channels:[],messages:[]}));
app.use(express.static(publicRoot));
const server=createServer(app),wss=new WebSocketServer({server});
wss.on("connection",ws=>{
 ws.send(JSON.stringify({type:"state",state}));
 ws.on("message",raw=>{try{const msg=JSON.parse(raw);if(msg.state)writes.push(msg.state);ws.send(JSON.stringify({type:"saved"}));}catch{}});
});

(async()=>{
 server.listen(0,"127.0.0.1");await once(server,"listening");
 const origin="http://127.0.0.1:"+server.address().port;
 const browser=await chromium.launch({executablePath:process.env.CHROME_PATH,args:["--no-sandbox"]});
 try {
   const page=await browser.newPage({viewport:{width:390,height:800},hasTouch:true,isMobile:true,serviceWorkers:"block"});
   const errors=[];page.on("pageerror",err=>errors.push(err.message));
   await page.route("https://**/*",r=>r.abort());
   await page.route(domain+"/**",async r=>{
     if(r.request().method()==="PUT"){
       uploads++;items=[asset("uploaded.gif","image/gif",gif.length),...items];
       return r.fulfill({status:200,headers:{"Access-Control-Allow-Origin":"*"},body:""});
     }
     if(r.request().method()==="OPTIONS")return r.fulfill({status:204,headers:{"Access-Control-Allow-Origin":"*","Access-Control-Allow-Methods":"PUT","Access-Control-Allow-Headers":"content-type,x-upsert"}});
     media.push(r.request().url().split("/").pop());
     return r.fulfill({contentType:r.request().url().endsWith(".gif")?"image/gif":"audio/mpeg",body:r.request().url().endsWith(".gif")?gif:Buffer.from([0]),headers:{"Cache-Control":"no-store"}});
   });
   await page.goto(origin+"/studio/asset_test?tab=overlays");
   assert.equal(page.url(),origin+"/studio/asset_test?tab=overlays");
   await page.locator("#dashboardPages").waitFor({state:"attached"});
   await page.locator("#page-overview").waitFor();
   if(!patched){
      await page.waitForFunction(()=>document.querySelectorAll("#assetList img").length===5);
      await page.waitForTimeout(300);
      assert.deepEqual(operations,["load","list-assets"]);
      assert.equal(media.length,5);
      console.log("BASELINE startup hidden library:",JSON.stringify({operations,media}));
      return;
   }
   await page.waitForTimeout(350);
   assert.deepEqual(operations,[]);
   assert.deepEqual(media,[]);
   const navigate=async id=>{
     await page.locator("#studioHamburgerButton").click();
     await page.locator('#studioMenuDrawer [data-page="'+id+'"]').click();
   };
   await navigate("deck");
   await page.waitForTimeout(250);
   assert.deepEqual(operations,[]);assert.deepEqual(media,[]);
   await navigate("overlays");
   await page.locator("#assetList .asset").first().waitFor();
   assert.deepEqual(operations,["list-assets"]);
   assert.equal(await page.locator("#assetList img[loading=lazy]").count(),4);
   assert.equal(await page.locator("#assetList img[src$='.mp3']").count(),0);
   const audio=page.locator("#assetList .asset").filter({hasText:"stinger.mp3"});
   assert.ok(await audio.getByRole("button",{name:"Usar"}).isEnabled());
   await page.locator("#assetList img").first().scrollIntoViewIfNeeded();
   await page.waitForFunction(()=>document.querySelector("#assetList img").naturalWidth===1);
   assert.ok(media.every(n=>n.endsWith(".gif")));
   await navigate("overview");await navigate("overlays");
   assert.deepEqual(operations,["list-assets"]);
   await page.locator("#refreshAssets").click();
   await page.waitForFunction(()=>document.querySelectorAll("#assetList .asset").length===5);
   assert.deepEqual(operations,["list-assets","list-assets"]);
   await page.locator("#assetFile").setInputFiles({name:"uploaded.gif",mimeType:"image/gif",buffer:gif});
   await page.locator("#uploadAsset").click();
   await page.getByText("uploaded.gif",{exact:true}).waitFor();
   assert.equal(uploads,1);assert.deepEqual(operations,["list-assets","list-assets","create-upload","list-assets"]);
   const uploaded=page.locator("#assetList .asset").filter({hasText:"uploaded.gif"});
   await uploaded.getByRole("button",{name:"Usar"}).click();
   await page.waitForFunction(()=>document.querySelectorAll("#editorStage img").length===1);
   assert.ok(writes.some(s=>s.layers.some(layer=>layer.src===domain+"/storage/v1/object/public/studio-assets/room/uploaded.gif")));
   page.on("dialog",d=>d.accept());
   await uploaded.getByRole("button",{name:"Excluir"}).click();
   await uploaded.waitFor({state:"detached"});
   assert.deepEqual(operations,["list-assets","list-assets","create-upload","list-assets","delete-asset","list-assets"]);
   assert.ok(media.every(n=>n.endsWith(".gif")));
   assert.deepEqual(errors,[]);
   console.log("PATCH startup/Deck: 0 library API calls, 0 media requests. First visit/manual refresh/reopen/use/upload/delete preserved; audio excluded from thumbnails.",JSON.stringify({operations,media,uploads}));
 }finally{await browser.close();wss.close();server.close();}
})().catch(err=>{console.error(err);process.exit(1)});
