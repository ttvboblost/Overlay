"use strict";
const {chromium}=require("playwright-core"),assert=require("node:assert/strict"),express=require("express");
const fs=require("node:fs"),{createServer}=require("node:http"),{once}=require("node:events"),{WebSocketServer}=require("ws");
const {renderStudioDocument}=require("../../server/studio-console");
const fixture=()=>({currentScene:"s",scenes:[{id:"s",name:"Jogo",orientation:"landscape"},{id:"other",name:"Sem câmera",orientation:"landscape"}],deck:["s","other"],
 layers:[{id:"cam",type:"camera",name:"Câmera da cena",sceneId:"s",cameraDeviceId:"cam1",cameraStreamId:"camera",visible:true,x:70,y:75,width:25,height:28},
 {id:"widget",type:"iframe",name:"VDO fixture",sceneId:"s",src:"https://widget.invalid/",visible:true,x:20,y:20,width:15,height:15}],
 settings:{globalCamera:{enabled:false,x:80,y:80,width:25,height:25,mirror:true}}});
let state=fixture();
const html=fs.readFileSync("public/index.html","utf8");
const app=express();app.use(express.json());
app.get("/studio/:room",(_,res)=>res.type("html").send(renderStudioDocument(html,{consoleEnabled:true,activeLive:true,recordingFacecam:true})));
app.get("/output/:room",(_,res)=>res.type("html").send(html.replace("</head>",'<script>window.__BOB_LOST_OUTPUT_BOOT__='+JSON.stringify(state)+'</script></head>')));
app.get("/api/live/destinations",(_,res)=>res.json({destinations:[{id:"custom",name:"RTMPS fixture",ready:true,auto:false,keyMasked:"••••1234"}]}));
app.use("/api",(_,res)=>res.json({authenticated:true,user:{role:"user"},state,connections:[],channels:[],messages:[]}));
app.use(express.static("public"));
const server=createServer(app),wss=new WebSocketServer({server});
wss.on("connection",w=>{w.send(JSON.stringify({type:"state",state}));w.on("message",raw=>{
 let m;try{m=JSON.parse(raw);}catch{return;}
 if(m.type==="update"&&m.state){state=m.state;w.send(JSON.stringify({type:"saved"}));}
});});
(async()=>{
 server.listen(0,"127.0.0.1");await once(server,"listening");const origin="http://127.0.0.1:"+server.address().port;
 const browser=await chromium.launch({executablePath:process.env.CHROME_PATH,args:["--no-sandbox"]});
 try{
 for(const scenario of ["live-before","record-before","live-auto","record-auto","live-global","record-global","live-controller","live-after","record-after"]){
   state=fixture();
   if(scenario.endsWith("global")){
     state.currentScene="other";state.settings.globalCamera.enabled=true;
   }else if(scenario.endsWith("controller")){
     state.currentScene="other";state.settings.globalCamera.enabled=true;state.layers[0].facingMode="user";
   }else if(scenario.endsWith("auto")){
     // The saved lens must start automatically, even on a camera-free scene.
     state.currentScene="other";state.layers[0].facingMode="user";
   }else if(scenario.endsWith("after")){
     // An old unrecognized device must not silently pick a different lens.
     state.layers[0].cameraDeviceId="retired-device";
   }
   const page=await browser.newPage({viewport:{width:412,height:860},isMobile:true,hasTouch:true,serviceWorkers:"block"});
   page.setDefaultTimeout(12000);
   await page.route("**/*",r=>new URL(r.request().url()).origin===origin?r.continue():r.fulfill({contentType:"text/html",body:"<p>fixture web source</p>"}));
   await page.addInitScript(()=>{
     window.calls=[];window.cameraStreams=[];window.nativeOptions=null;
     Object.defineProperty(document,"hasFocus",{value:()=>true});
     const caps={nativeSceneCamera:true,nativeScreenFacecam:true,sourceVideoFilters:true,screenComposition:true,localRecording:true,recordingFacecamA01:true,canDrawOverlays:true,internalAudio:true,recommended:"720p30",tier:"mid",ramMb:3800,freeRamMb:800,hardware1080p30:true};
     let status={state:"idle",source:"screen"},armed=null;const listeners=new Map();
     const emit=()=>listeners.get("liveState")?.(status);
     window.Capacitor={isNativePlatform:()=>true,getPlatform:()=>"android",Plugins:{App:{addListener:async()=>({remove:async()=>{}}),getLaunchUrl:async()=>null},BobLive:{
       getCapabilities:async()=>caps,getStatus:async()=>status,requestFacecamPermission:async()=>({granted:true}),
       addListener:async(type,fn)=>{listeners.set(type,fn);return {remove:async()=>listeners.delete(type)};},
       setFacecamConfig:async(opts)=>{window.calls.push({type:"facecam",opts,webAlive:cameraStreams.some(s=>s.active)});armed=opts.enabled?opts:null;
         status={...status,facecamState:armed?(status.state==="idle"?"armed":"active"):"off",facecamFacing:armed?.facing,facecamSceneCamera:armed?.sceneCamera===true};return status;},
       start:async opts=>{window.nativeOptions=opts;window.calls.push({type:"start",webAlive:cameraStreams.some(s=>s.active)});status={state:"live",source:"screen",overlayEnabled:true,facecamState:armed?"active":"off",facecamFacing:armed?.facing};emit();return {ok:true};},
       startRecording:async opts=>{window.nativeOptions=opts;window.calls.push({type:"record",webAlive:cameraStreams.some(s=>s.active)});status={state:"recording",recording:true,source:"screen",overlayEnabled:true,facecamState:armed?"active":"off",facecamFacing:armed?.facing};return {ok:true};},
       stop:async()=>{status={state:"idle",source:"screen"};armed=null;emit();return {};}
     }}};
     navigator.permissions.query=async()=>({state:"granted"});
     navigator.mediaDevices.enumerateDevices=async()=>[{kind:"videoinput",label:"Camera 1, facing front",deviceId:"cam1"}];
     navigator.mediaDevices.getUserMedia=async opts=>{if(!opts.video||opts.audio!==false)throw Error("Synthetic camera only");
       const c=document.createElement("canvas");c.width=320;c.height=240;c.getContext("2d").fillRect(0,0,320,240);
       const stream=c.captureStream(5),track=stream.getVideoTracks()[0];Object.defineProperty(track,"getSettings",{value:()=>({deviceId:"cam1",facingMode:"user",width:320,height:240,frameRate:5})});
       cameraStreams.push(stream);return stream;};
     window.RTCPeerConnection=class{constructor(){this.senders=[];}getSenders(){return this.senders;}addTrack(track){this.senders.push({track,replaceTrack:async t=>{this.senders[0].track=t;}})}close(){}};
   });
   if(scenario.endsWith("global"))await page.addInitScript(()=>localStorage.setItem("bls.frontCamera.v1:pilot_room","1"));
   if(scenario.endsWith("auto"))await page.addInitScript(()=>localStorage.setItem("bls.sceneCamera.v1:pilot_room",JSON.stringify({device:"cam1",facing:"front"})));
   await page.goto(origin+"/studio/pilot_room");
   if(scenario.endsWith("auto")||scenario.endsWith("global"))await page.waitForFunction(()=>window.BobStudioLocalSceneCamera?.intent?.()?.facing==="front");
   const openOverlays=async()=>{await page.locator("#zipMenuButton").click();await page.locator('#zipMenuDrawer [data-page="overlays"]').click();};
   const select=page.locator("#nativeCameraDevice"),activate=page.locator("#refreshNativeCameras");
   if(scenario.endsWith("before")){
     await openOverlays();await select.selectOption("cam1");await activate.click();
     await page.waitForFunction(()=>window.BobStudioLocalSceneCamera?.intent?.()?.facing==="front");
     assert.equal(await page.evaluate(()=>cameraStreams.length),1);
   }
   await page.locator('#studioBottomNav [data-bl-nav="live"]').click();
   await page.locator("#page-live #blsLiveFab").click();
   let dialog=page.getByRole("dialog",{name:"Transmissão ao vivo"});
   if(scenario.startsWith("record")){await dialog.getByRole("button",{name:"Gravar",exact:true}).click();dialog=page.getByRole("dialog",{name:"Gravar no celular"});}
   else await dialog.getByRole("button",{name:/RTMPS fixture/}).waitFor();
   await dialog.getByRole("button",{name:scenario.startsWith("record")?"INICIAR GRAVAÇÃO":"INICIAR LIVE",exact:true}).click();
   await page.waitForFunction(()=>window.nativeOptions!==null);
   await dialog.getByRole("button",{name:scenario.startsWith("record")?"PARAR GRAVAÇÃO":"ENCERRAR LIVE",exact:true}).waitFor();
   if(scenario.endsWith("before")||scenario.endsWith("auto")||scenario.endsWith("global")){
     const setup=await page.evaluate(()=>({opts:nativeOptions,calls}));
     assert.match(setup.opts.overlayUrl,/facecam=g42&sceneCamera=1/);
     assert.equal(setup.calls[0].type,"facecam");assert.equal(setup.calls[0].opts.sceneCamera,true);
     assert.equal(setup.calls[0].opts.facing,"front");assert.equal(setup.calls[0].webAlive,false);
     assert.equal(setup.calls[1].webAlive,false);
     if(scenario.endsWith("auto")||scenario.endsWith("global"))assert.equal(await page.evaluate(()=>cameraStreams.length),0);
   }else if(scenario.endsWith("controller")){
     const got=await page.evaluate(()=>({calls,streams:cameraStreams.length}));
     assert.equal(got.streams,0);assert.ok(!got.calls.some(c=>c.type==="facecam"&&c.opts.enabled));
   }else{
     // The live dialog can be closed without stopping its native session.
     await page.keyboard.press("Escape");
     await openOverlays();await select.selectOption("cam1");await activate.click();
     await page.waitForFunction(()=>calls.some(c=>c.type==="facecam"&&c.opts.sceneCamera===true));
     const got=await page.evaluate(()=>({calls,streams:cameraStreams.length}));
     const Started=got.calls.findIndex(c=>c.type===(scenario.startsWith("record")?"record":"start"));
     const Activated=got.calls.findIndex(c=>c.type==="facecam"&&c.opts.sceneCamera===true);
     assert.ok(Started>=0&&Activated>Started);
     assert.equal(got.calls[Activated].opts.facing,"front");assert.equal(got.streams,0);
     assert.equal(got.calls[Activated].webAlive,false);
   }
   await page.close();
   console.log("PASS "+scenario+" native scene camera hand-off");
 }
 // Separately verify actual output document: scene camera placement with global off,
 // no DOM camera, no interference with the VDO/Ninja-style Web Source.
 state=fixture();
 const output=await browser.newPage({serviceWorkers:"block"});
 await output.route("**/*",r=>new URL(r.request().url()).origin===origin?r.continue():r.fulfill({contentType:"text/html",body:"fixture"}));
 await output.goto(origin+"/output/pilot_room?native=1&facecam=g42&sceneCamera=1&hideCamera=1");
 await output.waitForFunction(()=>window.BobNativeFacecamVisible===true);
 assert.deepEqual(await output.evaluate(()=>window.BobNativeFacecamPlacement),{x:70,y:75,width:25,height:28});
 assert.equal(await output.locator("#output video").count(),0);
 assert.equal(await output.locator('#output iframe').count(),1);
 state.settings.globalCamera.enabled=true;
 for(const [i,scene] of ["other","s","other","s","other","s"].entries()){
  state.currentScene=scene;state.scenes.find(v=>v.id===scene).orientation=i%2===0?"portrait":"landscape";
  for(const socket of wss.clients)socket.send(JSON.stringify({type:"state",state}));
  await output.waitForFunction(expected=>window.BobNativeFacecamVisible===expected,scene==="s");
  assert.equal(await output.locator("#output video").count(),0);
 }
 state.settings.globalCamera.nativeCaptureEnabled=false;
 for(const socket of wss.clients)socket.send(JSON.stringify({type:"state",state}));
 await output.waitForFunction(()=>window.BobNativeFacecamVisible===true&&window.BobNativeFacecamCaptureEnabled===false);
 state.settings.globalCamera.nativeCaptureEnabled=true;
 for(const socket of wss.clients)socket.send(JSON.stringify({type:"state",state}));
 await output.waitForFunction(()=>window.BobNativeFacecamCaptureEnabled===true);
 await output.close();
 console.log("PASS native output uses authored scene geometry, independently of global config and Web Sources");
 }finally{await browser.close();for(const w of wss.clients)w.terminate();wss.close();server.close();}
})().catch(e=>{console.error(e);process.exit(1);});
