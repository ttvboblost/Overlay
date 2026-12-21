import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { request } from "node:http";
import { createHmac,createHash,generateKeyPairSync,sign } from "node:crypto";
import {temporaryQaProfile,validatedQaSession,TEMPORARY_PROJECT_REF} from "../supabase/functions/studio-sync-v2/temporary-qa.mjs";
import { once } from "node:events";
import { liveHomologation, verifyLiveHomologation } from "../server/live-homologation.js";
import { edgeDeploymentProfile, PRODUCTION_GOOGLE_AUDIENCE } from "../supabase/functions/studio-sync-v2/deployment-profile.mjs";

const projectRef = "abcdefghijklmnopqrst";
const origin = "https://bob-lost-studio-staging.onrender.com";
const google = "1234-testclient.apps.googleusercontent.com";
const sync = "https://" + projectRef + ".supabase.co/functions/v1/studio-sync-v2";
const env = {
  BLS_NATIVE_LIVE_ENABLED:"1", STUDIO_STAGING:"true", RENDER_EXTERNAL_URL:origin, STUDIO_STAGING_PROJECT_REF:projectRef,
  GOOGLE_REDIRECT_URI:origin+"/auth/google/callback", GOOGLE_CLIENT_ID:google, GOOGLE_CLIENT_SECRET:"unused-fixture",
  SESSION_SECRET:"test session signing material, localhost only", SUPABASE_SYNC_URL:sync,
};
const profile = { profile:"bob-live-qa-v1", projectRef, googleClientId:google };

test("Live QA has no default or production fallback", async () => {
  assert.equal(liveHomologation({}), null);
  const config = liveHomologation(env);
  assert.equal(config.syncUrl, sync);
  for (const more of [
    { STUDIO_STAGING:"false" }, { RENDER_EXTERNAL_URL:"https://bob-lost-studio.onrender.com" },
    { STUDIO_STAGING_PROJECT_REF:"wxhmdvbsktdtdtzeweru" }, { STUDIO_STAGING_PROJECT_REF:"cnknqqsyqbegckdxvafy" },
    { SUPABASE_SYNC_URL:undefined }, { SUPABASE_SYNC_URL:sync.replace("v2","staging") },
    { GOOGLE_REDIRECT_URI:undefined }, { GOOGLE_CLIENT_ID:PRODUCTION_GOOGLE_AUDIENCE }, { SESSION_SECRET:"weak" },
    { STUDIO_HANDOFF_SIGNING_KEY:"fixture" }, { BOB_LOST_CLIPS_API_KEY:"fixture" },
  ]) assert.throws(() => liveHomologation({...env, ...more}), /homologação|Homologação/);
  await verifyLiveHomologation(config, async arg => { assert.deepEqual(arg,{action:"deployment-profile"}); return profile; });
  for (const wrong of [{}, {...profile,projectRef:"other"},{...profile,googleClientId:PRODUCTION_GOOGLE_AUDIENCE}])
    await assert.rejects(verifyLiveHomologation(config, async () => wrong));
});

test("QA Edge requires its own project, login and limited tester set", () => {
  const url = "https://" + projectRef + ".supabase.co";
  const qa = {BOB_LIVE_QA_PROJECT_REF:projectRef,BOB_LIVE_QA_GOOGLE_CLIENT_ID:google,BOB_LIVE_QA_TEST_EMAILS:" qa@example.test , qa2@example.test "};
  assert.equal(edgeDeploymentProfile(() => undefined, url), null);
  const current = edgeDeploymentProfile(k => qa[k], url);
  assert.equal(current.googleClientId,google);
  assert.equal(current.permits("qa2@example.test"),true);
  assert.equal(current.permits("unlisted@example.test"),false);
  assert.throws(() => edgeDeploymentProfile(k => qa[k], "https://another-project.supabase.co"));
  for (const extra of [{BOB_LIVE_QA_GOOGLE_CLIENT_ID:PRODUCTION_GOOGLE_AUDIENCE},{BOB_LIVE_QA_TEST_EMAILS:""}])
    assert.throws(() => edgeDeploymentProfile(k => ({...qa,...extra})[k], url));
});

async function start(t, {configured=true, backendProfile=profile,extraEnv={}, syncTarget=sync}={}) {
  const socket=createServer().listen(0,"127.0.0.1");
  await once(socket,"listening");
  const {port}=socket.address();
  await new Promise(resolve=>socket.close(resolve));
  const fixture = `
    global.fetch = async (url, options) => {
      if (url !== ${JSON.stringify(syncTarget)}) throw new Error("Fixture refused network");
      if (options.redirect !== "error") throw new Error("Unexpected redirect policy");
      const b=JSON.parse(options.body);
      if(b.action==="deployment-profile")return Response.json(${JSON.stringify(backendProfile)});
      if(b.action==="create-qa-session") {
        global.qaSessions ||= new Set();
        global.qaSessions.add(JSON.parse(b.signed).tokenHash);
        return Response.json({ok:true});
      }
      if(b.action==="ensure-room") {
        const tokenHash=require("node:crypto").createHash("sha256").update(b.sessionToken).digest("hex");
        if(!global.qaSessions?.has(tokenHash))return Response.json({error:"not_authorized"},{status:403});
        global.sharedQaRoom ||= b.ciphertext;
        return Response.json({ciphertext:global.sharedQaRoom});
      }
      if(b.action==="load")return Response.json({state:{scenes:[],layers:[]}});
      if(b.sessionToken==="account-session" && b.action==="list-connections")
        return Response.json({connections:Object.values(global.qaConnections ||= {})});
      if(b.sessionToken==="account-session" && b.action==="save-connection"){
        (global.qaConnections ||= {})[b.label]={kind:b.kind,label:b.label,endpoint:b.endpoint,secret_ciphertext:b.secretCiphertext};
        return Response.json({ok:true});
      }
      return Response.json({ok:true,valid:true});
    };
    require("./server.js");`;
  const child = spawn(process.execPath,["-e",fixture],{env:{PATH:process.env.PATH,PORT:String(port),...(configured?env:{SESSION_SECRET:env.SESSION_SECRET}),...extraEnv}});
  t.after(() => child.kill());
  const output = await new Promise((resolve,reject) => {
    let lines="";
    const append = data=>{lines+=data;if(lines.includes("Bob Lost Studio listening"))resolve({listening:true,lines});};
    child.stdout.on("data",append);
    child.stderr.on("data",append);
    child.on("error",reject);
    child.on("exit",code=>resolve({listening:false,code,lines}));
  });
  return {...output, port, call: (path, options) => fetch("http://127.0.0.1:" + port + path,{redirect:"manual",...options})};
}

function qaCookie() {
  const body=Buffer.from(JSON.stringify({sub:"qa-user-one",email:"qa@example.test",sid:"account-session",role:"user",roomKey:"qalocalroom",exp:Math.floor(Date.now()/1000)+60})).toString("base64url");
  return "bob_studio_session="+body+"."+createHmac("sha256",env.SESSION_SECRET).update(body).digest("base64url");
}
test("Normal Studio hides Live; bad QA Edge prevents listening", {timeout:10000}, async t => {
  const regular = await start(t,{configured:false});
  const cookie=qaCookie();
  assert.equal((await regular.call("/api/live/status",{headers:{cookie}})).status,404);
  assert.doesNotMatch(await (await regular.call("/studio/qalocalroom",{headers:{cookie}})).text(), /<meta name="bls-live-homologation"/);
  const wrong = await start(t,{backendProfile:{...profile,profile:"unrecognized"}});
  assert.equal(wrong.listening,false);
  assert.equal(wrong.code,1);
  assert.match(wrong.lines,/não confirmou/);
});

test("Two QA phone roles use the normal Studio entry points without a stream or external requests", {timeout:10000}, async t => {
  const stage = await start(t);
  assert.ok(stage.listening);
  const cookie=qaCookie();
  const get=(path)=>stage.call(path,{headers:{cookie}});
  const post=(path,body,native=false)=>stage.call("/api/live/"+path,{method:"POST",headers:{cookie,"Content-Type":"application/json",...(native?{"X-BLS-Native":"1"}:{})},body:JSON.stringify(body)});
  const studio=await get("/studio/qalocalroom");
  assert.equal(studio.status,200);
  assert.match(await studio.text(),/<meta name="bls-live-homologation" content="1">/);
  assert.match(await (await get("/output/qalocalroom?native=1")).text(), /__BOB_LOST_OUTPUT_BOOT__/);
  assert.equal((await get("/api/clip/service-health")).status,404);
  assert.equal((await get("/auth/clips")).status,404);
  const nativeAuth = await new Promise((resolve,reject)=>{
    const req = request({hostname:"127.0.0.1",port:stage.port,path:"/auth/native/start",method:"POST",
      headers:{host:new URL(origin).host,origin,"Content-Type":"application/json"}},res=>{
      let raw=""; res.setEncoding("utf8").on("data",s=>raw+=s).on("end",()=>resolve({status:res.statusCode,raw}));
    });
    req.on("error",reject); req.end(JSON.stringify({platform:"google"}));
  });
  assert.equal(nativeAuth.status,200);
  assert.equal(new URL(JSON.parse(nativeAuth.raw).url).origin,origin);
  assert.equal((await post("destinations",{platform:"custom",ingestUrl:"rtmp://ingest.example.test/app",streamKey:"synthetic-test-key"})).status,400);
  assert.equal((await post("destinations",{platform:"custom",ingestUrl:"rtmps://independent.example.test/app",streamKey:"synthetic-test-key"})).status,200);
  const started=await (await post("start",{destination:"custom"},true)).json();
  assert.equal(started.rtmpUrl,"rtmps://independent.example.test/app/synthetic-test-key");
  const status=async()=> (await get("/api/live/status")).json();
  const claim={sessionId:started.sessionId,nativeToken:started.nativeToken};
  assert.equal((await post("heartbeat",{...claim,state:"live"},true)).status,200);
  assert.equal((await status()).live,true);
  const queued=await (await post("command",{sessionId:claim.sessionId,id:"fixture_mute_a01",kind:"mute",muted:true})).json();
  assert.equal(queued.command.status,"pending");
  const received=await (await post("heartbeat",{...claim,state:"live"},true)).json();
  assert.equal(received.command.id,"fixture_mute_a01");
  assert.equal((await post("heartbeat",{...claim,state:"live",ackId:received.command.id,muted:true},true)).status,200);
  assert.equal((await status()).muted,true);
  assert.equal((await post("command",{sessionId:claim.sessionId,id:"fixture_stop_a01",kind:"stop"})).status,202);
  assert.equal((await status()).command.status,"pending");
  assert.equal((await post("stop",claim,true)).status,200);
  assert.equal((await status()).state,"stopped");
});

const qaOrigin="https://bob-lost-live-qa.onrender.com";
const qaSync="https://"+TEMPORARY_PROJECT_REF+".supabase.co/functions/v1/studio-sync-v2";
const qaInvite=createHash("sha256").update("known fixture, never used outside tests").digest("hex");
const pair=generateKeyPairSync("ed25519");
const binding={projectRef:TEMPORARY_PROJECT_REF,publicKey:pair.publicKey.export({type:"spki",format:"der"}).toString("base64")};
const temporary=temporaryQaProfile("https://"+TEMPORARY_PROJECT_REF+".supabase.co",binding);
const qaEnv={BLS_QA_AUTH_MODE:"temporary",RENDER_EXTERNAL_URL:qaOrigin,STUDIO_STAGING_PROJECT_REF:TEMPORARY_PROJECT_REF,SUPABASE_SYNC_URL:qaSync,
  GOOGLE_CLIENT_ID:"",GOOGLE_CLIENT_SECRET:"",GOOGLE_REDIRECT_URI:"",
  BLS_QA_INVITE_SHA256:createHash("sha256").update(qaInvite).digest("hex"),
  BLS_QA_INVITE_EXPIRES_AT:new Date(Date.now()+600000).toISOString(),BLS_QA_SIGNING_KEY:pair.privateKey.export({type:"pkcs8",format:"der"}).toString("base64")};
function localHttp(stage,path,{post,cookie}={}) {
  return new Promise((resolve,reject)=>{
    const headers={host:new URL(qaOrigin).host,...(cookie?{cookie}:{}),...(post?{origin:qaOrigin,"Content-Type":"application/x-www-form-urlencoded"}:{})};
    const req=request({hostname:"127.0.0.1",port:stage.port,path,method:post?"POST":"GET",headers},res=>{
      let raw="";res.setEncoding("utf8").on("data",s=>raw+=s).on("end",()=>resolve({status:res.statusCode,headers:res.headers,raw}));
    });
    req.on("error",reject);req.end(post);
  });
}
test("Temporary Edge proves exact project, signed session scope and short validity",async()=>{
  const now=Date.now();
  assert.throws(()=>temporaryQaProfile("https://"+TEMPORARY_PROJECT_REF+".supabase.co",null));
  assert.throws(()=>temporaryQaProfile("https://another-project.supabase.co",binding));
  const make=(at=now)=>{
    const signed=JSON.stringify({profile:temporary.profile,projectRef:temporary.projectRef,at,expires:at+600000,tokenHash:"a".repeat(64)});
    return {signed,signature:sign(null,Buffer.from(signed),pair.privateKey).toString("base64")};
  };
  assert.equal((await validatedQaSession(temporary,make(),now)).email,"bob-live-qa@example.invalid");
  assert.equal(await validatedQaSession(temporary,make(now-40000),now),null);
  assert.throws(()=>liveHomologation({...env,...qaEnv,RENDER_EXTERNAL_URL:origin}));
  assert.throws(()=>liveHomologation({...env,...qaEnv,BLS_QA_INVITE_EXPIRES_AT:new Date(now+25*3600000).toISOString()}));
});
test("Temporary form opens the same QA Studio in two independent sessions without Google",{timeout:10000},async t=>{
  const normal=await start(t,{configured:false});
  assert.equal((await localHttp(normal,"/auth/qa",{post:"invite="+qaInvite})).status,404);
  const stage=await start(t,{extraEnv:qaEnv,syncTarget:qaSync,backendProfile:temporary});
  assert.equal((await localHttp(stage,"/auth/google")).status,404);
  const form=await localHttp(stage,"/login");
  assert.match(form.raw,/action="\/auth\/qa"/);
  assert.ok(!form.raw.includes(qaInvite));
  assert.equal((await localHttp(stage,"/auth/qa",{post:"invite="+("b".repeat(64))})).status,401);
  const a=await localHttp(stage,"/auth/qa",{post:"invite="+qaInvite});
  const b=await localHttp(stage,"/auth/qa",{post:"invite="+qaInvite});
  assert.equal(a.status,303,a.raw);assert.equal(b.status,303,b.raw);
  assert.equal(a.headers.location,b.headers.location);
  const cookie=result=>result.headers["set-cookie"][0];
  assert.notEqual(cookie(a),cookie(b));
  for(const d of [a,b]){
    assert.match(cookie(d),/HttpOnly; Secure; SameSite=Lax/);
    assert.ok(!cookie(d).includes(qaInvite));
    assert.match((await localHttp(stage,d.headers.location,{cookie:cookie(d).split(";")[0]})).raw,/bls-live-homologation/);
  }
  for(let i=0;i<7;i++)assert.equal((await localHttp(stage,"/auth/qa",{post:"invite="+("b".repeat(64))})).status,401);
  assert.equal((await localHttp(stage,"/auth/qa",{post:"invite="+qaInvite})).status,429);
});
test("Expired temporary access stays disabled after server restart",{timeout:10000},async t=>{
  const stage=await start(t,{extraEnv:{...qaEnv,BLS_QA_INVITE_EXPIRES_AT:new Date(Date.now()-60000).toISOString()},syncTarget:qaSync,backendProfile:temporary});
  assert.equal((await localHttp(stage,"/login")).status,410);
  assert.equal((await localHttp(stage,"/auth/qa",{post:"invite="+qaInvite})).status,410);
});
