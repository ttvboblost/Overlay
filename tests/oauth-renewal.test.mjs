import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import crypto from "node:crypto";
import {readFileSync} from "node:fs";
const server=readFileSync(new URL("../server.js",import.meta.url),"utf8");
const block=(a,b)=>server.slice(server.indexOf(a),server.indexOf(b,server.indexOf(a)));
const source=block("function connectionEncryptionKey(","function readStudioSession(")+
 block("async function allStudioConnections(","const nativeYouTubeSearchCache=");
function simulated(platform,expired,renew,errors=0){
 const rows=new Map(),writes=[],calls=[];
 const env={crypto,URLSearchParams,AbortSignal,Buffer,process:{env:{SESSION_SECRET:crypto.randomBytes(32).toString("hex")}},
  nativePlatformLabel:()=>platform,platformOAuthCredentials:()=>({clientId:"fake",clientSecret:"fake"}),
  callSyncFunction:async(body,sid)=>{
   if(body.action==="list-connections")return {connections:[rows.get(sid)]};
   assert.equal(body.action,"change-platform-connection");
   assert.equal(body.operation,"refresh");
   assert.equal(body.revision,rows.get(sid).updated_at);
   assert.equal(rows.get(sid).id,body.id);
   writes.push(sid);
   rows.get(sid).secret_ciphertext=body.secretCiphertext;
   return {ok:true,id:body.id};
  },
  fetch:async(url,options)=>{
   if(url.endsWith("/token")){
    assert.equal(options.body.get("refresh_token"),"old-refresh");
    return {ok:!!renew,status:renew?200:400,text:async()=>JSON.stringify(renew||{})};
   }
   calls.push(options.headers.Authorization);
   return {ok:calls.length>errors,status:calls.length<=errors?401:200,json:async()=>({})};
  }
 };
 const api=vm.runInNewContext(source+"\n({getNativePlatform,nativeFetch,encryptConnectionSecret,decryptConnectionSecret})",env);
 for(const sid of ["A","B"])rows.set(sid,{kind:platform,label:platform,id:sid,updated_at:new Date().toISOString(),public_value:sid,notes:'{"accountLogin":"test"}',
  secret_ciphertext:api.encryptConnectionSecret(JSON.stringify({access_token:"old",refresh_token:"old-refresh",expires_at:expired?0:Date.now()+3600000}))});
 return {rows,writes,calls,read:sid=>api.getNativePlatform({sid},platform),request:tokens=>api.nativeFetch(platform,tokens,"test")};
}
for(const platform of ["twitch","youtube"]){
 test(platform+" refresh persists encrypted credentials for one account and preserves missing refresh token",async()=>{
  const s=simulated(platform,true,{access_token:"renewed",expires_in:3600});
  const other=s.rows.get("B").secret_ciphertext;
  await s.read("A");
  const again=await s.read("A");
  assert.equal(again.tokens.access_token,"renewed");
  assert.equal(again.tokens.refresh_token,"old-refresh");
  assert.ok(s.rows.get("A").secret_ciphertext.startsWith("v1."));
  assert.deepEqual(s.writes,["A"]);
  assert.equal(s.rows.get("B").secret_ciphertext,other);
 });
 test(platform+" retries a 401 once and persists rotated refresh token",async()=>{
  const s=simulated(platform,false,{access_token:"fresh",refresh_token:"changed"},1);
  await s.request((await s.read("A")).tokens);
  assert.deepEqual(s.calls,["Bearer old","Bearer fresh"]);
  assert.equal((await s.read("A")).tokens.refresh_token,"changed");
 });
 test(platform+" failed renewal never overwrites stored credentials",async()=>{
  const s=simulated(platform,true,null);
  await assert.rejects(s.read("A"),/Falha ao renovar/);
  assert.equal(s.writes.length,0);
 });
}
