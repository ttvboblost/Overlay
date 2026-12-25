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
function cookie(sid){
 const payload=Buffer.from(JSON.stringify({sub:sid,email:sid+"@example.invalid",sid,role:"user",exp:Date.now()/1000+60})).toString("base64url");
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
 const first=${JSON.stringify(channelId)}, neighbor=${JSON.stringify(neighborId)};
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
 let counter=0, calls=[], reply=[], rejectWrites=false;
 process.on("message",m=>{
   if(m.type==="reply")reply=m.items;
   if(m.type==="reset")calls=[];
   if(m.type==="rejectWrites")rejectWrites=m.value;
   if(m.type==="revoke")records.delete(m.sid);
   process.send({replyTo:m.id,calls,records:Object.fromEntries([...records].map(([sid,rows])=>[sid,rows.filter(row=>row.label.startsWith("MOD CENTER CHAT "))]))});
 });
 globalThis.fetch=async (url,options={})=>{
   const u=new URL(url);
   if(u.hostname==="edge.example.invalid"){
     const call=JSON.parse(options.body),rows=records.get(call.sessionToken);
     calls.push({sid:call.sessionToken,action:call.action,label:call.label,id:call.id});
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
   if(u.hostname!=="www.googleapis.com")throw Error("Unexpected external host "+u.hostname);
   const token=options.headers.Authorization;
   if(!["Bearer fake-A","Bearer fake-B"].includes(token))throw Error("Unexpected provider token");
   if(u.pathname.endsWith("/liveBroadcasts"))return Response.json({items:[{id:"fixture-video",snippet:{channelId:token.slice(-1),liveChatId:"fixture-chat"}}]});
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
test("actual HTTP Mod Center routes skip idle and unchanged chat writes, share only request-local reads, and preserve account isolation", {timeout:15000}, async t=>{
 const f=await fixture(t),poll="chat/poll?channelId="+channelId;
 const before=(await f.state()).records;
 const result={};
 const idle=await f.http(poll);
 assert.equal(idle.status,200);assert.equal(idle.data.live,true);assert.deepEqual(idle.data.messages,[]);
 result.empty=counts((await f.state()).calls);
 assert.deepEqual((await f.state()).records,before);
 await f.state("reset");await f.state("reply",{items:[newMessage]});
 const added=await f.http(poll);assert.equal(added.status,200);assert.equal(added.data.messages[0].id,"new");
 const changed=await f.state();result.newMessage=counts(changed.calls);
 assert.deepEqual(changed.records.B,before.B);
 assert.equal(changed.records.A.length,5);assert.deepEqual(changed.records.A.slice(0,4),before.A);
 await f.state("reset");assert.equal((await f.http(poll)).status,200);
 result.duplicate=counts((await f.state()).calls);
 await f.state("reset");const workspace=await f.http("workspace");
 assert.equal(workspace.status,200);assert.equal(workspace.data.channels[0].id,channelId);
 result.workspace=counts((await f.state()).calls);
 await f.state("reset");
 assert.equal((await f.http(poll,"B")).status,502);
 const foreign=await f.state();assert.ok(foreign.calls.length>0);assert.ok(foreign.calls.every(call=>call.sid==="B"));
 await f.state("reset");await f.state("reply",{items:[]});
 assert.equal((await f.http("chat/delete","A",{channelId,messageId:"new"})).status,200);
 const deleted=await f.state();assert.equal(deleted.records.A.length,4);
 assert.deepEqual(deleted.records.A,before.A);
 assert.deepEqual(deleted.records.B,before.B);
 await f.state("reset");await f.state("revoke",{sid:"A"});
 assert.notEqual((await f.http(poll)).status,200);
 assert.ok((await f.state()).calls.every(c=>c.sid==="A"));
 console.log("mod-center efficiency fixture:",JSON.stringify(result));
 assert.deepEqual(result,{empty:{reads:1,chatWrites:0,chatDeletes:0},newMessage:{reads:3,chatWrites:1,chatDeletes:0},duplicate:{reads:3,chatWrites:0,chatDeletes:0},workspace:{reads:1,chatWrites:0,chatDeletes:0}});
});

test("a failed page write does not start deleting obsolete history pages; the next request can retry", {timeout:15000}, async t=>{
 const f=await fixture(t),before=(await f.state()).records;
 await f.state("rejectWrites",{value:true});
 const failed=await f.http("chat/delete","A",{channelId,messageId:"m0"});
 assert.equal(failed.status,502);
 const snapshot=await f.state();
 assert.equal(counts(snapshot.calls).chatDeletes,0);
 assert.deepEqual(snapshot.records,before);
 await f.state("rejectWrites",{value:false});
 await f.state("reset");
 const retry=await f.http("chat/delete","A",{channelId,messageId:"m0"});
 assert.equal(retry.status,200);
 const final=await f.state();
 assert.equal(final.records.A.length,3);
 assert.deepEqual(final.records.A.flatMap(row=>JSON.parse(row.public_value)).map(item=>item.provider_message_id),["m1","m2","m3"]);
 assert.equal(counts(final.calls).chatDeletes,1);
 assert.deepEqual(final.records.B,before.B);
});

test("concurrent HTTP ingest retains both batches with the original per-owner/channel serialization", {timeout:15000},async t=>{
 const f=await fixture(t),before=(await f.state()).records;
 const messages=(id,time)=>[{id,author:"fixture",userId:"u",content:"new",time}];
 const sends=await Promise.all([
  f.http("chat/ingest","A",{channelId,messages:messages("a-new","2026-01-01T02:00:00.000Z")}),
  f.http("chat/ingest","A",{channelId,messages:messages("b-new","2026-01-01T02:00:01.000Z")})
 ]);
 assert.ok(sends.every(r=>r.status===200&&r.data.ok===true));
 const snapshot=await f.state();
 assert.equal(snapshot.records.A.flatMap(row=>JSON.parse(row.public_value)).length,6);
 assert.deepEqual(snapshot.records.A.flatMap(row=>JSON.parse(row.public_value)).slice(-2).map(item=>item.provider_message_id),["a-new","b-new"]);
 assert.deepEqual(snapshot.records.B,before.B);
});
