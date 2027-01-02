"use strict";
const path=require("node:path"),fs=require("node:fs"),assert=require("node:assert/strict"),express=require("express"),{WebSocketServer}=require("ws"),{chromium}=require("playwright-core"),{createServer}=require("node:http"),{once}=require("node:events");
const {renderStudioDocument}=require("../../server/studio-console"),{updateDeckFacecam}=require("../../server/deck-facecam");
let state={currentScene:"A",scenes:[{id:"A",name:"Scene A",orientation:"landscape"},{id:"B",name:"Scene B",orientation:"landscape"}],layers:[],deck:["A","B"],settings:{}};
const app=express();app.get("/studio/:room",(_,res)=>res.type("html").send(renderStudioDocument(fs.readFileSync("public/index.html","utf8"),{consoleEnabled:true})));
app.use("/api",(req,res)=>res.json({authenticated:true,user:{role:"user"},state,connections:[],channels:[],messages:[]}));
app.use(express.static("public"));
const server=createServer(app),wss=new WebSocketServer({noServer:true});let publisher=null,upgrades=0,filterRequests=0;
// The controller can receive the HTTP state before the WebSocket handshake.
// Exercise that ordering explicitly instead of relying on runner timing.
server.on("upgrade",(req,socket,head)=>{
 const finish=()=>{if(!socket.destroyed)wss.handleUpgrade(req,socket,head,w=>wss.emit("connection",w,req));};
 if(++upgrades===2)setTimeout(finish,1200);else finish();
});
const broadcast=()=>{for(const w of wss.clients)if(w.readyState===1)w.send(JSON.stringify({type:"state",state}));};
wss.on("connection",w=>{
 w.send(JSON.stringify({type:"state",state}));
 w.on("message",raw=>{const m=JSON.parse(raw);
 if(m.type==="camera-publisher-claim"){const ok=!publisher||publisher===w;if(ok)publisher=w;w.send(JSON.stringify({type:"camera-publisher-result",ok,requestId:m.requestId}));}
 if(m.type==="camera-publisher-release"&&publisher===w)publisher=null;
 if(m.type==="deck-facecam"){if(m.scope==="global-filters")filterRequests++;const updated=updateDeckFacecam(state,m);if(updated){state=updated;broadcast();}w.send(JSON.stringify({type:"deck-facecam-result",requestId:m.requestId,ok:Boolean(updated)}));}
 });
 w.on("close",()=>{if(publisher===w)publisher=null;});
});
(async()=>{
 server.listen(0,"127.0.0.1");await once(server,"listening");const origin="http://127.0.0.1:"+server.address().port;
 const browser=await chromium.launch({...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{channel:"chrome"}),args:["--no-sandbox"]});
 try{
  async function newContext(){
   const ctx=await browser.newContext({viewport:{width:360,height:800},hasTouch:true,isMobile:true,serviceWorkers:"block"});
   await ctx.route("**/*",r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
   await ctx.addInitScript(()=>{
     window.cameraCalls=[];
     window.Capacitor={isNativePlatform:()=>true,getPlatform:()=>"android",Plugins:{BobLive:{getStatus:async()=>({state:"idle"}),getCapabilities:async()=>({cameraPermissionGranted:true})}}};
     navigator.permissions.query=async()=>({state:"granted"});
     navigator.mediaDevices.getUserMedia=async opts=>{
      if(!opts.video||opts.audio!==false)throw Error("fixture disallows non-camera acquisition");
      cameraCalls.push(opts);
      const canvas=document.createElement("canvas");canvas.width=320;canvas.height=240;
      const ctx=canvas.getContext("2d");ctx.fillStyle="#0f0";ctx.fillRect(0,0,320,240);
      const stream=canvas.captureStream(10);window.fixtureCamera=stream;
      setInterval(()=>{ctx.fillStyle="#00f";ctx.fillRect(0,0,320,240);},100);
      return stream;
     };
     window.RTCPeerConnection=class {constructor(){this.senders=[];}getSenders(){return this.senders;}addTrack(track){this.senders.push({track,replaceTrack:async t=>{this.senders[0].track=t;}})}close(){}};
   });
   return ctx;
  }
  const camera=await newContext(),page=await camera.newPage();
  await page.goto(origin+"/studio/roomA");const role=page.locator("#globalCameraLocalToggle");
  await role.waitFor();await page.waitForFunction(()=>!document.getElementById("globalCameraLocalToggle").disabled);
  assert.equal(await page.evaluate(()=>cameraCalls.length),0);
  await role.click();await page.waitForFunction(()=>document.getElementById("globalCameraLocalToggle").getAttribute("aria-pressed")==="true");
  assert.equal(await page.evaluate(()=>cameraCalls.length),1);assert.equal(state.settings.globalCamera.enabled,true);
  assert.equal(await page.evaluate(()=>cameraCalls[0].video.facingMode.exact),"user");
  assert.equal(await page.evaluate(()=>localStorage.getItem("bls.frontCamera.v1:roomA")),"1");
  assert.equal(await page.locator("#page-overview video,#carbonHomePreview").count(),0);
  // Rendering is absent from Home; the global camera still publishes live.
  assert.equal(await page.evaluate(()=>fixtureCamera.getVideoTracks()[0].readyState),"live");
  await page.getByRole("button",{name:"Filtros da câmera",exact:true}).click();
  await page.waitForFunction(()=>document.querySelector(".source-filter-dialog video")?.srcObject===window.fixtureCamera);
  await page.locator(".source-filter-dialog").getByRole("button",{name:"Fechar",exact:true}).click();
  const ctrl=await newContext(),control=await ctrl.newPage();await control.goto(origin+"/studio/roomA");
  await control.locator("#globalCameraLocalToggle").waitFor();
  // HTTP fallback can render cached room controls before the controller receives
  // its authorized WebSocket state. Wait for the same readiness used by the
  // camera button above; a fixed elapsed delay is not a synchronization signal.
  await control.waitForFunction(()=>document.getElementById("globalCameraLocalToggle")?.disabled===false);
  assert.equal(await control.evaluate(()=>cameraCalls.length),0);
  // Controller may edit the room-wide camera look without opening a new camera or changing visibility.
  await control.getByRole("button",{name:"Filtros da câmera",exact:true}).click();
  const catalog=control.locator(".source-filter-dialog");
  await catalog.getByLabel("Presets de cor").selectOption("vibrante");
  await catalog.getByRole("button",{name:"Aplicar preset",exact:true}).click();
  await catalog.getByText("Filtros salvos nesta fonte.").waitFor();
  assert.equal(await catalog.getByLabel("Presets de cor").inputValue(),"vibrante");
  assert.equal(state.settings.globalCamera.enabled,true);
  assert.equal(state.settings.globalCamera.videoFilters[0].params.saturation,20);
  assert.equal(filterRequests,1);
  await catalog.getByRole("button",{name:"Fechar",exact:true}).click();
  assert.equal(await control.evaluate(()=>cameraCalls.length),0);
  assert.equal(await page.evaluate(()=>cameraCalls.length),1);
  state={...state,currentScene:"B"};broadcast();await page.waitForTimeout(100);
  assert.equal(await page.evaluate(()=>fixtureCamera.getVideoTracks()[0].readyState),"live");
  assert.equal(await page.evaluate(()=>cameraCalls.length),1);
  await page.close();await new Promise(r=>setTimeout(r,100));
  const reopened=await camera.newPage();await reopened.goto(origin+"/studio/roomA");
  await reopened.waitForFunction(()=>document.getElementById("globalCameraLocalToggle")?.getAttribute("aria-pressed")==="true");
  assert.equal(await reopened.evaluate(()=>cameraCalls.length),1);
  await reopened.locator("#globalCameraLocalToggle").click();
  await reopened.waitForFunction(()=>fixtureCamera.getVideoTracks()[0].readyState==="ended");
  assert.equal(await reopened.evaluate(()=>localStorage.getItem("bls.frontCamera.v1:roomA")),"0");
  console.log("PASS Home camera-role button, local permission marker, scene-independent capture, automatic reopen, controller no acquisition and stop.");
 }finally{await browser.close();for(const w of wss.clients)w.terminate();wss.close();server.close();}
})().catch(e=>{console.error(e);process.exit(1);});
