"use strict";
const {chromium}=require("playwright-core"),assert=require("node:assert/strict"),express=require("express"),path=require("node:path"),{once}=require("node:events");
const app=express(),calls=[];
let current="abcdefghijk",offline=false;
app.get(["/chat-view-room/:key","/chat-view/:key"],(_,res)=>res.sendFile(path.resolve("public/chat.html")));
app.get("/api/chat/config/:key",(req,res)=>res.json({twitchChannel:"",youtubeChannelId:"UC"+req.params.key[0].repeat(22),youtubeHandle:"",youtubeVideoId:""}));
app.get("/api/chat/youtube-room/:key",(req,res)=>{
 calls.push({room:req.params.key,cursorVideoId:req.query.cursorVideoId});
 if(offline)return res.json({status:"offline",live:false,messages:[]});
 return res.json({status:"live",live:true,videoId:current,chatAvailable:true,continuation:"token-"+current,messages:[{user:"QA",text:"chat "+req.params.key+" "+current}]});
});
app.get("/api/chat/youtube/:handle",(req,res)=>{calls.push({legacy:req.params.handle});res.json({status:"offline",live:false,messages:[]});});
(async()=>{
 const server=app.listen(0,"127.0.0.1");await once(server,"listening");
 const origin="http://127.0.0.1:"+server.address().port;
 const browser=await chromium.launch({...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{channel:"chrome"}),args:["--no-sandbox"]});
 try{
  const page=await browser.newPage({viewport:{width:360,height:800}});
  await page.route("https://**/*",r=>r.abort());
  await page.goto(origin+"/chat-view-room/aaaa");
  await page.getByText("chat aaaa abcdefghijk",{exact:true}).waitFor();
  current="zyxwvutsrqp";
  await page.getByText("chat aaaa zyxwvutsrqp",{exact:true}).waitFor({timeout:8000});
  assert.equal(await page.getByText("chat aaaa abcdefghijk",{exact:true}).count(),0);
  assert.equal(calls.at(-1).cursorVideoId,"abcdefghijk");
  offline=true;
  await page.getByText("chat aaaa zyxwvutsrqp",{exact:true}).waitFor({state:"detached",timeout:8000});
  offline=false;
  await page.goto(origin+"/chat-view-room/bbbb");
  await page.getByText("chat bbbb zyxwvutsrqp",{exact:true}).waitFor();
  assert.equal(await page.getByText(/chat aaaa/).count(),0);
  await page.goto(origin+"/chat-view/other_twitch");
  await page.waitForTimeout(300);
  assert.equal(calls.filter(x=>x.legacy).length,0);
  console.log("PASS public chat room ownership, video rollover, offline clear and legacy non-Bob isolation.");
 }finally{await browser.close();server.close();}
})().catch(e=>{console.error(e);process.exit(1)});
