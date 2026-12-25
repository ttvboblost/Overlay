import assert from "node:assert/strict";
import test from "node:test";
import {once} from "node:events";
import express from "express";
import registerPrivacyExport from "../server/privacy-export.js";
import {buildPrivacyExport,projectManifest} from "../supabase/functions/studio-sync-v2/privacy-export.mjs";

const stamp="2026-12-25T12:00:00.000Z";
const secret="DO-NOT-EXPORT-private-https://secret.invalid?token=xyz";
const stored=(email,x)=>({owner_email:email,room_key_hash:secret,room_key_ciphertext:secret,created_at:stamp,updated_at:stamp,state:{
  currentScene:secret,scenes:[{id:secret,name:secret,orientation:"portrait",defaultLayers:[{id:secret,type:"image",src:secret,text:secret,secret}]}],
  layers:[{id:secret,sceneId:secret,type:"camera",name:secret,cameraStreamId:secret,cameraDeviceId:secret,x,y:10,width:20,height:30}],
  deck:[secret],cameraUrl:secret,settings:{stinger:{imageUrl:secret,audioUrl:secret,type:"wipe",cut:50},globalCamera:{enabled:true,deviceRole:secret}},
  arbitrary:secret}});
function fakeDb(count=1,failure=false) {
  const accounts=["a@example.invalid","b@example.invalid"];
  const tables={
    studio_users:accounts.map(email=>({email,google_sub:secret,role:"owner",is_active:true,created_at:stamp,updated_at:stamp})),
    studio_rooms:accounts.map((email,i)=>stored(email,10+20*i)),
    studio_connections:accounts.flatMap(owner_email=>[
      ...Array.from({length:count},(_,i)=>({owner_email,id:owner_email+i,kind:"twitch",label:"Twitch",created_at:stamp,updated_at:stamp,endpoint:secret,public_value:secret,notes:secret,secret_ciphertext:secret})),
      {owner_email,id:owner_email+"c",kind:"clips",label:secret,created_at:stamp,updated_at:stamp},
      {owner_email,id:owner_email+"o",kind:"other",label:"MOD CENTER CHAT x",notes:secret},
      {owner_email,id:owner_email+"s",kind:"twitch",label:"Twitch [STAGING]"}]),
    studio_support_tickets:accounts.map(user_email=>({user_email,id:secret,status:"received",created_at:stamp,updated_at:stamp,description:secret}))
  };
  const before=structuredClone(tables);
  const db={from(table){
    let rows=tables[table], fields;
    assert.ok(rows,table);
    return {select(x){fields=x.split(",");assert.ok(!fields.includes("*"));return this;},
      eq(k,v){rows=rows.filter(r=>r[k]===v);return this;},
      in(k,v){rows=rows.filter(r=>v.includes(r[k]));return this;},
      not(k,op,pattern){assert.equal(op,"like");assert.equal(pattern,"% [STAGING]");rows=rows.filter(r=>!r[k].endsWith(" [STAGING]"));return this;},
      order(k){rows=[...rows].sort((a,b)=>String(a[k]).localeCompare(String(b[k])));return this;},
      maybeSingle(){return{data:rows.length?Object.fromEntries(fields.map(k=>[k,rows[0][k]])):null}},
      range(a,b){if(failure&&table==="studio_support_tickets")return {error:new Error("synthetic failure")};return{data:rows.slice(a,b+1).map(r=>Object.fromEntries(fields.map(k=>[k,r[k]])))};}
    };
  }};
  return {db,unchanged:()=>assert.deepEqual(tables,before)};
}
test("privacy export isolates own metadata and never forwards text, links, ids or raw rows",async()=>{
  const {db,unchanged}=fakeDb();
  const a=await buildPrivacyExport(db,"a@example.invalid"), b=await buildPrivacyExport(db,"b@example.invalid");
  for(const [result,email,x] of [[a,"a@example.invalid",10],[b,"b@example.invalid",30]]){
    assert.equal(result.account.email,email);assert.equal(result.project.layers[0].x,x);
    assert.equal(result.project.currentScene,1);assert.deepEqual(result.project.deck,[1]);
    assert.deepEqual(result.connections.records,[{kind:"twitch",createdAt:stamp,updatedAt:stamp}]);
    assert.equal(result.support.records.length,1);assert.equal(result.connections.limited,false);
    assert.ok(!JSON.stringify(result).includes(secret));
    assert.ok(!JSON.stringify(result).includes(email==="a@example.invalid"?"b@example.invalid":"a@example.invalid"));
  }
  assert.equal(projectManifest(null),null);
  unchanged();
});
test("bounded paging indicates additional rows, fails closed on database error",async()=>{
  const {db,unchanged}=fakeDb(501);
  const r=await buildPrivacyExport(db,"a@example.invalid");
  assert.equal(r.connections.records.length,500);assert.equal(r.connections.limited,true);
  unchanged();
  await assert.rejects(buildPrivacyExport(fakeDb(1,true).db,"a@example.invalid"),/synthetic failure/);
  await assert.rejects(buildPrivacyExport(db,"missing@example.invalid"),/account invalid/);
});
test("download entry point requires enabled setting, same-origin POST and fresh own session",async t=>{
  const app=express();app.use(express.json());
  const calls=[];
  const data=await buildPrivacyExport(fakeDb().db,"a@example.invalid");
  registerPrivacyExport(app,{enabled:true,
    readStudioSession:req=>req.get("x-fixture")?{email:"a@example.invalid",sid:req.get("x-fixture")}:null,
    callSyncFunction:async(payload,sid)=>{
      calls.push({payload,sid});
      if(payload.action==="validate-session")return {valid:sid!=="revoked",email:"a@example.invalid"};
      return sid==="wrong"?{...data,account:{email:"b@example.invalid"}}:data;
    }});
  const server=app.listen(0,"127.0.0.1");t.after(()=>{server.closeAllConnections();server.close();});await once(server,"listening");
  const origin="http://127.0.0.1:"+server.address().port;
  const get=await fetch(origin+"/privacy/export",{redirect:"manual"});
  assert.equal(get.status,302);assert.equal(get.headers.get("location"),"/login?next=%2Fprivacy%2Fexport");
  assert.equal((await fetch(origin+"/privacy/export",{headers:{"x-fixture":"valid"}})).status,200);
  assert.equal(calls.length,0);
  const post=(headers={},path="",body)=>fetch(origin+"/privacy/export"+path,{method:"POST",headers,...(body?{body:JSON.stringify(body)}:{})});
  assert.equal((await post()).status,401);
  assert.equal((await post({"x-fixture":"valid",origin:"https://foreign.invalid"})).status,403);
  assert.equal((await post({"x-fixture":"valid",origin},"?owner=b")).status,400);
  assert.equal((await post({"x-fixture":"valid",origin,"content-type":"application/json"},"",{email:"b@example.invalid"})).status,400);
  assert.equal((await post({"x-fixture":"revoked",origin})).status,401);
  assert.equal((await post({"x-fixture":"wrong",origin})).status,503);
  const r=await post({"x-fixture":"valid",origin,"sec-fetch-site":"same-origin"});
  assert.equal(r.status,200);assert.match(r.headers.get("content-disposition"),/^attachment;.*\.json/);
  assert.match(r.headers.get("cache-control"),/no-store/);assert.deepEqual(await r.json(),data);
  assert.ok(calls.every(({payload})=>Object.keys(payload).length===1));
});
test("disabled privacy export route does not consult the session or backend",async t=>{
  const app=express();
  registerPrivacyExport(app,{enabled:false,readStudioSession:()=>assert.fail("must not read session"),callSyncFunction:()=>assert.fail("must not call backend")});
  const server=app.listen(0,"127.0.0.1");t.after(()=>{server.closeAllConnections();server.close();});await once(server,"listening");
  for (const method of ["GET","POST"]) {
    const response=await fetch("http://127.0.0.1:"+server.address().port+"/privacy/export",{method});
    assert.equal(response.status,404);
  }
});
