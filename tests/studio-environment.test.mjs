import test from "node:test";
import assert from "node:assert/strict";
import guard from "../server/studio-environment.js";
const {resolveStudioEnvironment}=guard;
const prod="wxhmdvbsktdtdtzeweru", separate="abcdefghijklmnopqrst";
const valid={STUDIO_STAGING:"true",RENDER_SERVICE_NAME:"bob-lost-studio-staging",RENDER_EXTERNAL_HOSTNAME:"bob-lost-studio-staging.onrender.com",STUDIO_STAGING_SUPABASE_REF:separate,SUPABASE_SYNC_URL:"https://"+separate+".supabase.co/functions/v1/studio-sync-v2",GOOGLE_REDIRECT_URI:"https://bob-lost-studio-staging.onrender.com/auth/google/callback"};
test("production default and configured URLs stay unchanged",()=>{
 assert.equal(resolveStudioEnvironment({}).syncUrl,"https://"+prod+".supabase.co/functions/v1/studio-sync-v2");
 assert.equal(resolveStudioEnvironment({SUPABASE_SYNC_URL_V2:"http://127.0.0.1:54321/functions/v1/studio-sync-v2"}).syncUrl,"http://127.0.0.1:54321/functions/v1/studio-sync-v2");
});
test("separate project and same staging callback resolve",()=>{assert.deepEqual(resolveStudioEnvironment(valid),{syncUrl:valid.SUPABASE_SYNC_URL,googleRedirectUri:valid.GOOGLE_REDIRECT_URI});});
test("refuses shared database, including another function name on production",()=>{
 for(const patch of [{STUDIO_STAGING_SUPABASE_REF:prod},{SUPABASE_SYNC_URL:"https://"+prod+".supabase.co/functions/v1/studio-sync-staging"},{SUPABASE_SYNC_URL:"https://"+prod+".supabase.co/functions/v1/studio-sync-v2"},{SUPABASE_SYNC_URL:valid.SUPABASE_SYNC_URL.replace("studio-sync-v2","studio-sync-staging")}])assert.throws(()=>resolveStudioEnvironment({...valid,...patch}),/STUDIO_ENVIRONMENT/);
});
test("refuses missing, mismatched or injected database URLs",()=>{
 for(const patch of [{STUDIO_STAGING_SUPABASE_REF:""},{SUPABASE_SYNC_URL:""},{SUPABASE_SYNC_URL:"https://"+separate+".supabase.co.evil.invalid/functions/v1/studio-sync-v2"},{SUPABASE_SYNC_URL:valid.SUPABASE_SYNC_URL+"?token=x"},{SUPABASE_SYNC_URL:valid.SUPABASE_SYNC_URL.replace("https:","http:")},{SUPABASE_SYNC_URL:"https://a:b@"+separate+".supabase.co/functions/v1/studio-sync-v2"}])assert.throws(()=>resolveStudioEnvironment({...valid,...patch}),/STUDIO_ENVIRONMENT/);
});
test("known QA services cannot fall back to production when staging flag is absent",()=>{
 for(const env of [{RENDER_SERVICE_NAME:"bob-lost-studio-staging"},{RENDER_EXTERNAL_HOSTNAME:"bob-lost-live-qa.onrender.com",STUDIO_STAGING:"false"}])assert.throws(()=>resolveStudioEnvironment(env),/required/);
});
test("refuses production service in staging mode",()=>assert.throws(()=>resolveStudioEnvironment({...valid,RENDER_EXTERNAL_HOSTNAME:"bob-lost-studio.onrender.com"}),/Production service/));
test("refuses production, missing and cross-staging callbacks",()=>{
 for(const url of ["","https://bob-lost-studio.onrender.com/auth/google/callback","https://bob-lost-live-qa.onrender.com/auth/google/callback",valid.GOOGLE_REDIRECT_URI+"?next=x","https://bob-lost-studio-staging.onrender.com/"])assert.throws(()=>resolveStudioEnvironment({...valid,GOOGLE_REDIRECT_URI:url}),/STUDIO_ENVIRONMENT/);
});
