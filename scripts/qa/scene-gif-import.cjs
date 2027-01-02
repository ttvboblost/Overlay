"use strict";
const assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),{createServer}=require("node:http"),{WebSocketServer}=require("ws"),{chromium}=require(process.env.PLAYWRIGHT_MODULE||"playwright");
const dir=path.resolve(__dirname,"../../public");
const original=Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7","base64");
// Legal GIF comments enlarge a fixture above 500 KiB without changing pixels.
const gif=Buffer.concat([original.subarray(0,19),Buffer.from([0x21,0xfe]),...Array.from({length:2500},()=>Buffer.concat([Buffer.from([255]),Buffer.alloc(255,65)])),Buffer.from([0]),original.subarray(19)]);
let state={currentScene:"a",scenes:[{id:"a",name:"Gameplay",orientation:"landscape"},{id:"b",name:"Vertical",orientation:"portrait"}],layers:[]}, versions={a:"1",b:"1"},uploads=0,writes=0,signs=0;
const server=createServer((req,res)=>{
 const name=new URL(req.url,"http://localhost").pathname.slice(1);
 if(name==="api/studio-sync"){
  let body="";req.on("data",chunk=>body+=chunk);
  req.on("end",()=>{const message=JSON.parse(body);assert.equal(message.action,"create-upload");assert.equal(message.size,gif.length);assert.equal(message.roomKey,"fixture");signs++;
    res.setHeader("Content-Type","application/json");res.end(JSON.stringify({projectUrl:"https://fixture.supabase.co",bucket:"studio-assets",path:"room-hash/test"+signs+".gif",token:"fixture"}));});return;
 }
 const full=path.resolve(dir,name);
 if(!full.startsWith(dir+path.sep)){res.writeHead(404).end();return;}
 try{const body=fs.readFileSync(full);res.setHeader("Content-Type",name.endsWith(".js")?"application/javascript":name.endsWith(".css")?"text/css":"text/html");res.end(body);}catch{res.writeHead(404).end();}
});
const wss=new WebSocketServer({server});
wss.on("connection",ws=>{
 const meta=()=>({state,sceneVersions:versions});ws.send(JSON.stringify({type:"state",...meta()}));
 ws.on("message",raw=>{const message=JSON.parse(raw);assert.equal(message.type,"scene-edit");
  state={...state,scenes:state.scenes.map(scene=>scene.id===message.sceneId?message.scene:scene),layers:[...state.layers.filter(layer=>layer.sceneId!==message.sceneId),...message.layers]};
  versions[message.sceneId]=String(+versions[message.sceneId]+1);writes++;ws.send(JSON.stringify({type:"scene-edit-result",requestId:message.requestId,ok:true,...meta()}));
 });
});
(async()=>{
 await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));let browser;
 try{
  browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE||undefined,headless:true,args:["--no-sandbox"]});
  const ctx=await browser.newContext({viewport:{width:390,height:740},isMobile:true,hasTouch:true});
  const page=await ctx.newPage(),errors=[];page.on("pageerror",error=>errors.push(error.message));
  await page.route("https://fixture.supabase.co/**",async route=>{
   const req=route.request(),headers={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Methods":"PUT,GET,OPTIONS","Access-Control-Allow-Headers":"Content-Type,x-upsert"};
   if(req.method()==="PUT"){assert.deepEqual(req.postDataBuffer(),gif);uploads++;return route.fulfill({status:200,headers,body:"{}"});}
   if(req.method()==="OPTIONS")return route.fulfill({status:200,headers});
   return route.fulfill({status:200,headers:{...headers,"Content-Type":"image/gif"},body:gif});
  });
  for(const [scene,name,viewport] of [["a","Gameplay",{width:390,height:740}],["b","Vertical",{width:740,height:390}]]){
   await page.setViewportSize(viewport);await page.goto("http://127.0.0.1:"+server.address().port+"/scene-editor.html?room=fixture&scene="+scene);
   await page.getByRole("heading",{name,exact:true}).waitFor();
   await page.locator('[data-panel="add"]').tap();
   const [chooser]=await Promise.all([page.waitForEvent("filechooser"),page.getByRole("button",{name:"Imagem da galeria"}).tap()]);
   await chooser.setFiles({name:"original.gif",mimeType:"image/gif",buffer:gif});
   await page.waitForFunction(()=>/Salvo/.test(document.getElementById("connection").textContent));
   const layer=state.layers.find(item=>item.sceneId===scene);assert.ok(layer.src.includes("/storage/v1/object/public/studio-assets/room-hash/"));assert.ok(!layer.src.startsWith("data:"));
   await page.reload();await page.getByRole("heading",{name,exact:true}).waitFor();
   await page.waitForFunction(id=>document.querySelector('[data-layer="'+id+'"] img')?.naturalWidth>0,layer.id);
   assert.equal(state.layers.filter(item=>item.sceneId===scene).length,1);
  }
  assert.equal(uploads,2);assert.equal(writes,2);assert.deepEqual(errors,[]);
  console.log("GIF original > 500 KiB: upload bytes intact, portrait/landscape, scene ACK and reload passed.");
 }finally{if(browser)await browser.close();wss.close();server.close();}
})().catch(error=>{console.error(error);process.exitCode=1});
