import assert from "node:assert/strict";
import {once} from "node:events";
import test from "node:test";
import express from "express";
import mod from "../server/privacy-intake-queue.js";
const {registerPrivacyQueue, registerConfiguredPrivacyQueue, queueAdapter}=mod;
const ID="f02153a1-b97b-4590-a755-6bb95410d3e7";
const payload={contactEmail:"fixture@example.invalid",category:"exclusao",requestText:"Pedido fictício <script>",requestKey:"c3c183a3-b552-42c5-a80c-b8ae43328276"};
const summary={open:1,due:0,overdue:0,retention_review:0,on_hold:0};
const terminalFields={outcome:"",responseChannel:"",attestation:""};
async function fixture(t,{queue,auth=true,enabled=true,redactionEnabled=false,rightsEnabled=false,now=()=>1800000000000}={}){
 const app=express(),calls=[];
 const server=app.listen(0,"127.0.0.1");await once(server,"listening");t.after(()=>{server.closeAllConnections();server.close()});
 const origin="http://127.0.0.1:"+server.address().port;
 const sessions={owner:{sid:"synthetic-owner"},ordinary:{sid:"synthetic-user"},revoked:{sid:"synthetic-revoked"}};
 registerPrivacyQueue(app,{enabled,redactionEnabled,rightsEnabled,fixtureOnly:true,origin,now,readStudioSession:req=>auth?sessions[req.get("x-fixture-role")]:null,
  validateSession:async sid=>({valid:sid!=="synthetic-revoked",role:sid==="synthetic-owner"?"owner":"user"}),
  queue:async data=>{calls.push(data);return queue?queue(data):data.action==="submit"?{status:"accepted",requestId:ID}:["transition","retention"].includes(data.action)?{status:"ok"}:{status:"ok",requests:[],summary}}});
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
 const f=await fixture(t,{queue:async a=>a.action==="list"?{status:"ok",summary,requests:[{id:ID,revision:1,state:"verification_pending",contact_email:"fixture@example.invalid",description:"<script>alert(1)</script>",audit:[{actor:"<img src=x>",new_state:"received"}]}]}:{status:"ok"}});
 const headers={"x-fixture-role":"owner"};const page=await (await f.get("/admin/privacy-requests",headers)).text();
 assert.doesNotMatch(page,/<script>|<img src=x>/);assert.match(page,/&lt;script&gt;/);assert.match(page,/&lt;img src=x&gt;/);
 const data={id:ID,revision:"1",next:"identity_verified",verification:"",...terminalFields};
 assert.equal((await f.post("/admin/privacy-requests",data,headers)).status,400);
 assert.equal((await f.post("/admin/privacy-requests",{...data,verification:"identity_manually_reviewed"},{...headers,Origin:"https://foreign.invalid"})).status,403);
 assert.equal((await f.post("/admin/privacy-requests",{...data,verification:"identity_manually_reviewed"},headers)).status,303);
 assert.equal(f.calls.filter(c=>c.action==="transition").length,1);
});
test("owner sees deadline triage and filters without public request enumeration",async t=>{
 const f=await fixture(t,{queue:async a=>({status:"ok",requests:[{id:ID,revision:1,state:"verification_pending",contact_email:"fixture@example.invalid",description:"private test",due_at:"2027-01-15T00:00:00Z",deadline_status:"overdue",audit:[]}],summary:{open:3,due:2,overdue:1,retention_review:0,on_hold:0}})});
 const headers={"x-fixture-role":"owner"};
 const page=await (await f.get("/admin/privacy-requests?filter=due",headers)).text();
 assert.match(page,/Abertas: 3/);assert.match(page,/Prazo interno vencido/);assert.match(page,/Confirmação e acesso simplificados: atendimento imediato/);
 assert.equal(f.calls[0].filter,"due");assert.equal((await f.get("/admin/privacy-requests?filter=wrong",headers)).status,400);
 assert.equal((await f.get("/admin/privacy-requests?before=2027-01-01",headers)).status,400);
 assert.equal((await f.get("/privacy/request?filter=due")).status,400);
 const denied=await f.get("/admin/privacy-requests?filter=due",{"x-fixture-role":"ordinary"});assert.equal(denied.status,404);assert.doesNotMatch(await denied.text(),/fixture@example|Prazo interno vencido/);
});
test("terminal state requires explicit manual response delivery; no raw message accepted",async t=>{
 const f=await fixture(t);const headers={"x-fixture-role":"owner"};
 const base={id:ID,revision:"3",next:"closed",verification:"",outcome:"fulfilled",responseChannel:"verified_email",attestation:""};
 assert.equal((await f.post("/admin/privacy-requests",base,headers)).status,400);
 assert.equal((await f.post("/admin/privacy-requests",{...base,attestation:"confirmed",responseText:"private data"},headers)).status,413);
 assert.equal((await f.post("/admin/privacy-requests",{...base,outcome:"other",attestation:"confirmed"},headers)).status,400);
 assert.equal((await f.post("/admin/privacy-requests",{...base,attestation:"confirmed"},headers)).status,303);
 assert.equal(f.calls.length,1);
 assert.deepEqual({...f.calls[0],sessionHash:"hash"},{action:"transition",sessionHash:"hash",id:ID,revision:3,next:"closed",verification:null,outcome:"fulfilled",responseChannel:"verified_email",responseConfirmed:true});
});
test("unverified request page offers neutral response only; verified page displays private response",async t=>{
 let verified=false;
 const f=await fixture(t,{queue:async()=>({status:"ok",summary,requests:[{id:ID,revision:1,state:verified?"in_progress":"verification_pending",verified_at:verified?"2027-01-02":null}]})});
 const headers={"x-fixture-role":"owner"};
 let page=await (await f.get("/admin/privacy-requests",headers)).text();
 assert.match(page,/general_notice/);assert.doesNotMatch(page,/value="verified_email"|value="private_support"/);
 assert.match(page,/Sem verificação, envie somente aviso neutro/);
 verified=true;page=await (await f.get("/admin/privacy-requests",headers)).text();
 assert.match(page,/value="verified_email"/);assert.match(page,/value="private_support"/);assert.doesNotMatch(page,/value="general_notice"/);
});
test("retention action requires owner review; redact stays off by default",async t=>{
 let redactionEnabled=false;
 const q=async a=>a.action==="list"?{status:"ok",summary,requests:[{id:ID,revision:4,state:"closed",closed_at:"2026-01-01",retention_review_due:true}]}:{status:"ok"};
 const f=await fixture(t,{queue:q});
 const headers={"x-fixture-role":"owner"};
 let page=await (await f.get("/admin/privacy-requests",headers)).text();
 assert.doesNotMatch(page,/value="redact"/);
 const input={id:ID,revision:"4",operation:"redact",attestation:"confirmed"};
 assert.equal((await f.post("/admin/privacy-requests",input,headers)).status,503);
 assert.equal(f.calls.filter(c=>c.action==="retention").length,0);
 assert.equal((await f.post("/admin/privacy-requests",{...input,operation:"hold",attestation:""},headers)).status,400);
 assert.equal((await f.post("/admin/privacy-requests",{...input,operation:"hold"},headers)).status,303);
 const enabled=await fixture(t,{queue:q,redactionEnabled:true});
 page=await (await enabled.get("/admin/privacy-requests",headers)).text();
 assert.match(page,/Remoção irreversível somente do contato e da descrição/);
 assert.match(page,/value="redact"/);
 assert.equal((await enabled.post("/admin/privacy-requests",input,{"x-fixture-role":"ordinary"})).status,404);
 assert.equal((await enabled.post("/admin/privacy-requests",input,headers)).status,303);
 assert.equal(enabled.calls.filter(c=>c.action==="retention").length,1);
});
test("rights files are off by default, owner-only private POST and review-required",async t=>{
 const request={id:ID,revision:3,state:"in_progress",category:"acesso",verified_at:"2027-01-01",verification_method:"account_control_reviewed"};
 const manifest={status:"review_required",requestId:ID,revision:3,complete:false,executionAvailable:false,inventory:{projects:{rooms:1}}};
 const addendum={status:"operator_review_required",requestId:ID,revision:3,complete:false,scope:"studio_subject_metadata_addendum",data:{account:{email:"fixture@example.invalid"}}};
 const q=async a=>a.action==="list"?{status:"ok",summary,requests:[request]}:a.action==="subject_manifest"?manifest:addendum;
 const f=await fixture(t,{queue:q});const headers={"x-fixture-role":"owner"};
 const input={id:ID,revision:"3",operation:"subject_manifest",attestation:"confirmed"};
 assert.doesNotMatch(await (await f.get("/admin/privacy-requests",headers)).text(),/value="subject_manifest"/);
 assert.equal((await f.post("/admin/privacy-requests",input,headers)).status,503);
 assert.equal(f.calls.filter(c=>c.action==="subject_manifest").length,0);
 const enabled=await fixture(t,{queue:q,rightsEnabled:true});
 assert.match(await (await enabled.get("/admin/privacy-requests",headers)).text(),/value="subject_manifest"/);
 for(const role of ["","ordinary","revoked"])assert.equal((await enabled.post("/admin/privacy-requests",input,{"x-fixture-role":role})).status,404);
 assert.equal((await enabled.post("/admin/privacy-requests",input,{...headers,Origin:"https://foreign.invalid"})).status,403);
 assert.equal((await enabled.post("/admin/privacy-requests",{...input,attestation:""},headers)).status,400);
 assert.equal((await enabled.post("/admin/privacy-requests",{...input,subjectEmail:"foreign@example.invalid"},headers)).status,400);
 assert.equal((await enabled.get("/admin/privacy-requests?operation=subject_manifest&id="+ID,headers)).status,400);
 const report=await enabled.post("/admin/privacy-requests",input,headers);
 assert.equal(report.status,200);assert.match(report.headers.get("content-disposition"),/attachment; filename="inventario-privacidade-revisao.json"/);
 assert.match(report.headers.get("cache-control"),/no-store/);assert.deepEqual(await report.json(),manifest);
 const exportFile=await enabled.post("/admin/privacy-requests",{...input,operation:"subject_export"},headers);
 assert.equal(exportFile.status,200);assert.match(exportFile.headers.get("content-disposition"),/complemento-metadados-privacidade-revisao.json/);
 assert.deepEqual(await exportFile.json(),addendum);
 assert.equal(enabled.calls.filter(c=>c.action==="subject_manifest").length,1);
 request.verification_method="identity_manually_reviewed";
 assert.doesNotMatch(await (await enabled.get("/admin/privacy-requests",headers)).text(),/value="subject_manifest"|value="subject_export"/);
});
test("rights output cannot leak on wrong revision, identity or success shape",async t=>{
 let response={status:"manual_identity_review_required",secret:"PRIVATE_FIXTURE"};
 const f=await fixture(t,{rightsEnabled:true,queue:async()=>response});
 const headers={"x-fixture-role":"owner"};
 const input={id:ID,revision:"3",operation:"subject_manifest",attestation:"confirmed"};
 let r=await f.post("/admin/privacy-requests",input,headers);assert.equal(r.status,422);assert.doesNotMatch(await r.text(),/PRIVATE_FIXTURE/);
 response={status:"review_required",requestId:ID,revision:2,complete:false,executionAvailable:false,data:"PRIVATE_FIXTURE"};
 r=await f.post("/admin/privacy-requests",input,headers);assert.equal(r.status,503);assert.equal(r.headers.get("content-disposition"),null);assert.doesNotMatch(await r.text(),/PRIVATE_FIXTURE/);
 response={status:"review_required",requestId:ID,revision:3,complete:true,executionAvailable:false,data:"PRIVATE_FIXTURE"};
 r=await f.post("/admin/privacy-requests",input,headers);assert.equal(r.status,503);assert.doesNotMatch(await r.text(),/PRIVATE_FIXTURE/);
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
