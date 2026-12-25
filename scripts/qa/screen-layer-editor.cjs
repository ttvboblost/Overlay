"use strict";
const assert=require("node:assert/strict"),{readFileSync}=require("node:fs"),path=require("node:path"),vm=require("node:vm"),{chromium}=require("playwright-core");
const {sceneVersions,applySceneEdit}=require("../../server/scene-edit");
const {projectSceneLayerFields}=require("../../server/scene-layer-fields");
const {nativeScreenPlacement}=require("../../public/scene-output-geometry");
const server=readFileSync("server.js","utf8");
const sanitize=vm.runInNewContext(server.slice(server.indexOf("function sanitizeState"),server.indexOf("function send(ws,payload)"))+"\nsanitizeState",{projectSceneLayerFields,URL});
const origin="http://127.0.0.1:38003",mime={".html":"text/html",".js":"text/javascript",".css":"text/css",".svg":"image/svg+xml"};
(async()=>{
 const browser=await chromium.launch({...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{channel:"chrome"}),args:["--no-sandbox"]});
 try{
 for(const orientation of ["landscape","portrait"]){
  let state={currentScene:"s",scenes:[{id:"s",name:"Fixture",orientation}],layers:[{id:"text",type:"text",sceneId:"s",text:"Overlay",name:"Overlay",x:90,y:10,width:10,height:10}],deck:[],settings:{}};
  const page=await browser.newPage({viewport:{width:412,height:915},isMobile:true,hasTouch:true,serviceWorkers:"block"});
  const errors=[];page.on("pageerror",e=>errors.push(e.message));
  await page.addInitScript(()=>{window.permissionCalls=0;for(const name of ["getUserMedia","getDisplayMedia"])if(navigator.mediaDevices)Object.defineProperty(navigator.mediaDevices,name,{value:()=>{window.permissionCalls++;throw Error("Do not capture in editor");}});});
  await page.routeWebSocket(u=>u.pathname==="/ws/fixture",ws=>{
   ws.onMessage(raw=>{const msg=JSON.parse(raw);if(msg.type!=="scene-edit")return;const result=applySceneEdit(state,msg,sanitize);assert.ok(result.state,result.error);state=result.state;ws.send(JSON.stringify({type:"scene-edit-result",requestId:msg.requestId,ok:true,state,sceneVersions:sceneVersions(state)}));});
   ws.send(JSON.stringify({type:"state",state,sceneVersions:sceneVersions(state)}));
  });
  await page.route("**/*",route=>{
   const u=new URL(route.request().url());if(u.origin!==origin)return route.abort();
   const file=u.pathname.slice(1);if(!/^[a-z0-9_.-]+$/i.test(file))return route.abort();
   try{return route.fulfill({contentType:mime[path.extname(file)]||"text/plain",body:readFileSync(path.join("public",file))});}
   catch{return route.fulfill({status:404,body:"not found"});}
  });
  await page.goto(origin+"/scene-editor.html?room=fixture");
  await page.locator("#stage [data-layer=text]").waitFor();
  await page.locator('[data-panel="add"]').click();
  const add=page.getByRole("button",{name:"Captura de tela (Android)",exact:true});
  await add.click();
  await page.waitForFunction(()=>document.querySelector("#connection").dataset.state==="saved");
  const layer=state.layers.find(l=>l.type==="screen");
  assert.ok(layer);assert.equal(state.layers[0].id,layer.id);
  const item=page.locator('[data-layer="'+layer.id+'"]');
  await item.waitFor();
  // Real property edit saves matching rectangular native geometry.
  const width=page.getByLabel("Largura (%)",{exact:true});await width.fill("60");await width.press("Enter");
  await page.waitForFunction(()=>document.querySelector("#connection").dataset.state==="saved");
  const resized=nativeScreenPlacement(state.layers,"s");assert.equal(resized.width,60);assert.equal(resized.height,60);
  await page.getByRole("button",{name:"Recolher painel"}).click();
  const before=await item.boundingBox(),canvas=await page.locator("#stage").boundingBox();
  assert.ok(before&&canvas);
  await page.keyboard.down("Alt");
  // Drag inside the screen rectangle, away from resize handles.
  await page.mouse.move(before.x+before.width*.45,before.y+before.height*.45);await page.mouse.down();
  await page.mouse.move(before.x+before.width*.45+canvas.width*.10,before.y+before.height*.45-canvas.height*.10,{steps:5});await page.mouse.up();
  await page.keyboard.up("Alt");
  await page.waitForFunction(()=>document.querySelector("#connection").dataset.state==="saved");
  const moved=nativeScreenPlacement(state.layers,"s");
  assert.ok(Math.abs(moved.x-60)<1,moved.x);assert.ok(Math.abs(moved.y-40)<1,moved.y);
  await page.locator('[data-panel="add"]').click();
  assert.equal(await add.isDisabled(),true);
  assert.equal(await page.evaluate(()=>window.permissionCalls),0);
  assert.deepEqual(errors,[]);
  await page.close();
 }
 console.log("PASS actual editor addition, save/resize/move, one screen per scene, portrait and landscape, no browser capture.");
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1)});
