import assert from "node:assert/strict";
import {once} from "node:events";
import test from "node:test";
import express from "express";
import mod from "../server/privacy-intake-queue.js";
const {registerPrivacyQueue, registerConfiguredPrivacyQueue, queueAdapter}=mod;
const ID="f02153a1-b97b-4590-a755-6bb95410d3e7";
const payload={contactEmail:"fixture@example.invalid",category:"exclusao",requestText:"Pedido fictício <script>",requestKey:"c3c183a3-b552-42c5-a80c-b8ae43328276"};
async function fixture(t,{queue,auth=true,enabled=true,now=()=>1800000000000}={}){
 const app=express(),calls=[];
 const server=app.listen(0,"127.0.0.1");await once(server,"listening");t.after(()=>{server.closeAllConnections();server.close()});
 const origin="http://127.0.0.1:"+server.address().port;
 const sessions={owner:{sid:"synthetic-owner"},ordinary:{sid:"synthetic-user"},revoked:{sid:"synthetic-revoked"}};
 registerPrivacyQueue(app,{enabled,fixtureOnly:true,origin,now,readStudioSession:req=>auth?sessions[req.get("x-fixture-role")]:null,
  validateSession:async sid=>({valid:sid!=="synthetic-revoked",role:sid==="synthetic-owner"?"owner":"user"}),
  queue:async data=>{calls.push(data);return queue?queue(data):data.action==="submit"?{status:"accepted",requestId:ID}:data.action==="transition"?{status:"ok"}:{status:"ok",requests:[]}}});
 const post=(url,body,headers={})=>fetch(origin+url,{method:"POST",body:new URLSearchParams(body),headers:{Origin:origin,...headers},redirect:"manual"});
 const get=(url,headers={})=>fetch(origin+url,{headers});
 return {post,get,calls,origin};
}
test("feature flag off releases no public or operator route",async t=>{
 const f=await fixture(t,{enabled:false});assert.equal((await f.get("/privacy/request")).status,404);
 assert.equal((await f.get("/admin/privacy-requests",{"x-fixture-role":"owner"})).status,404);assert.deepEqual(f.calls,[]);
 assert.equal(registerConfiguredPrivacyQueue(null,{env:{}}),false);
});
test("signed-out form returns opaque protocol only after durable adapter confirms",async t=>{
 const f=await fixture(t);const get=await f.get("/privacy/request");assert.equal(get.status,200);assert.match(get.headers.get("cache-control"),/no-store/);const form=await get.text();assert.match(form,/name="requestKey" value="[a-f0-9-]{36}"/);assert.doesNotMatch(form,/__REQUEST_KEY__/);
 const response=await f.post("/privacy/request",payload,{"x-fixture-role":"owner"});const body=await response.text();
 assert.equal(response.status,202);assert.match(body,new RegExp(ID));assert.doesNotMatch(body,/fixture@example|<script>/);
 assert.deepEqual(f.calls,[{action:"submit",...payload}]);
});
test("unconfirmed persistence never creates receipt or logs adapter error",async t=>{
 const f=await fixture(t,{queue:async()=>{throw Error("PRIVATE-FIXTURE")}});
 const response=await f.post("/privacy/request",payload);assert.equal(response.status,503);assert.doesNotMatch(await response.text(),/Protocolo|PRIVATE-FIXTURE|fixture@/);
});
test("malformed or cross-origin public requests never reach adapter",async t=>{
 const f=await fixture(t);assert.equal((await f.post("/privacy/request",payload,{Origin:"https://foreign.invalid"})).status,403);
 assert.equal((await f.post("/privacy/request",{...payload,contactEmail:"invalid"})).status,400);
 assert.equal((await f.post("/privacy/request?account=1",payload)).status,400);
 assert.equal((await f.post("/privacy/request",{...payload,account:"1"})).status,413);assert.deepEqual(f.calls,[]);
});
test("durable limiter response is generic and no receipt; global burst ignores forged proxy",async t=>{
 const f=await fixture(t,{queue:async()=>({status:"limited"})});
 for(let i=0;i<31;i++){const res=await f.post("/privacy/request",payload,{"x-forwarded-for":"198.51.100."+i});assert.equal(res.status,429);assert.doesNotMatch(await res.text(),/Protocolo|fixture@/)}
 assert.equal(f.calls.length,30);
});
test("operator has fresh validated role; ordinary, revoked and unsigned users see no queue",async t=>{
 const f=await fixture(t);
 for(const role of ["","ordinary","revoked"])assert.equal((await f.get("/admin/privacy-requests",{"x-fixture-role":role})).status,404);
 assert.deepEqual(f.calls,[]);assert.equal((await f.get("/admin/privacy-requests",{"x-fixture-role":"owner"})).status,200);
 assert.match(f.calls[0].sessionHash,/^[a-f0-9]{64}$/);assert.doesNotMatch(JSON.stringify(f.calls),/synthetic-owner/);
});
test("operator escapes submitted content and only accepts explicit human attestation",async t=>{
 const f=await fixture(t,{queue:async a=>a.action==="list"?{status:"ok",requests:[{id:ID,revision:1,state:"verification_pending",contact_email:"fixture@example.invalid",description:"<script>alert(1)</script>",audit:[{actor:"<img src=x>",new_state:"received"}]}]}:{status:"ok"}});
 const headers={"x-fixture-role":"owner"};const page=await (await f.get("/admin/privacy-requests",headers)).text();
 assert.doesNotMatch(page,/<script>|<img src=x>/);assert.match(page,/&lt;script&gt;/);assert.match(page,/&lt;img src=x&gt;/);
 const data={id:ID,revision:"1",next:"identity_verified",verification:""};
 assert.equal((await f.post("/admin/privacy-requests",data,headers)).status,400);
 assert.equal((await f.post("/admin/privacy-requests",{...data,verification:"identity_manually_reviewed"},{...headers,Origin:"https://foreign.invalid"})).status,403);
 assert.equal((await f.post("/admin/privacy-requests",{...data,verification:"identity_manually_reviewed"},headers)).status,303);
 assert.equal(f.calls.filter(c=>c.action==="transition").length,1);
});
test("bridge rejects mismatched project and does not follow redirect",async()=>{
 const config={url:"https://fixture.supabase.co/functions/v1/studio-privacy-intake",syncUrl:"https://fixture.supabase.co/functions/v1/studio-sync-v2",key:"a".repeat(40)};
 assert.throws(()=>queueAdapter({...config,url:"https://foreign.invalid/functions/v1/studio-privacy-intake"}));
 const bridge=queueAdapter({...config,fetchImpl:async(url,init)=>{
  assert.equal(url,config.url);assert.equal(init.redirect,"error");assert.equal(init.cache,"no-store");
  assert.equal(init.headers["x-studio-privacy-bridge"],config.key);return {ok:false};
 }});
 await assert.rejects(()=>bridge({action:"submit"}),/unavailable/);
});
