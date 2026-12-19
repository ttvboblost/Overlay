import environment from "../studio-environment.js";
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import {readFileSync} from "node:fs";
const source=readFileSync(new URL("../server.js",import.meta.url),"utf8");
function section(start,end){
 const i=source.indexOf(start),j=source.indexOf(end,i);
 assert.ok(i>=0&&j>i);
 return source.slice(i,j);
}
test("only staging intercepts Clips before OAuth and API access",()=>{
 const code=section('if(process.env.STUDIO_STAGING==="true"){','app.set("trust proxy"');
 for(const flag of [undefined,"false","true"]){
  let paths,handler;
  vm.runInNewContext(code,{process:{env:{STUDIO_STAGING:flag}},app:{get(){},use:(p,f)=>{paths=p;handler=f;}}});
  if(flag!=="true"){assert.equal(handler,undefined);continue;}
  assert.deepEqual([...paths],["/auth/clips","/api/clip","/api/clips"]);
  handler({}, {set(k,v){assert.equal(v,"no-store");return this;},status(n){assert.equal(n,503);return this;},json(data){assert.equal(data.error,"clips_staging_unavailable");}});
 }
});
async function disconnect(platform,outcome){
 const events=[];
 let route;
 const ctx={app:{delete:(_,f)=>route=f},URLSearchParams,AbortSignal,
  readStudioSession:()=>({sid:"test"}),nativePlatformLabel:()=>platform,
  allStudioConnections:async()=>[{kind:platform,label:platform,secret_ciphertext:"sealed"}],
  changePlatformConnection:async()=>{if(outcome==="stale")throw Error();events.push("local");},
  decryptConnectionSecret:()=>JSON.stringify({access_token:"access",refresh_token:"refresh"}),
  platformOAuthCredentials:()=>({clientId:"client"}),recordNativeEvent:async()=>{},
  fetch:async(url,options)=>{events.push(options.body.get("token"));if(outcome==="timeout")throw Error("private");return {ok:outcome==="ok"};}};
 vm.runInNewContext(section("async function revokePlatformGrant","const nativeChatHistory"),ctx);
 const result=await route({params:{platform}},{status(){return this;},json:value=>value});
 if(outcome==="stale"){assert.deepEqual(events,[]);assert.equal(result.error,"platform_disconnect_failed");return;}
 assert.deepEqual(events,["local",platform==="twitch"?"access":"refresh"]);
 assert.equal(result.disconnected,true);
 assert.equal(result.providerRevoked,outcome==="ok");
 if(outcome!=="ok")assert.match(result.message,/não confirmada/);
 assert.doesNotMatch(JSON.stringify(result),/private|access|refresh/);
}
for(const platform of ["youtube","twitch"])for(const outcome of ["ok","rejected","timeout","stale"])
 test(platform+" disconnect "+outcome,()=>disconnect(platform,outcome));
test("failed persistence never starts a Stinger and slow persistence precedes timing",async()=>{
 const code=section("// Keep database latency","    rooms.set(key,nextState)");
 for(const fail of [true,false]){
  const order=[];
  const ctx={key:"room",nextState:{},ws:{},total:5000,transition:{config:{cut:50}},
   clients:new Map([["room",[{clientType:"output",readyState:1}]]]),WebSocket:{OPEN:1},
   savePersistentState:async()=>{await Promise.resolve();if(fail)throw Error("unsaved");order.push("saved");},
   send:()=>order.push("transition"),performance:{now:()=>order.push("start")},
   setTimeout:(cb,ms)=>{order.push(ms);cb();}};
  const result=vm.runInNewContext("(async()=>{"+code+"})()",ctx);
  if(fail)await assert.rejects(result,/unsaved/);else await result;
  assert.deepEqual(order,fail?[]:["saved","transition","start",2500]);
 }
});
test("staging platform callbacks ignore a production host and production redirect overrides",()=>{
 const code=source.slice(source.indexOf("function platformRedirectUri"),source.indexOf('return "https://"+host+path;}')+'return "https://"+host+path;}'.length);
 const env={STUDIO_STAGING:"true",TWITCH_REDIRECT_URI:"https://bob-lost-studio.onrender.com/auth/platform/twitch/callback"};
 const get=vm.runInNewContext(code+";platformRedirectUri",{process:{env},require:()=>environment});
 for(const platform of ["twitch","youtube"])assert.equal(get({get:()=>"bob-lost-studio.onrender.com"},platform),"https://bob-lost-studio-staging.onrender.com/auth/platform/"+platform+"/callback");
});
