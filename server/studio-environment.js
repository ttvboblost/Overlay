"use strict";

// A different Edge function slug in the same project is NOT an isolated database.
const PRODUCTION_REF="wxhmdvbsktdtdtzeweru";
const PRODUCTION_SYNC_URL="https://"+PRODUCTION_REF+".supabase.co/functions/v1/studio-sync-v2";
const PRODUCTION_HOST="bob-lost-studio.onrender.com";
const STAGING_HOSTS=new Set(["bob-lost-studio-staging.onrender.com","bob-lost-live-qa.onrender.com"]);
const STAGING_SERVICES=new Set(["bob-lost-studio-staging","bob-lost-live-qa"]);

function fail(message){throw new Error("STUDIO_ENVIRONMENT: "+message);}
function parse(value,message){try{return new URL(value);}catch{fail(message);}}
function cleanHttps(url){return url.protocol==="https:"&&!url.username&&!url.password&&!url.port&&!url.search&&!url.hash;}

function resolveStudioEnvironment(env={}){
 const stage=env.STUDIO_STAGING==="true";
 const renderHost=String(env.RENDER_EXTERNAL_HOSTNAME||"").toLowerCase();
 const renderName=String(env.RENDER_SERVICE_NAME||"").toLowerCase();
 const knownStaging=STAGING_HOSTS.has(renderHost)||STAGING_SERVICES.has(renderName);
 if(knownStaging&&!stage)fail("STUDIO_STAGING=true is required on a known QA service.");
 if(stage&&(renderHost===PRODUCTION_HOST||renderName==="bob-lost-studio"))fail("Production service cannot start in staging mode.");
 if(!stage)return {syncUrl:env.SUPABASE_SYNC_URL_V2||PRODUCTION_SYNC_URL,
   googleRedirectUri:env.GOOGLE_REDIRECT_URI||"https://"+PRODUCTION_HOST+"/auth/google/callback"};

 const ref=String(env.STUDIO_STAGING_SUPABASE_REF||"");
 if(!/^[a-z0-9]{20}$/.test(ref)||ref===PRODUCTION_REF)fail("An explicit separate Supabase project reference is required.");
 const sync=parse(env.SUPABASE_SYNC_URL,"An explicit staging Supabase URL is required.");
 if(!cleanHttps(sync)||sync.hostname!==ref+".supabase.co"||sync.pathname!=="/functions/v1/studio-sync-v2")
  fail("Staging must use studio-sync-v2 on the separate approved project.");
 const redirect=parse(env.GOOGLE_REDIRECT_URI,"An explicit staging Google callback is required.");
 if(!cleanHttps(redirect)||!STAGING_HOSTS.has(redirect.hostname)||redirect.pathname!=="/auth/google/callback"||
   (renderHost&&renderHost!==redirect.hostname))fail("Google callback must return to the same approved staging host.");
 return {syncUrl:sync.href,googleRedirectUri:redirect.href};
}
module.exports={resolveStudioEnvironment};
