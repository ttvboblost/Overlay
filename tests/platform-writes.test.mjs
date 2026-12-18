import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import {readFileSync} from "node:fs";
const file=p=>readFileSync(new URL("../"+p,import.meta.url),"utf8");
const server=file("server.js"),edge=file("supabase/functions/studio-sync-v2/index.ts");
const mutation=edge.slice(edge.indexOf('if (action === "change-platform-connection")'),edge.indexOf('if (action === "save-connection")'));
const execute=vm.runInNewContext('(async (db,body,sessionEmail,json)=>{const action=body.action;'+mutation+'})');
const makeRow=(label="Twitch",id="one")=>({id,owner_email:"owner",kind:label.startsWith("YouTube")?"youtube":"twitch",label,public_value:"A",updated_at:"2026-12-01T00:00:00.000Z",secret_ciphertext:"v1.old"});
function fixture(rows){
 const db={from(table){
  assert.equal(table,"studio_connections");
  const query=patch=>{
   const filters={};
   return {eq(k,v){filters[k]=v;return this},select(){return this},maybeSingle(){
    const match=rows.find(row=>Object.entries(filters).every(([k,v])=>row[k]===v));
    if(!match)return {data:null};
    if(patch)Object.assign(match,patch);else rows.splice(rows.indexOf(match),1);
    return {data:{id:match.id}};
   }};
  };
  return {delete:()=>query(null),update:query};
 }};
 return async(body,sid)=>{
  if(body.action==="list-connections")return {connections:rows.filter(r=>r.owner_email===sid).map(r=>({...r}))};
  const result=await execute(db,body,sid,(data,status=200)=>({data,status}));
  if(result.status!==200)throw Error(String(result.status));
  return result.data;
 };
}
function runtime(rows,stage=false,hook=()=>{}){
 let revoke;
 const ctx=vm.createContext({URLSearchParams,AbortSignal,callSyncFunction:fixture(rows),
  nativePlatformLabel:p=>(p==="twitch"?"Twitch":"YouTube")+(stage?" [STAGING]":""),
  readStudioSession:()=>({sid:"owner"}),app:{post:(_,f)=>revoke=f},
  platformOAuthCredentials:()=>({clientId:"fake",clientSecret:"fake"}),
  encryptConnectionSecret:()=>"v1.new",decryptConnectionSecret:()=>'{"access_token":"old","refresh_token":"refresh"}',
  fetch:async()=>{await hook();return {ok:true,text:async()=>'{"access_token":"new"}'}},
 });
 vm.runInContext(server.slice(server.indexOf("async function allStudioConnections"),server.indexOf("async function getNativePlatform("))+
 server.split("\n").find(l=>l.startsWith('app.post("/api/mod-center/revoke"')),ctx);
 return {disconnect:()=>revoke({},{json:r=>r}),refresh:()=>ctx.refreshNativePlatformToken({sid:"owner"},"twitch",{...rows[0]},"A",{access_token:"old"})};
}
for(const stage of [true,false])test("disconnect only native connections for current environment stage="+stage,async()=>{
 const rows=["Twitch","YouTube","Twitch [STAGING]","YouTube [STAGING]","Manual"].map(makeRow);
 rows.forEach((r,i)=>r.id=String(i+1));
 rows.push({...makeRow("Twitch","6"),owner_email:"other"});
 assert.equal((await runtime(rows,stage).disconnect()).revoked,true);
 assert.deepEqual(rows.map(r=>r.id),stage?["1","2","5","6"]:["3","4","5","6"]);
});
for(const action of ["switch","disconnect","rotate","change owner","change label"])test("late OAuth result rejected after "+action,async()=>{
 const rows=[makeRow()];
 const api=runtime(rows,false,()=>{
  if(action==="switch")rows[0].public_value="B";
  if(action==="disconnect")rows.pop();
  if(action==="rotate")rows[0].updated_at="2026-12-02T00:00:00Z";
  if(action==="change owner")rows[0].owner_email="other";
  if(action==="change label")rows[0].label="Twitch [STAGING]";
 });
 await assert.rejects(api.refresh(),/409/);
 assert.equal(rows[0]?.secret_ciphertext,action==="disconnect"?undefined:"v1.old");
});
test("two independent runtimes cannot commit the same revision",async()=>{
 const rows=[makeRow()];
 let release;const wait=new Promise(resolve=>release=resolve);
 let arrivals=0;
 const barrier=async()=>{if(++arrivals===2)release();await wait};
 const results=await Promise.allSettled([runtime(rows,false,barrier).refresh(),runtime(rows,false,barrier).refresh()]);
 assert.equal(results.filter(x=>x.status==="fulfilled").length,1);
 assert.match(String(results.find(x=>x.status==="rejected").reason),/409/);
 assert.equal(rows[0].secret_ciphertext,"v1.new");
});
test("metadata never replaces credentials",async()=>{
 const r=makeRow();
 await fixture([r])({action:"change-platform-connection",id:r.id,operation:"metadata",accountId:"A",revision:r.updated_at,label:r.label,kind:r.kind,notes:"{}",secretCiphertext:"v1.stale"},"owner");
 assert.equal(r.secret_ciphertext,"v1.old");
 assert.equal(r.notes,"{}");
});
for(const id of ["A","B"])test("OAuth fallback is scoped to the original account "+id,async()=>{
 const save=vm.runInNewContext("("+server.split("\n").find(x=>x.startsWith("async function saveNativePlatformConnection"))+")",{
  nativePlatformLabel:()=>"Twitch",callSyncFunction:async b=>b.action==="list-connections"?{connections:[makeRow()]}:b,
  decryptConnectionSecret:()=>'{"refresh_token":"old","scope":["user"]}',encryptConnectionSecret:v=>v});
 const result=JSON.parse((await save({sid:"owner"},"twitch",{id},{access_token:"new"})).secretCiphertext);
 assert.equal(result.refresh_token,id==="A"?"old":"");
 assert.deepEqual(result.scope,id==="A"?["user"]:[]);
});
test("token exchange errors do not echo provider details",async()=>{
 const output=[];
 const line=server.split("\n").find(l=>l.startsWith("const code=String(req.query.code"));
 const run=vm.runInNewContext("(async()=>{"+line.slice(0,-2)+")()",{
  req:{query:{code:"fake"}},res:{},platform:"twitch",URLSearchParams,AbortSignal,
  platformRedirectUri:()=>"https://example.test",platformOAuthCredentials:()=>({}),
  fetch:async()=>({ok:false,status:400,text:async()=>'{"error_description":"PRIVATE_MARKER"}'}),
  console:{error:(...args)=>output.push(args)},platformOAuthPopupResult:(...args)=>output.push(args)});
 await run;
 assert.equal(output.length,2);
 assert.doesNotMatch(JSON.stringify(output),/PRIVATE_MARKER/);
});
