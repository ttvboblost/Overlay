import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import module from "node:module";

const hash=value=>crypto.createHash("sha256").update(value).digest("hex");
function fixture(name){
 const people=["A","B"];
 const tables={
  studio_users:people.map(email=>({email,role:"member",is_active:true})),
  studio_sessions:people.map(email=>({email,token_hash:hash(email),expires_at:new Date(Date.now()+3600000).toISOString(),revoked_at:null})),
  studio_connections:people.map(owner_email=>({owner_email,id:owner_email,kind:"twitch",label:"Twitch",public_value:owner_email})),
  studio_rooms:people.map(owner_email=>({owner_email,room_key_hash:hash("room"+owner_email),room_key_ciphertext:owner_email})),
  studio_support_tickets:people.map(user_email=>({user_email,id:user_email}))
 };
 const db={from(table){
  let rows=tables[table],patch;
  return {
   select(){return this},
   eq(k,v){rows=rows.filter(x=>x[k]===v);return this},
   order(){return this},limit(){return this},is(k,v){return this.eq(k,v)},
   update(p){patch=p;return this},
   then(ok){if(patch)rows.forEach(x=>Object.assign(x,patch));ok({data:rows})},
   maybeSingle(){return {data:rows[0]}}
  };
 }};
 let handle;
 const raw=readFileSync(new URL("../supabase/functions/"+name+"/index.ts",import.meta.url),"utf8");
 const code=module.stripTypeScriptTypes(raw.replace(/^import .*$/gm,""));
 vm.runInNewContext(code,{crypto:crypto.webcrypto,console,TextEncoder,Response,createClient:()=>db,
  Deno:{env:{get:()=>"mock"},serve:f=>handle=f}});
 return async(sessionToken,action,status=200,args={})=>{
  const response=await handle({method:"POST",json:async()=>({action,sessionToken,...args})});
  assert.equal(response.status,status,action);
  return response.json();
 };
}
for(const name of ["studio-sync-v2","studio-sync-staging"]){
 const options={skip:module.stripTypeScriptTypes?false:"Edge simulation requires Node 22.13+ as used in CI"};
 test(name+" scopes rooms, tickets and connections to the authorized account",options,async()=>{
  const request=fixture(name);
  for(const id of ["A","B"]){
   const other=id==="A"?"B":"A";
   assert.equal((await request(id,"get-my-room-key")).ciphertext,id);
   assert.deepEqual((await request(id,"list-connections")).connections.map(x=>x.id),[id]);
   assert.deepEqual((await request(id,"list-my-tickets")).tickets.map(x=>x.id),[id]);
   await request(id,"get-ticket",404,{ticketId:other});
   await request(id,"get-connection",404,{id:other});
   await request(id,"list-users",403);
   await request(id,"list-tickets",403);
   await request(id,"authorize-room",200,{roomKey:"room"+id});
   for(const action of ["load","save","authorize-room"])await request(id,action,403,{roomKey:"room"+other});
  }
 });
 test(name+" rejects revoked or missing sessions without invalidating other users",options,async()=>{
  const request=fixture(name);
  await request("A","revoke-session");
  await request("A","list-connections",401);
  await request("B","validate-session");
  await request("","change-platform-connection",401);
 });
}
