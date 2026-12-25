import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import {readFileSync} from "node:fs";
const file=p=>readFileSync(new URL("../"+p,import.meta.url),"utf8");
const server=file("server.js");
const section=(start,end)=>server.slice(server.indexOf(start),server.indexOf(end,server.indexOf(start)));
const code=section("async function revokeTwitchAccessToken(","const nativeChatHistory=")
 +section("async function allStudioConnections(","async function persistNativePlatformTokens(")
 +section("async function callSyncFunction(","async function loadPersistentState(");
function fixture({rows,provider=200,mutation=200,authenticated=true,clientId="local-fixture-client",staging=false,tokens={access_token:"fixture-access",refresh_token:"fixture-refresh"},badCipher=false}={}){
 const platformLabel=p=>(p==="twitch"?"Twitch":"YouTube")+(staging?" [STAGING]":"");
 const own=p=>({id:p+"-fixture",kind:p,label:platformLabel(p),public_value:"local-fixture-account",updated_at:"2026-12-25T12:00:00Z",secret_ciphertext:"v1.fixture"});
 const state=rows??[own("twitch"),own("youtube")],calls=[],events=[],cacheClears=[];
 let handler;
 const response=(status,data)=>({status,ok:status>=200&&status<300,text:async()=>JSON.stringify(data)});
 const ctx=vm.createContext({
  app:{delete(path,fn){assert.equal(path,"/api/platform-connections/:platform");handler=fn;}},
  readStudioSession:()=>authenticated?{sid:"local-fixture-owner",roomKey:"fixture-room"}:null,
  SUPABASE_SYNC_URL:"fixture://local-sync",URLSearchParams,AbortSignal,
  nativePlatformLabel:platformLabel,publicChatConfigCache:{delete(key){cacheClears.push(key);}},
  recordNativeEvent:async(_user,platform,kind,message)=>events.push({platform,kind,message}),
  decryptConnectionSecret:()=>{if(badCipher)throw Error("PRIVATE_FIXTURE");return JSON.stringify(tokens);},
  platformOAuthCredentials:p=>{assert.equal(p,"twitch");return{clientId};},
  fetch:async(url,options)=>{
   if(url==="fixture://local-sync"){
    const b=JSON.parse(options.body);
    assert.equal(b.sessionToken,"local-fixture-owner");
    calls.push(b.action);
    if(b.action==="list-connections")return response(200,{connections:state.map(row=>({...row}))});
    assert.equal(b.action,"change-platform-connection");
    assert.equal(b.operation,"disconnect");
    if(mutation!==200)return response(mutation,{error:mutation===409?"connection_changed":"db_unavailable"});
    const i=state.findIndex(row=>row.id===b.id&&row.kind===b.kind&&row.label===b.label&&row.public_value===b.accountId&&row.updated_at===b.revision);
    assert.notEqual(i,-1,"revision-checked delete");
    state.splice(i,1);
    return response(200,{ok:true,id:b.id});
   }
   assert.equal(url,"https://id.twitch.tv/oauth2/revoke");
   assert.equal(options.method,"POST");assert.equal(options.redirect,"error");
   assert.equal(options.headers["Content-Type"],"application/x-www-form-urlencoded");
   assert.equal(options.body.get("client_id"),clientId);
   assert.equal(options.body.get("token"),"fixture-access");assert.ok(!options.body.toString().includes("fixture-refresh"));
   assert.equal(options.signal.aborted,false);
   assert.ok(!state.some(row=>row.id==="twitch-fixture"),"provider only after conditional local deletion");
   calls.push("provider");
   if(provider==="timeout")throw new DOMException("PRIVATE_FIXTURE","TimeoutError");
   if(provider==="network")throw Error("PRIVATE_FIXTURE");
   return response(provider,{error:"PRIVATE_FIXTURE"});
  }
 });
 vm.runInContext(code,ctx);
 return {calls,events,cacheClears,state,request:async(platform)=>{
  const res={code:200,headers:{},set(k,v){this.headers[k]=v;return this;},status(n){this.code=n;return this;},json(data){this.data=JSON.parse(JSON.stringify(data));return this;}};
  await handler({params:{platform}},res);assert.equal(res.headers["Cache-Control"],"no-store");
  assert.doesNotMatch(JSON.stringify([res.data,events]),/fixture-access|fixture-refresh|local-fixture-client|PRIVATE_FIXTURE/);
  return res;
 }};
}
test("Twitch sends only the access token after the revision-checked local delete",async()=>{
 const f=fixture();const r=await f.request("twitch");
 assert.equal(r.code,200);assert.equal(r.data.disconnected,true);assert.equal(r.data.providerRevoked,true);
 assert.equal(r.data.providerRevocation,"confirmed");assert.match(r.data.message,/token de acesso/);
 assert.deepEqual(f.calls,["list-connections","change-platform-connection","provider"]);
 assert.deepEqual(f.cacheClears,["fixture-room"]);assert.equal(f.state[0].kind,"youtube");
});
for(const provider of [400,404,500,204,"timeout","network"])test("Twitch provider "+provider+" leaves local disconnect true but remote revocation unconfirmed",async()=>{
 const f=fixture({provider});const r=await f.request("twitch");
 assert.equal(r.code,200);assert.equal(r.data.disconnected,true);assert.equal(r.data.providerRevoked,false);
 assert.equal(r.data.providerRevocation,"unconfirmed");assert.match(r.data.message,/não foi confirmada/);
 assert.deepEqual(f.calls,["list-connections","change-platform-connection","provider"]);
 assert.equal(f.state.some(row=>row.kind==="twitch"),false);
});
for(const option of [{clientId:""},{tokens:{refresh_token:"fixture-refresh"}},{badCipher:true}])test("Twitch missing/invalid revocation credential never calls provider "+Object.keys(option)[0],async()=>{
 const f=fixture(option);const r=await f.request("twitch");
 assert.equal(r.data.disconnected,true);assert.equal(r.data.providerRevocation,"unconfirmed");
 assert.deepEqual(f.calls,["list-connections","change-platform-connection"]);
});
for(const mutation of [409,503])test("Unconfirmed or stale local delete "+mutation+" never calls provider",async()=>{
 const f=fixture({mutation});const r=await f.request("twitch");
 assert.equal(r.code,mutation===409?409:502);assert.equal(r.data.disconnected,undefined);
 assert.deepEqual(f.calls,["list-connections","change-platform-connection"]);
 assert.equal(f.state[0].kind,"twitch");assert.equal(f.cacheClears.length,0);
});
test("YouTube disconnect is local only and warns about project-wide Google revocation",async()=>{
 const f=fixture();const r=await f.request("youtube");
 assert.equal(r.code,200);assert.equal(r.data.disconnected,true);assert.equal(r.data.providerRevoked,null);
 assert.equal(r.data.providerRevocation,"manual_required");assert.match(r.data.message,/login/);
 assert.deepEqual(f.calls,["list-connections","change-platform-connection"]);assert.equal(f.state[0].kind,"twitch");
});
test("A missing local account or different environment makes no provider call",async()=>{
 const f=fixture({rows:[{id:"staging",kind:"twitch",label:"Twitch [STAGING]"}]});
 const r=await f.request("twitch");assert.equal(r.data.providerRevocation,"not_attempted");
 assert.deepEqual(f.calls,["list-connections"]);assert.equal(f.state[0].id,"staging");
});
test("Staging deletes only its own platform revision and leaves production row intact",async()=>{
 const rows=[{id:"prod",kind:"twitch",label:"Twitch",public_value:"prod",updated_at:"2026-12-25T12:00:00Z"},
  {id:"twitch-fixture",kind:"twitch",label:"Twitch [STAGING]",public_value:"stage",updated_at:"2026-12-25T12:00:00Z",secret_ciphertext:"v1.fixture"}];
 const f=fixture({rows,staging:true});const r=await f.request("twitch");assert.equal(r.data.providerRevoked,null);
 assert.equal(r.data.providerRevocation,"not_attempted");assert.match(r.data.message,/produção/);
 assert.deepEqual(f.calls,["list-connections","change-platform-connection"]);
 assert.deepEqual(f.state.map(row=>row.id),["prod"]);
});
test("Unauthorized or invalid platform requests make no provider or database calls",async()=>{
 const f=fixture({authenticated:false});assert.equal((await f.request("twitch")).code,401);assert.deepEqual(f.calls,[]);
 const g=fixture();assert.equal((await g.request("kick")).code,400);assert.deepEqual(g.calls,[]);
});
test("Both UI disconnect entry points require confirmation and display the actual API outcome",()=>{
 for(const path of ["public/studio-app.js","public/studio-mod-center-management.js"]){
  const source=file(path);
  assert.match(source,/Desconectar YouTube somente do Studio\?/);
  assert.match(source,/não será revogada automaticamente, para proteger o login/);
  assert.match(source,/Desconectar Twitch do Studio e solicitar a revogação do token de acesso, quando aplicável\?/);
  assert.match(source,/if\(!confirm\(warning\)\)return/);
  assert.match(source,/result\.message\|\|"Atualize o status e confira as permissões na plataforma\."/);
 }
});
