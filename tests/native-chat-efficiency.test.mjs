import test from "node:test";
import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { createHmac } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root=fileURLToPath(new URL("..",import.meta.url));
const secret="isolated-fake-secret-for-mod-center-efficiency-test";
const channelId="70000000-0000-0000-0000-000000000001";
const neighborId="70000000-0000-0000-0000-000000000002";
const prefix="MOD CENTER CHAT "+channelId+" ";
const twitchId="70000000-0000-0000-0000-000000000003";
function cookie(sid){
 const payload=Buffer.from(JSON.stringify({sub:sid,email:sid+"@example.invalid",sid,role:"user",exp:Date.now()/1000+3600})).toString("base64url");
 return "bob_studio_session="+payload+"."+createHmac("sha256",secret).update(payload).digest("base64url");
}
const initialMessages=Array.from({length:4},(_,i)=>({provider_message_id:"m"+i,author_name:"fixture",content:"x".repeat(950),author_platform_id:"u",received_at:new Date(Date.UTC(2026,0,1,0,0,i)).toISOString(),platform:"youtube",kind:"textMessageEvent",badges:[]}));
const newMessage={id:"new",authorDetails:{channelId:"u",displayName:"fixture"},snippet:{type:"textMessageEvent",publishedAt:new Date(Date.UTC(2026,0,1,0,1)).toISOString(),textMessageDetails:{messageText:"y".repeat(950)}}};
async function fixture(t){
 const dir=mkdtempSync(join(tmpdir(),"studio-chat-efficiency-"));
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const hook=join(dir,"cloud.cjs");
 writeFileSync(hook,String.raw`
 const crypto=require("node:crypto"),http=require("node:http");
 const listen=http.Server.prototype.listen;
 http.Server.prototype.listen=function(...args){
   this.once("listening",()=>process.send({port:this.address().port}));
   return listen.apply(this,args);
 };
 const secret=${JSON.stringify(secret)};
 const first=${JSON.stringify(channelId)}, neighbor=${JSON.stringify(neighborId)}, twitchId=${JSON.stringify(twitchId)};
 function ciphertext(sid){
   const key=crypto.createHash("sha256").update("bob-lost-studio-connections-v1:"+secret).digest(),iv=crypto.randomBytes(12);
   const cipher=crypto.createCipheriv("aes-256-gcm",key,iv);
   const bytes=Buffer.concat([cipher.update(JSON.stringify({access_token:"fake-"+sid,expires_at:Date.now()+3600000})),cipher.final()]);
   return ["v1",iv.toString("base64url"),cipher.getAuthTag().toString("base64url"),bytes.toString("base64url")].join(".");
 }
 const records=new Map();
 for(const [sid,id] of [["A",first],["B",neighbor]]){
   records.set(sid,[
     {id:"oauth-"+sid,kind:"youtube",label:"YouTube",public_value:sid,secret_ciphertext:ciphertext(sid),notes:JSON.stringify({accountId:sid,accountName:"Fixture "+sid})},
     {id:"channel-"+sid,kind:"other",label:"MOD CENTER CHANNEL "+id,public_value:sid,notes:JSON.stringify({id,platform:"youtube",display_name:"Fixture "+sid})},
     ...${JSON.stringify(initialMessages)}.map((message,index)=>({id:sid+"-page-"+index,kind:"other",label:"MOD CENTER CHAT "+id+" "+String(index+1).padStart(3,"0"),public_value:JSON.stringify([{...message,author_name:sid}]),notes:"{}"}))
   ]);
 }
 records.get("A").push({id:"oauth-tw",kind:"twitch",label:"Twitch",public_value:"123",secret_ciphertext:ciphertext("A"),notes:JSON.stringify({accountId:"123",accountName:"Fixture Twitch",accountLogin:"fixture"})},{id:"channel-tw",kind:"other",label:"MOD CENTER CHANNEL "+twitchId,public_value:"123",notes:JSON.stringify({id:twitchId,platform:"twitch",login:"fixture",display_name:"Fixture Twitch"})});
 let counter=0, calls=[], reply=[], rejectWrites=false, live=true, video="fixture-video", nowOffset=0, twitchLive=true, twitchStream="tw-1", twitchStart="2026-01-01T00:00:00Z";
 const originalNow=Date.now;Date.now=()=>originalNow()+nowOffset;
 process.on("message",m=>{
   if(m.type==="reply")reply=m.items;
   if(m.type==="live"){live=m.live;video=m.video||video;nowOffset+=31000;}
   if(m.type==="twitch"){twitchLive=m.live;twitchStream=m.stream||twitchStream;twitchStart=m.start||twitchStart;nowOffset+=16000;}
   if(m.type==="reset")calls=[];
   if(m.type==="rejectWrites")rejectWrites=m.value;
   if(m.type==="revoke")records.delete(m.sid);
   process.send({replyTo:m.id,calls,records:Object.fromEntries([...records].map(([sid,rows])=>[sid,rows.filter(row=>row.label.startsWith("MOD CENTER CHAT "))]))});
 });
 globalThis.fetch=async (url,options={})=>{
   const u=new URL(url);
   if(u.hostname==="edge.example.invalid"){
     const call=JSON.parse(options.body),rows=records.get(call.sessionToken);
     calls.push({sid:call.sessionToken,action:call.action,label:call.label,id:call.id,excludeChatHistory:call.excludeChatHistory});
     if(!rows)return Response.json({error:"invalid_session"},{status:403});
     if(call.action==="list-connections")return Response.json({connections:rows});
     if(call.action==="save-connection"){
       if(rejectWrites&&call.label.startsWith("MOD CENTER CHAT "))return Response.json({error:"simulated_write_failure"},{status:503});
       const row=rows.find(item=>item.id===call.id)||{id:"new-"+(++counter)};
       if(!rows.includes(row))rows.push(row);
       Object.assign(row,{kind:call.kind,label:call.label,public_value:call.publicValue,notes:call.notes});
       return Response.json({ok:true,id:row.id});
     }
     if(call.action==="delete-connection"){
       const n=rows.findIndex(item=>item.id===call.id);
       if(n>=0)rows.splice(n,1);
       return Response.json({ok:true,deleted:n>=0});
     }
     throw Error("Unexpected Edge action "+call.action);
   }
   if(u.hostname==="api.twitch.tv"&&u.pathname.endsWith("/streams"))return Response.json({data:twitchLive?[{id:twitchStream,started_at:twitchStart,user_login:"fixture"}]:[]});
   if(u.hostname!=="www.googleapis.com")throw Error("Unexpected external host "+u.hostname);
   const token=options.headers.Authorization;
   if(!["Bearer fake-A","Bearer fake-B"].includes(token))throw Error("Unexpected provider token");
   if(u.pathname.endsWith("/liveBroadcasts"))return Response.json({items:live?[{id:video,snippet:{channelId:token.slice(-1),liveChatId:"fixture-chat"}}]:[]});
   if(u.pathname.endsWith("/liveChat/messages"))return Response.json(options.method==="DELETE"?{}:{items:reply,pollingIntervalMillis:5000});
   throw Error("Unexpected provider path "+u.pathname);
 };
 `);
 const child=fork(join(root,"server.js"),[],{cwd:root,execArgv:["--require",hook],env:{PORT:"0",SESSION_SECRET:secret,SUPABASE_SYNC_URL_V2:"https://edge.example.invalid/"},stdio:["ignore","ignore","ignore","ipc"]});
 t.after(async()=>{if(child.exitCode===null&&child.signalCode===null){const done=once(child,"exit");child.kill();await done;}});
 const [ready]=await once(child,"message");
 assert.ok(ready.port);
 let seq=0;
 async function state(type="status",fields={}){
   const id=++seq;
   return new Promise(resolve=>{
     const onMessage=msg=>{if(msg.replyTo===id){child.off("message",onMessage);resolve(msg);}};
     child.on("message",onMessage);
     child.send({type,id,...fields});
   });
 }
 async function http(path,sid="A",body){
   const r=await fetch("http://127.0.0.1:"+ready.port+"/api/mod-center/"+path,{headers:{Cookie:cookie(sid),...(body?{"Content-Type":"application/json"}:{})},...(body?{method:"POST",body:JSON.stringify(body)}:{})});
   return {status:r.status,data:await r.json()};
 }
 return {http,state};
}
function counts(calls){
 return {reads:calls.filter(c=>c.action==="list-connections").length,chatWrites:calls.filter(c=>c.action==="save-connection"&&c.label.startsWith(prefix)).length,chatDeletes:calls.filter(c=>c.action==="delete-connection").length};
}
test("actual HTTP routes never restore or persist prior chat; new YouTube live isolates and clears the previous buffer", {timeout:15000},async t=>{
 const f=await fixture(t),poll="chat/poll?channelId="+channelId,history="chat/messages?channelId="+channelId;
 const baseline=(await f.state()).records;
 const initial=await f.http(history);
 assert.equal(initial.status,200);assert.deepEqual(initial.data.messages,[]);
 await f.state("reset");assert.equal((await f.http(poll)).status,200);
 assert.deepEqual(counts((await f.state()).calls),{reads:1,chatWrites:0,chatDeletes:0});
 await f.state("reply",{items:[newMessage]});
 const first=await f.http(poll);assert.equal(first.data.messages[0].id,"new");
 assert.equal((await f.http(history)).data.messages[0].provider_message_id,"new");
 assert.equal((await f.http(poll)).status,200);
 assert.equal((await f.http(history)).data.messages.length,1);
 assert.equal((await f.http(history,"B")).status,409);
 await f.state("reply",{items:[]});
 await f.state("live",{live:true,video:"second-video"});
 assert.equal((await f.http(poll)).data.streamId,"second-video:fixture-chat");
 assert.deepEqual((await f.http(history)).data.messages,[]);
 await f.state("live",{live:false});
 assert.equal((await f.http(poll)).data.live,false);
 assert.deepEqual((await f.http(history)).data.messages,[]);
 const final=await f.state();
 assert.deepEqual(final.records,baseline);
 assert.equal(final.calls.filter(c=>c.action==="save-connection").length,0);
 assert.ok(final.calls.filter(c=>c.action==="list-connections").every(c=>c.excludeChatHistory===true));
 await f.state("revoke",{sid:"A"});
 assert.notEqual((await f.http(history)).status,200);
});
test("Twitch ingest accepts only current broadcast, never persists history, clears on restart and offline",{timeout:15000},async t=>{
 const f=await fixture(t),history="chat/messages?channelId="+twitchId;
 const before=(await f.state()).records;
 const message=(id,time)=>({id,author:"fixture",userId:"u",content:"message",time});
 const ingest=(streamId,messages)=>f.http("chat/ingest","A",{channelId:twitchId,streamId,messages});
 const live=await f.http("live?channelId="+twitchId);assert.equal(live.data.streamId,"tw-1");
 const sends=await Promise.all([ingest("tw-1",[message("one","2026-01-01T00:01:00Z")]),ingest("tw-1",[message("two","2026-01-01T00:02:00Z")])]);
 assert.ok(sends.every(r=>r.status===200&&r.data.accepted));
 assert.deepEqual((await f.http(history)).data.messages.map(m=>m.provider_message_id),["one","two"]);
 await f.state("twitch",{live:true,stream:"tw-2",start:"2026-01-01T01:00:00Z"});
 assert.equal((await ingest("tw-1",[message("late","2026-01-01T00:03:00Z")])).data.accepted,false);
 assert.equal((await ingest("tw-2",[message("old","2026-01-01T00:03:00Z"),message("current","2026-01-01T01:01:00Z")])).data.accepted,true);
 assert.deepEqual((await f.http(history)).data.messages.map(m=>m.provider_message_id),["current"]);
 await f.state("twitch",{live:false});
 assert.equal((await ingest("tw-2",[message("offline","2026-01-01T01:02:00Z")])).data.accepted,false);
 assert.deepEqual((await f.http(history)).data.messages,[]);
 const final=await f.state();assert.deepEqual(final.records,before);assert.equal(final.calls.filter(c=>c.action==="save-connection"||c.action==="delete-connection").length,0);
});
