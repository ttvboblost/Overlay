import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
const source=readFileSync(new URL("../server.js",import.meta.url),"utf8");
const start=source.indexOf('app.post("/auth/logout",');
const end=source.indexOf("\n});",start)+4;
const sync=source.slice(source.indexOf("async function callSyncFunction("),source.indexOf("async function loadPersistentState("));
async function handler({status=200,body={ok:true},networkError=false,user={sid:"test"}}={}) {
 let fn; const calls=[];
 vm.runInNewContext(sync+source.slice(start,end),{app:{post:(_,f)=>fn=f},readStudioSession:()=>user,
   liveQA:null,SUPABASE_SYNC_URL:"test",AbortSignal,fetch:async(_url,opts)=>{
    assert.equal(JSON.parse(opts.body).action,"revoke-session");calls.push("revoke");
    if(networkError)throw Error("offline");
    return {status,ok:status>=200&&status<300,text:async()=>JSON.stringify(body)};
   },console:{error:()=>{}},GOOGLE_SESSION_COOKIE:"session"});
 const res={status(n){calls.push(n);return this},set(k,v){assert.equal(k,"Cache-Control");assert.equal(v,"no-store");return this},json(){return this},clearCookie(){calls.push("clear");return this},end(){return this}};
 await fn({},res);return calls;
}
test("failed remote revocation returns retryable failure without clearing session",async()=>{
 for(const options of [{networkError:true},{status:503},{status:401,body:{error:"gateway"}},{status:403,body:{error:"account_not_authorized"}},{body:{}},{body:{ok:false}},{body:null}]){
  assert.deepEqual(await handler(options),["revoke",503]);
 }
});
test("successful revocation clears session",async()=>assert.deepEqual(await handler(),["revoke","clear",204]));
test("already expired or revoked session logs out idempotently",async()=>assert.deepEqual(await handler({status:401,body:{error:"session_invalid"}}),["revoke","clear",204]));
test("anonymous logout remains idempotent",async()=>assert.deepEqual(await handler({user:null}),["clear",204]));

const html=readFileSync(new URL("../public/index.html",import.meta.url),"utf8");
const script=html.slice(html.indexOf('document.getElementById("studioStartupRetry")?.'),html.indexOf("</script>",html.indexOf('document.getElementById("studioStartupRetry")?.')));
async function client(status, networkError=false){
 let button,click; const navigations=[],alerts=[],requests=[];
 await vm.runInNewContext(script,{
  document:{getElementById:()=>null,querySelector:()=>({appendChild(el){button=el}}),createElement:()=>({disabled:false,addEventListener(_,fn){click=fn}})},
  location:{pathname:"/studio/test",search:"",replace(url){navigations.push(url)}},AbortSignal,
  fetch:async(url,options)=>{requests.push([url,options]);if(url==="/api/auth/me")return {ok:true,status:200,json:async()=>({user:{role:"user"}})};
   if(networkError)throw Error("offline");return {status};},
  alert:message=>alerts.push(message),console
 });
 assert.ok(button);assert.ok(click);
 return {button,click,navigations,alerts,requests};
}
test("client only leaves Studio after confirmed logout",async()=>{
 const ui=await client(204);await Promise.all([ui.click(),ui.click()]);
 assert.deepEqual(ui.navigations,["/login?next=%2Fstudio%2Ftest"]);assert.deepEqual(ui.alerts,[]);
 assert.equal(ui.requests.length,2);assert.equal(ui.requests[1][1].method,"POST");assert.equal(ui.requests[1][1].cache,"no-store");
});
test("client remains logged in and permits retry on failure",async()=>{
 for(const [status,offline] of [[503,false],[200,false],[401,false],[0,true]]){
  const ui=await client(status,offline);await ui.click();
  assert.deepEqual(ui.navigations,[]);assert.equal(ui.alerts.length,1);assert.equal(ui.button.disabled,false);
  await ui.click();assert.equal(ui.requests.length,3);
 }
});
