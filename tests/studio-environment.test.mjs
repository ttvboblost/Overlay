import test from "node:test";
import assert from "node:assert/strict";
import resolve from "../studio-environment.js";

const ref = "abcdefghijklmnopqrst";
const staging = {STUDIO_STAGING:"true", STUDIO_STAGING_PROJECT_REF:ref};
test("production keeps the versioned endpoint and override", () => {
  assert.match(resolve({}).sync, /\/studio-sync-v2$/);
  assert.equal(resolve({SUPABASE_SYNC_URL_V2:"custom"}).sync, "custom");
});
test("known Render staging cannot fall back to production", () => {
  for (const config of [{RENDER_SERVICE_NAME:"bob-lost-studio-staging"},
    {RENDER_SERVICE_ID:"srv-dc94nrojo6nc73bgfnvg"}, {RENDER_EXTERNAL_HOSTNAME:"bob-lost-studio-staging.onrender.com"},
    {STUDIO_STAGING:"TRUE"}]) assert.throws(() => resolve(config));
});
test("staging refuses missing, malformed and shared projects", () => {
  for (const value of [undefined, "", "invalid", new URL(resolve({}).sync).hostname.split(".")[0]]) {
    assert.throws(() => resolve({...staging, STUDIO_STAGING_PROJECT_REF:value}));
  }
  assert.throws(() => resolve({...staging, SUPABASE_SYNC_URL:resolve({}).sync}));
});
test("sync and Android handoff use the same isolated host", () => {
  const base = "https://" + ref + ".supabase.co/functions/v1/";
  const config = resolve({...staging, SUPABASE_SYNC_URL_V2:resolve({}).sync});
  assert.deepEqual(config, {sync:base+"studio-sync-staging",handoff:base+"studio-native-handoff"});
  assert.deepEqual(resolve({...staging,SUPABASE_SYNC_URL:config.sync}),config);
});
test("staging Google and native login must return to staging",()=>{
 const isolated="https://bob-lost-studio-staging.onrender.com";
 assert.equal(resolve.nativeOrigin(staging),isolated);
 assert.equal(resolve.googleCallback(staging),isolated+"/auth/google/callback");
 assert.throws(()=>resolve.googleCallback({...staging,GOOGLE_REDIRECT_URI:resolve.googleCallback({})}));
 assert.equal(resolve.googleCallback({GOOGLE_REDIRECT_URI:"https://approved.test/auth/google/callback"}),"https://approved.test/auth/google/callback");
});
