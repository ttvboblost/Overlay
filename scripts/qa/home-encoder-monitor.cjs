"use strict";
const {chromium}=require("playwright-core"),assert=require("node:assert/strict"),express=require("express");
const {WebSocketServer}=require("ws"),{createServer}=require("node:http"),{once}=require("node:events"),{readFileSync}=require("node:fs");
const {renderStudioDocument}=require("../../server/studio-console");
const app=express(),base=readFileSync("public/index.html","utf8");
const state={currentScene:"a",scenes:[{id:"a",name:"Cena",orientation:"landscape"}],deck:["a"],settings:{},layers:[{id:"overlay",type:"text",sceneId:"a",text:"Texto da composição",x:50,y:50,width:50,height:20}]};
let remoteRequests=0;
app.get("/studio/:room",(_,res)=>res.type("html").send(renderStudioDocument(base,{consoleEnabled:true,activeLive:true})));
app.get("/api/live/status",(req,res)=>{if(req.query.preview==="1")remoteRequests++;res.json({ok:true,live:false,state:"unknown"});});
app.get("/api/live/recording/status",(req,res)=>{if(req.query.preview==="1")remoteRequests++;res.json({ok:true,state:"recording",frame:"/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDABcQERQRDhcUEhQaGBcbIjklIh8fIkYyNSk5UkhXVVFIUE5bZoNvW2F8Yk5QcptzfIeLkpSSWG2grJ+OqoOPko3/2wBDARgaGiIeIkMlJUONXlBejY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY3/wAARCABaAKADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDFooorcxCiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooA//Z"});});
app.use("/api",(_,res)=>res.json({authenticated:true,user:{role:"user"},state,connections:[],channels:[],messages:[],assets:[]}));
app.use(express.static("public"));
const server=createServer(app),wss=new WebSocketServer({server});
wss.on("connection",ws=>ws.send(JSON.stringify({type:"state",state})));
(async()=>{
 server.listen(0,"127.0.0.1");await once(server,"listening");
 const origin="http://127.0.0.1:"+server.address().port;
 const browser=await chromium.launch({...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{channel:"chrome"}),args:["--no-sandbox"]});
 try{
  const page=await browser.newPage({viewport:{width:360,height:780},hasTouch:true,isMobile:true,serviceWorkers:"block"});
  await page.route("**/*",r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
  await page.addInitScript(()=>{
   window.encoderState="live";window.samples=0;window.cameraPrompts=0;
   const makeFrame=()=>{const c=document.createElement("canvas");c.width=160;c.height=90;const x=c.getContext("2d");x.fillStyle="#19324f";x.fillRect(0,0,160,90);x.fillStyle="gold";x.fillRect(20,20,100,50);return c.toDataURL("image/jpeg").split(",")[1];};
   if(navigator.mediaDevices)navigator.mediaDevices.getUserMedia=()=>{window.cameraPrompts++;return Promise.reject(Error("Not permitted"));};
   window.Capacitor={isNativePlatform:()=>true,getPlatform:()=>"android",Plugins:{BobLive:{
    getCapabilities:async()=>({localLivePreview:true,localRecording:true,tier:"mid",recommended:"720p30"}),
    getStatus:async()=>({state:window.encoderState,source:"screen",recording:window.encoderState==="recording"}),
    sampleLivePreview:async()=>{window.samples++;return {status:"ready",jpeg:makeFrame()};},
    addListener:async()=>({remove:async()=>{}})
   }}};
  });
  await page.goto(origin+"/studio/fixture");
  const navigate=async id=>{await page.locator("#zipMenuButton").click();await page.locator('#zipMenuDrawer [data-page="'+id+'"]').click();};
  await page.locator("#homeActiveScene").getByText("Cena",{exact:true}).waitFor();
  assert.equal(await page.locator("#page-overview video,#page-overview iframe,#page-overview #liveCompositionPreview").count(),0);
  assert.equal(await page.evaluate(()=>window.samples),0);
  await page.locator("#homeProductionStatus").getByText("AO VIVO",{exact:true}).waitFor();
  await navigate("live");
  const home=page.locator("#page-live"),frame=home.getByRole("img",{name:"Imagem atual da transmissão ou gravação"});
  await frame.waitFor();await page.waitForFunction(()=>document.querySelector('img[alt="Imagem atual da transmissão ou gravação"]')?.naturalWidth===160);
  await home.getByText("Imagem real do encoder deste celular · sem áudio",{exact:true}).waitFor();
  assert.equal(await page.locator("#liveCompositionPreview").isVisible(),false);
  assert.equal(await page.evaluate(()=>window.cameraPrompts),0);
  assert.equal(remoteRequests,0);
  await navigate("scenes");
  const count=await page.evaluate(()=>window.samples);await page.waitForTimeout(3400);
  assert.equal(await page.evaluate(()=>window.samples),count);
  await navigate("overview");assert.equal(await frame.isVisible(),false);await navigate("live");await frame.waitFor();
  await page.setViewportSize({width:800,height:360});assert.ok(await frame.isVisible());
  await page.evaluate(()=>window.encoderState="recording");await page.waitForFunction(n=>window.samples>n,count);
  await page.evaluate(()=>window.encoderState="idle");
  await frame.waitFor({state:"hidden",timeout:7000});
  await page.locator("#liveCompositionPreview").getByText("Texto da composição",{exact:true}).waitFor();
  await home.getByRole("button",{name:"Ver retorno de outro celular"}).click();
  await home.getByText("Imagem real da gravação no outro celular · sem áudio",{exact:true}).waitFor();
  assert.ok(remoteRequests>0);
  await navigate("scenes");const after=remoteRequests;await page.waitForTimeout(5300);assert.equal(remoteRequests,after);
  console.log("PASS Live Stream real local encoder frame; Home status-only, no camera prompt, orientation, recording/idle transitions and opt-in remote preview only when visible.");
 }finally{await browser.close();for(const c of wss.clients)c.terminate();wss.close();server.close();}
})().catch(e=>{console.error(e);process.exit(1);});
