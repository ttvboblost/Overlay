// Post-persistence benchmark only. No session, provider, database or streaming service.
const {chromium}=require("playwright-core");
const express=require("express"),ws=require("ws");
const assert=require("node:assert/strict");
const {readFileSync}=require("node:fs"),vm=require("node:vm");
const source=readFileSync("server.js","utf8");
function section(a,b){
 const i=source.indexOf(a),j=source.indexOf(b,i);
 assert.ok(i>=0&&j>i);
 return source.slice(i,j);
}
const helpers=section("function send(ws,payload)","function broadcastAudioListeners");
const configure=section("const entryMs=Math.max(250,Math.min(3000,Number(cfg.entryMs)","// Keep database latency");
const publish=section('for(const peer of clients.get(key)||[])if((peer.clientType==="output"','   });\n   updateQueues.set(key,next);');
const initial=vm.runInNewContext(source.split("\n").find(s=>s.startsWith("const defaultState="))+";defaultState()");
const app=express(),key="local-clock",rooms=new Map([[key,initial]]),clients=new Map();
app.use(express.static("public"));
app.get("/output/"+key,(_,res)=>res.sendFile("public/index.html",{root:process.cwd()}));
app.get("/api/state/"+key,(_,res)=>res.json({state:rooms.get(key)}));
const server=app.listen(0,"127.0.0.1",async()=>{
 const wss=new ws.WebSocketServer({server});
 let browser;
 try{
  browser=await chromium.launch({channel:"chrome",args:["--no-sandbox"]});
  const page=await browser.newPage({viewport:{width:1280,height:720}});
  const errors=[];
  page.on("pageerror",err=>errors.push(err.message));
  const connection=new Promise(resolve=>wss.once("connection",resolve));
  await page.addInitScript(()=>{
   window.samples=[];
   const add=WebSocket.prototype.addEventListener;
   WebSocket.prototype.addEventListener=function(name,fn,...args){
    if(name==="message")add.call(this,name,e=>{
     const type=JSON.parse(e.data).type, now=performance.now();
     if(type==="transition")samples.push({start:now});
     const sample=samples.at(-1);
     if(sample&&type==="state")sample.cut=now-sample.start;
    });
    return add.call(this,name,fn,...args);
   };
   document.addEventListener("animationend",e=>{
    if(e.animationName==="stingerSlide")samples.at(-1).duration=e.elapsedTime*1000;
   });
  });
  await page.goto("http://127.0.0.1:"+server.address().port+"/output/"+key);
  const output=await connection;
  output.clientType="output";clients.set(key,new Set([output]));
  // A real loopback WebSocket and the real browser animation, without any user content.
  for(const cut of [10,50,90]){
   const context={performance,setTimeout,console,clients,rooms,key,WebSocket:ws,ws:output,
    safeImage:"",safeAudio:"",nextSceneId:initial.currentScene,nextState:initial,
    cfg:{entryMs:850,holdMs:3300,exitMs:850,cut,type:"slide"}};
   await vm.runInNewContext(helpers+"\n(async()=>{"+configure+publish+"})()",context);
   await page.waitForFunction(()=>samples.at(-1)?.duration>0,null,{timeout:4000});
   const sample=await page.evaluate(()=>samples.at(-1));
   console.log("OUTPUT_CLOCK",cut,Math.round(sample.cut),sample.duration);
   assert.ok(Math.abs(sample.cut-50*cut)<150);
   assert.equal(sample.duration,5000);
  }
  assert.deepEqual(errors,[]);
 }catch(err){console.error(err);process.exitCode=1;}
 finally{await browser?.close();wss.close();server.close();server.closeAllConnections();}
});
