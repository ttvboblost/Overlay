import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {productionRollout,createLiveAccess} from "../server/live-production-rollout.js";
const host="bob-lost-studio.onrender.com", origin="https://"+host;
const sync="https://wxhmdvbsktdtdtzeweru.supabase.co/functions/v1/studio-sync-v2";
const user={sub:"123456789012345678901",sid:"fixture-session"};
const good={BLS_STUDIO_NATIVE_LIVE_ROLLOUT:"1",BLS_STUDIO_NATIVE_LIVE_SUBJECTS:user.sub,RENDER_EXTERNAL_URL:origin};
test("Studio native live is off by default and rejects every wrong release profile",()=>{
  assert.equal(productionRollout({},sync),null);
  for(const invalid of [{STUDIO_STAGING:"true"},{STUDIO_STAGING_PROJECT_REF:"fixture"},
    {BLS_QA_AUTH_MODE:"temporary"},{RENDER_EXTERNAL_URL:"https://bob-lost-live-qa.onrender.com"},
    {BLS_STUDIO_NATIVE_LIVE_SUBJECTS:""}])assert.equal(productionRollout({...good,...invalid},sync),null);
  assert.equal(productionRollout(good,"https://example.test/functions/v1/studio-sync-v2"),null);
  assert.equal(productionRollout(good,sync).permits(user),true);
});
test("Pilot access stays account/HTTPS/origin bound and fails after session revoke or upstream failure",async()=>{
  let now=1,calls=0,valid=true;
  const access=createLiveAccess(productionRollout(good,sync),r=>r.user,async()=>{calls++;if(valid===null)throw Error();return {valid};},()=>now);
  const req=(over={},h={})=>({secure:true,user,method:"GET",path:"/status",get:k=>({host,...h})[k],...over});
  assert.equal((await access(req({}, {host:"example.test"}))).status,404);
  assert.equal((await access(req({secure:false}))).status,404);
  assert.equal((await access(req({user:{...user,sub:"999999999999999999999"}}))).status,404);
  assert.equal((await access(req({user:null}))).status,401);
  assert.equal((await access(req({method:"POST",path:"/command"}))).status,403);
  assert.equal((await access(req({method:"POST",path:"/command"},{origin:"http://"+host}))).status,403);
  assert.equal((await access(req({method:"POST",path:"/command"},{origin}))).user,user);
  assert.equal((await access(req({method:"POST",path:"/start"},{"x-bls-native":"1"}))).user,user);
  for (const path of ["/recording/start","/recording/heartbeat"]) {
    assert.equal((await access(req({method:"POST",path},{"x-bls-native":"1"}))).user,user);
    assert.equal((await access(req({method:"POST",path}))).status,403);
    assert.equal((await access(req({method:"POST",path},{origin:"https://outside.example","x-bls-native":"1"}))).status,403);
  }
  assert.equal((await access(req({method:"POST",path:"/recording/stop"},{"x-bls-native":"1"}))).status,403);
  assert.equal((await access(req({method:"POST",path:"/recording/stop"},{origin}))).user,user);
  assert.equal(calls,1);
  now+=5000;valid=false;assert.equal((await access(req())).status,401);
  now+=5000;valid=null;assert.equal((await access(req())).status,503);
});
test("Default Android package and login config remain Studio production, no QA route",()=>{
  const cfg=JSON.parse(fs.readFileSync("capacitor.config.json","utf8"));
  assert.equal(cfg.appId,"com.boblost.studio");
  assert.equal(cfg.server.url,origin+"/?bls_native=1");
  assert.equal(cfg.server.cleartext,false);
  assert.equal(cfg.android.allowMixedContent,false);
  assert.doesNotMatch(fs.readFileSync("server.js","utf8"),/\/auth\/qa|STUDIO_HANDOFF_SIGNING_KEY["']?\s*=/);
});
