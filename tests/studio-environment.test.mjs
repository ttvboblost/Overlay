import test from "node:test";
import assert from "node:assert/strict";
import environment from "../studio-environment.js";
import { resolveGoogleAudience,parseStagingSubjects } from "../supabase/functions/studio-sync-v2/google-audience.mjs";

const {resolveStudioEnvironment:resolve,blockedStagePath}=environment;
const prodRef="wxhmdvbsktdtdtzeweru",clipRef="cnknqqsyqbegckdxvafy";
const chatbotRef="jdwcjxwejpopqdfxifuu";
const prodAudience=resolveGoogleAudience("https://"+prodRef+".supabase.co");
const stageRef="abcdefghijklmnopqrst";
const stageOrigin="https://bob-lost-studio-staging.onrender.com";
const stageBase="https://"+stageRef+".supabase.co/functions/v1/";
const stage={
  STUDIO_STAGING:"true",STUDIO_STAGING_PROJECT_REF:stageRef,
  STUDIO_STAGING_GOOGLE_SUBJECTS:"1234567890123456,9876543210123456",
  RENDER_EXTERNAL_URL:stageOrigin,SUPABASE_SYNC_URL:stageBase+"studio-sync-v2",
  STUDIO_STAGING_NATIVE_HANDOFF_URL:stageBase+"studio-native-handoff",
  STUDIO_STAGING_GOOGLE_CLIENT_ID:"123456789012-fixture.apps.googleusercontent.com",
  STUDIO_STAGING_YOUTUBE_CLIENT_ID:"987654321012-fixture.apps.googleusercontent.com",
  STUDIO_STAGING_TWITCH_CLIENT_ID:"fixture-twitch",
  STUDIO_STAGING_GOOGLE_CLIENT_SECRET:"fixture-google-secret",
  STUDIO_STAGING_TWITCH_CLIENT_SECRET:"fixture-twitch-secret",
  STUDIO_STAGING_YOUTUBE_CLIENT_SECRET:"fixture-youtube-secret",
  STUDIO_STAGING_SESSION_SECRET:"synthetic-only-staging-session-secret",
  STUDIO_STAGING_GOOGLE_REDIRECT_URI:stageOrigin+"/auth/google/callback",
  STUDIO_STAGING_TWITCH_REDIRECT_URI:stageOrigin+"/auth/platform/twitch/callback",
  STUDIO_STAGING_YOUTUBE_REDIRECT_URI:stageOrigin+"/auth/platform/youtube/callback"
};
test("production defaults and explicit test overrides are unchanged",()=>{
  const result=resolve({});
  assert.equal(result.staging,false);
  assert.equal(result.sync,"https://"+prodRef+".supabase.co/functions/v1/studio-sync-v2");
  assert.equal(result.handoff,"https://"+prodRef+".supabase.co/functions/v1/studio-native-handoff");
  assert.equal(resolve({SUPABASE_SYNC_URL_V2:"https://test.invalid/sync"}).sync,"https://test.invalid/sync");
  assert.deepEqual(result.aliases,{});
  for(const env of [{RENDER_SERVICE_NAME:"bob-lost-studio-staging"},{RENDER_SERVICE_ID:"srv-dc94nrojo6nc73bgfnvg"},
    {RENDER_EXTERNAL_HOSTNAME:new URL(stageOrigin).host},{RENDER_EXTERNAL_URL:stageOrigin},{STUDIO_STAGING:"TRUE"},
    {STUDIO_STAGING_PROJECT_REF:stageRef}])assert.throws(()=>resolve(env));
});
test("isolated stage requires exact origins, function URLs and dedicated credentials",()=>{
 const result=resolve(stage);
 assert.equal(result.sync,stage.SUPABASE_SYNC_URL);
 assert.equal(result.handoff,stage.STUDIO_STAGING_NATIVE_HANDOFF_URL);
 assert.equal(result.aliases.GOOGLE_CLIENT_ID,stage.STUDIO_STAGING_GOOGLE_CLIENT_ID);
 assert.equal(result.aliases.YOUTUBE_CLIENT_ID,stage.STUDIO_STAGING_YOUTUBE_CLIENT_ID);
 assert.equal(result.aliases.SESSION_SECRET,stage.STUDIO_STAGING_SESSION_SECRET);
 assert.equal(result.permitsSubject("1234567890123456"),true);assert.equal(result.permitsSubject("unknown"),false);
 for(const bad of [
   {STUDIO_STAGING_PROJECT_REF:prodRef},{STUDIO_STAGING_PROJECT_REF:clipRef},{STUDIO_STAGING_PROJECT_REF:chatbotRef},
   {STUDIO_STAGING_PROJECT_REF:"bad"},{RENDER_EXTERNAL_URL:"https://bob-lost-studio.onrender.com"},
   {RENDER_EXTERNAL_URL:stageOrigin+"/"},{RENDER_EXTERNAL_HOSTNAME:"production.invalid"},{RENDER_SERVICE_NAME:"bob-lost-studio"},
   {STUDIO_STAGING_SUPABASE_REF:stageRef},
   {SUPABASE_SYNC_URL:undefined},{SUPABASE_SYNC_URL:resolve({}).sync},{SUPABASE_SYNC_URL:stageBase+"studio-sync-v2?foo=1"},
   {STUDIO_STAGING_NATIVE_HANDOFF_URL:resolve({}).handoff},
   {SUPABASE_SYNC_URL_V2:resolve({}).sync},{GOOGLE_CLIENT_ID:"any"},{SESSION_SECRET:"any"},
   {TWITCH_APP_SECRET:"any"},{STUDIO_HANDOFF_SIGNING_KEY:"any"},{BOB_LOST_CLIPS_API_KEY:"any"},
   {STUDIO_STAGING_GOOGLE_SUBJECTS:""},{STUDIO_STAGING_GOOGLE_SUBJECTS:"invalid"},
   {STUDIO_STAGING_GOOGLE_CLIENT_ID:prodAudience},
   {STUDIO_STAGING_YOUTUBE_CLIENT_ID:stage.STUDIO_STAGING_GOOGLE_CLIENT_ID},
   {STUDIO_STAGING_YOUTUBE_CLIENT_ID:undefined},{STUDIO_STAGING_SESSION_SECRET:"short"},
   {STUDIO_STAGING_TWITCH_CLIENT_SECRET:""},{STUDIO_STAGING_YOUTUBE_REDIRECT_URI:stageOrigin+"/auth/platform/youtube/callback?foo=1"},
   {STUDIO_STAGING_GOOGLE_REDIRECT_URI:"https://bob-lost-studio.onrender.com/auth/google/callback"},
   {BLS_ANDROID_GOOGLE_NATIVE:"1"},{BLS_STUDIO_NATIVE_LIVE_ROLLOUT:"1"},{STUDIO_KICK_DECK:"1"},{BLS_QA_AUTH_MODE:"temporary"}
 ])assert.throws(()=>resolve({...stage,...bad}));
});
test("native, Clips and Kick route families are unavailable on web-only staging",()=>{
 for(const path of ["/auth/native/start","/AUTH/ANDROID-GOOGLE/exchange","/auth/clips/callback","/api/clip/service-health","/api/clips/history","/api/android-update/status","/api/connections/fixture/reveal","/auth/platform/kick/callback","/api/webhooks/kick","/api/kick/status"])assert.equal(blockedStagePath(path),true);
 for(const path of ["/","/auth/google","/auth/google/callback","/auth/platform/twitch","/auth/platform/youtube/callback","/api/auth/me"])assert.equal(blockedStagePath(path),false);
});
test("Edge Google audience requires isolated project and distinct Google Cloud project",()=>{
 assert.match(prodAudience,/^882640420064-/);
 assert.equal(parseStagingSubjects(stage.STUDIO_STAGING_GOOGLE_SUBJECTS).has("1234567890123456"),true);
 for(const value of [undefined,"","foo","1234567890123456,1234567890123456"])assert.equal(parseStagingSubjects(value),null);
 assert.equal(resolveGoogleAudience("https://"+prodRef+".supabase.co/"),prodAudience);
 assert.equal(resolveGoogleAudience("https://"+prodRef+".supabase.co",stageRef,stage.STUDIO_STAGING_GOOGLE_CLIENT_ID),null);
 const url="https://"+stageRef+".supabase.co";
 assert.equal(resolveGoogleAudience(url,stageRef,stage.STUDIO_STAGING_GOOGLE_CLIENT_ID),stage.STUDIO_STAGING_GOOGLE_CLIENT_ID);
 for(const [target,ref,aud] of [
  [url,undefined,undefined],[url,stageRef,undefined],[url,stageRef,prodAudience],
  [url,stageRef,"882640420064-other.apps.googleusercontent.com"],[url+"/path",stageRef,stage.STUDIO_STAGING_GOOGLE_CLIENT_ID],
  [url+"?other=1",stageRef,stage.STUDIO_STAGING_GOOGLE_CLIENT_ID],
  ["https://"+clipRef+".supabase.co",clipRef,stage.STUDIO_STAGING_GOOGLE_CLIENT_ID],
  ["https://"+chatbotRef+".supabase.co",chatbotRef,stage.STUDIO_STAGING_GOOGLE_CLIENT_ID],
  ["http://localhost:54321",stageRef,stage.STUDIO_STAGING_GOOGLE_CLIENT_ID]
 ])assert.equal(resolveGoogleAudience(target,ref,aud),null);
});
test("actual staging HTTP entry points pin callbacks; no native handoff or provider traffic", {timeout:20000}, async t=>{
 const {fork}=await import("node:child_process");
 const {createHmac}=await import("node:crypto");
 const {once}=await import("node:events");
 const {mkdtemp,writeFile,rm}=await import("node:fs/promises");
 const {tmpdir}=await import("node:os");
 const {join}=await import("node:path");
 const {fileURLToPath}=await import("node:url");
 const root=fileURLToPath(new URL("..",import.meta.url));
 const dir=await mkdtemp(join(tmpdir(),"studio-stage-boundary-"));
 t.after(()=>rm(dir,{recursive:true,force:true}));
 const preload=join(dir,"guard.cjs");
 await writeFile(preload,`
 const http=require("node:http"),listen=http.Server.prototype.listen;
 const {OAuth2Client}=require(require.resolve("google-auth-library",{paths:[process.cwd()]}));
 OAuth2Client.prototype.getToken=async({code})=>({tokens:{id_token:code}});
 OAuth2Client.prototype.verifyIdToken=async({idToken})=>({getPayload:()=>({sub:idToken==="fixture-denied"?"9999999999999999":"1234567890123456",email:"fixture@example.invalid",email_verified:true})});
 http.Server.prototype.listen=function(...args){this.once("listening",()=>process.send({port:this.address().port}));return listen.apply(this,args)};
 const calls=[];
 process.on("message",()=>process.send({calls}));
 global.fetch=async(url,init={})=>{
  calls.push({url:String(url),redirect:init.redirect,action:JSON.parse(init.body||"{}").action});
  if(String(url)!==${JSON.stringify(stage.SUPABASE_SYNC_URL)}||init.redirect!=="error")throw new Error("fixture blocked outbound fetch");
  const body=JSON.parse(init.body);
  if(body.action==="validate-session"&&body.sessionToken==="stage-sid")return Response.json({valid:true,email:"fixture@example.invalid",role:"user"});
  if(body.action==="create-session"&&body.idToken==="fixture-allowed")return Response.json({sessionToken:"stage-sid",role:"user"});
  if(body.action==="authorize-room"&&body.roomKey==="foreign")return Response.json({authorized:false});
  if(body.action==="get-my-room-key")return Response.json({});
  if(body.action==="ensure-room"&&body.ciphertext)return Response.json({ciphertext:body.ciphertext});
  if(body.action==="store-room-key")return Response.json({ok:true});
  throw new Error("fixture blocked unexpected Edge action");
 };
 `);
 const child=fork(join(root,"server.js"),[],{cwd:root,execArgv:["--require",preload],env:{...stage,PORT:"0"},stdio:["ignore","ignore","ignore","ipc"]});
 t.after(async()=>{if(child.exitCode===null&&child.signalCode===null){const done=once(child,"exit");child.kill();await done;}});
 const [ready]=await once(child,"message");
 const origin="http://127.0.0.1:"+ready.port;
 const {request}=await import("node:http");
 const payload=Buffer.from(JSON.stringify({sub:"1234567890123456",email:"fixture@example.invalid",sid:"stage-sid",role:"user",exp:Date.now()/1000+3600})).toString("base64url");
 const cookie="bob_studio_session="+payload+"."+createHmac("sha256",stage.STUDIO_STAGING_SESSION_SECRET).update(payload).digest("base64url");
 async function req(path,{host=new URL(stageOrigin).host,proto="https",method="GET",cookies=cookie}={}){
  return new Promise((resolve,reject)=>{
   const outgoing=request(origin+path,{method,headers:{Host:host,"X-Forwarded-Proto":proto,Cookie:cookies}},response=>{
    let body="";response.setEncoding("utf8");response.on("data",chunk=>body+=chunk);
    response.on("end",()=>resolve({status:response.statusCode,headers:new Headers(response.headers),json:async()=>JSON.parse(body)}));
   });outgoing.on("error",reject);outgoing.end();
  });
 }
 for(const [path,client,callback] of [
  ["/auth/google",stage.STUDIO_STAGING_GOOGLE_CLIENT_ID,stage.STUDIO_STAGING_GOOGLE_REDIRECT_URI],
  ["/auth/platform/twitch",stage.STUDIO_STAGING_TWITCH_CLIENT_ID,stage.STUDIO_STAGING_TWITCH_REDIRECT_URI],
  ["/auth/platform/youtube",stage.STUDIO_STAGING_YOUTUBE_CLIENT_ID,stage.STUDIO_STAGING_YOUTUBE_REDIRECT_URI]
 ]) {
  const r=await req(path);assert.equal(r.status,302);const location=new URL(r.headers.get("location"));
  assert.equal(location.searchParams.get("client_id"),client);
  assert.equal(location.searchParams.get("redirect_uri"),callback);
  assert.equal((await req(path,{host:"bob-lost-studio.onrender.com"})).status,403);
  assert.equal((await req(path,{proto:"http"})).status,403);
 }
 for(const [path,method] of [["/auth/native/start","POST"],["/auth/android-google/start","POST"],
  ["/auth/clips","GET"],["/auth/clips/callback","GET"],["/api/clip/service-health","GET"],
  ["/api/clips/history","GET"],["/api/android-update/status","GET"],["/api/connections/fixture/reveal","POST"],["/auth/platform/kick","GET"],["/api/webhooks/kick","POST"]])
   assert.equal((await req(path,{method})).status,404,path);
 const response=await req("/api/auth/me");assert.equal(response.status,200);assert.equal((await response.json()).authenticated,true);
 async function callback(code){
  const start=await req("/auth/google?next="+encodeURIComponent("/studio/foreign"),{cookies:""});
  const state=new URL(start.headers.get("location")).searchParams.get("state");
  const tx=start.headers.get("set-cookie").split(";")[0];
  return req("/auth/google/callback?"+new URLSearchParams({state,code}),{cookies:tx});
 }
 const refused=await callback("fixture-denied");assert.equal(refused.status,401);
 const allowed=await callback("fixture-allowed");assert.equal(allowed.status,302);
 assert.match(allowed.headers.get("location"),/^\/studio\/[A-Za-z0-9_-]{32}$/);assert.notEqual(allowed.headers.get("location"),"/studio/foreign");
 const status=once(child,"message");child.send({});const [reported]=await status;
 assert.deepEqual(reported.calls.map(c=>c.action),["validate-session","create-session","authorize-room","get-my-room-key","ensure-room","store-room-key"]);
 assert.ok(reported.calls.every(c=>c.url===stage.SUPABASE_SYNC_URL&&c.redirect==="error"));
});
