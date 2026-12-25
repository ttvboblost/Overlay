import test from "node:test";
import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {createHmac} from "node:crypto";
import {fileURLToPath} from "node:url";
import http from "node:http";

const root=fileURLToPath(new URL("../",import.meta.url));
const SECRET="qa-fixture-synthetic-session-secret-not-a-real-key";
const CLIPS_ORIGIN="https://bob-lost-clip.onrender.com";
const REF="abcdefghijklmnopqrst";
const SYNC_URL="https://"+REF+".supabase.co/functions/v1/studio-sync-v2";
const STAGE_HOST="bob-lost-studio-staging.onrender.com";
const PROD_HOST="bob-lost-studio.onrender.com";
const user={sub:"fixture-sub",email:"qa@example.invalid",sid:"fixture-session",role:"user",exp:Math.floor(Date.now()/1000)+120};
const encoded=Buffer.from(JSON.stringify(user)).toString("base64url");
const sign=text=>createHmac("sha256",SECRET).update(text).digest("base64url");
const sessionCookie="bob_studio_session="+encoded+"."+sign(encoded);

// Spawn the real server, but bind only loopback and intercept *all* fetch calls.
// Unexpected URLs fail and are recorded; no cloud credentials are passed.
// The production control below simulates the old external response, never sends it.
const bootstrap=`
 const http=require("node:http"),https=require("node:https");
 const originalListen=http.Server.prototype.listen;
 http.Server.prototype.listen=function(){
  return originalListen.call(this,0,"127.0.0.1",()=>process.send({type:"ready",port:this.address().port}));
 };
 http.request=https.request=http.get=https.get=function(){throw new Error("Fixture forbids client HTTP networking");};
 const syncUrl=process.env.FIXTURE_SYNC_URL;
 const clipOrigin="https://bob-lost-clip.onrender.com";
 const entries=[
  {id:"clip-fixture",kind:"clips",label:"fixture",endpoint:clipOrigin+"/api/clips/streamelements?key=fixture",public_value:"studio-oauth"},
  {id:"chat-fixture",kind:"chat",label:"fixture",endpoint:""}
 ];
 const response=data=>new Response(JSON.stringify(data),{status:200,headers:{"Content-Type":"application/json"}});
 global.fetch=async(input,init={})=>{
  const url=new URL(String(input));let body={};try{body=JSON.parse(init.body||"{}");}catch{}
  process.send({type:"outbound",origin:url.origin,path:url.pathname,action:body.action||null});
  if(url.href===syncUrl){
   if(body.action==="list-connections")return response({connections:entries});
   if(body.action==="get-connection")return response({connection:entries.find(item=>item.id===body.id)});
   if(body.action==="save-connection")return response({id:"saved-fixture"});
   if(body.action==="delete-connection")return response({deleted:true});
   if(body.action==="validate-session")return response({valid:true,role:"user"});
  }
  if(process.env.FIXTURE_MODE==="production"&&url.origin===clipOrigin&&url.pathname==="/health")return response({service:"fixture-clips"});
  throw new Error("Fixture blocked unexpected outbound request");
 };
 require("./server.js");
`;
async function fixture(t,mode){
 const env={PATH:process.env.PATH,PORT:"0",SESSION_SECRET:SECRET,FIXTURE_MODE:mode,FIXTURE_SYNC_URL:SYNC_URL};
 const host=mode==="staging"?STAGE_HOST:PROD_HOST;
 if(mode==="staging")Object.assign(env,{STUDIO_STAGING:"true",RENDER_EXTERNAL_HOSTNAME:host,RENDER_SERVICE_NAME:"bob-lost-studio-staging",STUDIO_STAGING_SUPABASE_REF:REF,SUPABASE_SYNC_URL:SYNC_URL,GOOGLE_REDIRECT_URI:"https://"+host+"/auth/google/callback"});
 else Object.assign(env,{RENDER_EXTERNAL_HOSTNAME:host,RENDER_SERVICE_NAME:"bob-lost-studio",SUPABASE_SYNC_URL_V2:SYNC_URL});
 // Even if a forgotten production default key was configured, staging must refuse it.
 if(mode==="staging")env.BOB_LOST_CLIPS_API_KEY="fixture-default-key";
 const child=spawn(process.execPath,["-e",bootstrap],{cwd:root,env,stdio:["ignore","ignore","pipe","ipc"]});
 const outbound=[];let stderr="";
 child.stderr.on("data",chunk=>stderr+=chunk);
 t.after(async()=>{if(child.exitCode===null&&child.signalCode===null){const exited=new Promise(resolve=>child.once("exit",resolve));child.kill();await exited;}});
 const port=await new Promise((resolve,reject)=>{
  const timer=setTimeout(()=>reject(new Error("Server fixture timed out: "+stderr)),10000);
  child.on("message",message=>{if(message.type==="outbound")outbound.push(message);if(message.type==="ready"){clearTimeout(timer);resolve(message.port);}});
  child.once("error",error=>{clearTimeout(timer);reject(error);});
  child.once("exit",code=>{clearTimeout(timer);reject(new Error("Server fixture exited "+code+": "+stderr));});
 });
 const request=(path,method="GET",body=undefined,cookie=sessionCookie)=>new Promise((resolve,reject)=>{
  const data=body===undefined?null:Buffer.from(JSON.stringify(body));
  const req=http.request({hostname:"127.0.0.1",port,path,method,headers:{Host:host,...(cookie?{Cookie:cookie}:{}),...(data?{"Content-Type":"application/json","Content-Length":data.length}:{})}},res=>{
   let content="";res.setEncoding("utf8");res.on("data",part=>content+=part);res.on("end",()=>{let json;try{json=JSON.parse(content);}catch{}resolve({status:res.statusCode,headers:res.headers,json});});
  });req.on("error",reject);req.setTimeout(5000,()=>req.destroy(new Error("Loopback request timed out")));req.end(data);
 });
 return {request,outbound};
}
function disabled(response,label){
 assert.equal(response.status,503,label);
 assert.equal(response.json?.error,"clips_disabled_in_staging",label);
 assert.equal(response.json?.ok,false,label);
 assert.equal(response.headers["cache-control"],"no-store",label);
 assert.equal(response.headers.location,undefined,label);
 assert.equal(response.headers["set-cookie"],undefined,label);
}

test("isolated staging denies Clips routes and credentials without outbound access",async t=>{
 const {request,outbound}=await fixture(t,"staging");
 const nonce="fixture_nonce_abcdefghijklmnop";
 const cookie=sessionCookie+"; bls_clips_oauth="+nonce+"."+sign(nonce+"|"+user.email+"|https://"+STAGE_HOST);
 const cases=[
  ["GET","/auth/clips"],["GET","/Auth/Clips/"],
  ["GET","/auth/clips/callback?nonce="+nonce+"&ticket="+"a".repeat(64)],
  ["GET","/api/clips/history"],["GET","/API/CLIPS/fixture"],
  ["GET","/api/clip/status"],["GET","/api/clip/service-health"],
  ["GET","/api/clip/management"],["POST","/api/clip/management/keys/nightbot/reset"],
  ["DELETE","/api/clip/management/keys/123"],["POST","/api/clip/management/twitch/disconnect"],
  ["POST","/api/clip/management/revoke"],["POST","/api/clip"],
  ["POST","/api/connections/clip-fixture/reveal"],
  ["POST","/api/connections/clip%2Dfixture/REVEAL/"],
  ["GET","/api/clips/future-route"],
 ];
 for(const [method,path] of cases)disabled(await request(path,method,undefined,cookie),method+" "+path);
 disabled(await request("/auth/clips","GET",undefined,""),"without cookie");
 disabled(await request("/api/connections","POST",{kind:"clips",secret:"synthetic",endpoint:CLIPS_ORIGIN}),"manual production endpoint");
 disabled(await request("/api/connections","POST",{kind:"clips",endpoint:"https://custom.example.invalid"}),"custom endpoint");
 assert.deepEqual(outbound,[],"dedicated routes and manual Clips saves should not even access Supabase");

 const list=await request("/api/connections");
 assert.equal(list.status,200);
 assert.deepEqual(list.json.connections.map(item=>item.kind),["chat"]);
 disabled(await request("/api/connections","POST",{id:"clip-fixture",kind:"chat"}),"existing clip update with another kind");
 disabled(await request("/api/connections/clip-fixture","DELETE"),"existing clip delete");
 assert.equal((await request("/api/connections","POST",{kind:"chat",label:"fixture"})).status,200);
 assert.equal((await request("/api/connections/chat-fixture","DELETE")).status,200);
 assert.equal((await request("/healthz","GET",undefined,"")).status,200);
 assert.equal((await request("/api/clipsx","GET",undefined,"")).status,404);
 assert.ok(outbound.length>0,"synthetic Supabase controls actually ran");
 assert.ok(outbound.every(item=>item.origin===new URL(SYNC_URL).origin),"no outbound access beyond the mocked isolated project");
 assert.equal(outbound.filter(item=>item.action==="save-connection").length,1,"only non-clip connection save");
 assert.equal(outbound.filter(item=>item.action==="delete-connection").length,1,"only non-clip connection delete");
});

test("production Clips route behavior stays intact with mocked external service",async t=>{
 const {request,outbound}=await fixture(t,"production");
 const oauth=await request("/auth/clips");
 assert.equal(oauth.status,302);
 const location=new URL(oauth.headers.location);
 assert.equal(location.origin,CLIPS_ORIGIN);
 assert.equal(location.pathname,"/auth/twitch");
 assert.equal(location.searchParams.get("studio_origin"),"https://"+PROD_HOST);
 assert.equal((await request("/api/clip/service-health")).json.online,true);
 const list=await request("/api/connections");
 assert.equal(list.status,200);
 assert.deepEqual(list.json.connections.map(item=>item.kind),["clips","chat"]);
 assert.ok(outbound.some(item=>item.origin===CLIPS_ORIGIN&&item.path==="/health"),"mock verified production route reached its unchanged target");
});
