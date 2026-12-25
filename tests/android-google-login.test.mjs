import assert from "node:assert/strict";
import test from "node:test";
import express from "express";
import {once} from "node:events";
import register from "../server/android-google-login.js";

async function fixture(t,enabled=true){
  const app=express();
  app.set("trust proxy",1);
  app.use(express.json());
  const host="bob-lost-studio.onrender.com", origin="https://"+host;
  app.use((req,_res,next)=>{req.headers.host=host;next();});
  const env={BLS_ANDROID_GOOGLE_NATIVE:enabled?"1":"0",GOOGLE_CLIENT_ID:"example.apps.googleusercontent.com",SESSION_SECRET:"x".repeat(32)};
  let called=0, identity={}, now=0;
  register(app,{env,now:()=>now,cookieValue:(req,name)=>req.headers.cookie?.startsWith(name+"=")?req.headers.cookie.slice(name.length+1):"",
    verify:async(_token,audience)=>{assert.equal(audience,env.GOOGLE_CLIENT_ID);return identity;},
    authorize:async()=>{called++;return {session:"synthetic",cookie:"studio_session"};}});
  const server=app.listen(0,"127.0.0.1");await once(server,"listening");t.after(()=>{server.closeAllConnections();server.close();});
  const request=(path,body={},cookie="",allowedOrigin=origin)=>fetch("http://127.0.0.1:"+server.address().port+"/auth/android-google/"+path,{
    method:"POST",headers:{host,"x-forwarded-proto":"https",origin:allowedOrigin,"content-type":"application/json",cookie},body:JSON.stringify(body)
  });
  async function begin(){
    const res=await request("start");assert.equal(res.status,200);
    const {nonce,clientId}=await res.json();assert.equal(clientId,env.GOOGLE_CLIENT_ID);
    const cookie=res.headers.get("set-cookie").split(";")[0];
    identity={sub:"google-account",email:"synthetic@example.com",email_verified:true,nonce};
    return {nonce,cookie};
  }
  return {request,begin,get called(){return called;},get identity(){return identity;},set now(v){now=v;}};
}
const token={idToken:"header.payload.signature"};

test("Android in-app Google login requires a sealed-in-origin authorization and allows one bound exchange",async t=>{
  const f=await fixture(t);const a=await f.begin();
  assert.equal((await f.request("exchange",token,a.cookie,"https://other.example")).status,403);
  const responses=await Promise.all([f.request("exchange",token,a.cookie),f.request("exchange",token,a.cookie)]);
  assert.deepEqual(responses.map(r=>r.status).sort(),[200,403]);
  assert.match(responses.find(r=>r.status===200).headers.getSetCookie().join(" "),/studio_session=synthetic.*HttpOnly.*Secure/);
  assert.equal(f.called,1);
});
test("nonce mismatch and expired challenges never create a session",async t=>{
  const f=await fixture(t);
  const a=await f.begin();f.identity.nonce="X".repeat(43);
  assert.equal((await f.request("exchange",token,a.cookie)).status,401);
  const b=await f.begin();f.now=301000;
  assert.equal((await f.request("exchange",token,b.cookie)).status,403);
  assert.equal(f.called,0);
});
test("native Google rollout is off by default",async t=>{
  const f=await fixture(t,false);assert.equal((await f.request("start")).status,404);
});
