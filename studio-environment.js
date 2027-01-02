"use strict";

// Startup-only validation. No network calls; errors contain variable names, never values.
const production = "wxhmdvbsktdtdtzeweru";
const legacyClips = "cnknqqsyqbegckdxvafy";
const chatbot = "jdwcjxwejpopqdfxifuu";
const productionGoogleProject = "882640420064";
const productionOrigin = "https://bob-lost-studio.onrender.com";
const stagingOrigin = "https://bob-lost-studio-staging.onrender.com";
const functions = ref => "https://" + ref + ".supabase.co/functions/v1/";
const callbacks = {
  GOOGLE_REDIRECT_URI: "/auth/google/callback",
  TWITCH_REDIRECT_URI: "/auth/platform/twitch/callback",
  YOUTUBE_REDIRECT_URI: "/auth/platform/youtube/callback"
};
const stageCredentialNames = ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET",
  "TWITCH_CLIENT_ID", "TWITCH_CLIENT_SECRET", "YOUTUBE_CLIENT_ID",
  "YOUTUBE_CLIENT_SECRET", "SESSION_SECRET"];
const productionAliases = [...stageCredentialNames, ...Object.keys(callbacks),
  "TWITCH_OAUTH_CLIENT_ID", "TWITCH_OAUTH_CLIENT_SECRET", "TWITCH_APP_ID",
  "TWITCH_APP_SECRET", "STUDIO_HANDOFF_SIGNING_KEY", "BOB_LOST_CLIPS_API_KEY"];
const namedStaging = env => env.RENDER_SERVICE_NAME === "bob-lost-studio-staging" ||
  env.RENDER_SERVICE_ID === "srv-dc94nrojo6nc73bgfnvg" ||
  env.RENDER_EXTERNAL_HOSTNAME === new URL(stagingOrigin).hostname ||
  env.RENDER_EXTERNAL_URL === stagingOrigin;
const googleProject = value => /^([0-9]{6,20})-[a-z0-9-]+\.apps\.googleusercontent\.com$/i.exec(value)?.[1];

function resolveStudioEnvironment(env) {
  if (env.STUDIO_STAGING !== undefined && !["true", "false"].includes(env.STUDIO_STAGING))
    throw new Error("Invalid STUDIO_STAGING flag");
  if (env.STUDIO_STAGING !== "true") {
    if (namedStaging(env) || Object.keys(env).some(key=>key.startsWith("STUDIO_STAGING_")&&env[key]))
      throw new Error("Staging requires STUDIO_STAGING=true");
    return {
      staging:false, origin:productionOrigin,
      sync:env.SUPABASE_SYNC_URL_V2 || functions(production)+"studio-sync-v2",
      handoff:functions(production)+"studio-native-handoff", aliases:{}
    };
  }
  const ref=env.STUDIO_STAGING_PROJECT_REF;
  if (!/^[a-z0-9]{20}$/.test(ref || "") || [production,legacyClips,chatbot].includes(ref))
    throw new Error("Configure a separate STUDIO_STAGING_PROJECT_REF");
  if (env.RENDER_EXTERNAL_URL!==stagingOrigin ||
      (env.RENDER_SERVICE_NAME && env.RENDER_SERVICE_NAME!=="bob-lost-studio-staging") ||
      (env.RENDER_SERVICE_ID && env.RENDER_SERVICE_ID!=="srv-dc94nrojo6nc73bgfnvg") ||
      (env.RENDER_EXTERNAL_HOSTNAME && env.RENDER_EXTERNAL_HOSTNAME!==new URL(stagingOrigin).host))
    throw new Error("Staging requires its exact reviewed Render origin");
  const sync=functions(ref)+"studio-sync-v2", handoff=functions(ref)+"studio-native-handoff";
  if (env.SUPABASE_SYNC_URL!==sync || env.SUPABASE_SYNC_URL_V2 || env.STUDIO_STAGING_SUPABASE_REF)
    throw new Error("Staging requires explicit isolated SUPABASE_SYNC_URL without production override");
  if (env.STUDIO_STAGING_NATIVE_HANDOFF_URL!==handoff)
    throw new Error("Staging native handoff URL must belong to the same isolated project");
  if (productionAliases.some(key=>env[key]))
    throw new Error("Staging must not inherit production credential aliases");
  if (env.BLS_ANDROID_GOOGLE_NATIVE==="1" || env.STUDIO_KICK_DECK==="1" ||
      env.BLS_STUDIO_NATIVE_LIVE_ROLLOUT==="1" || env.BLS_QA_AUTH_MODE)
    throw new Error("Native, live pilot, QA auth bypass and Kick are not enabled in this staging boundary");
  const subjects=(env.STUDIO_STAGING_GOOGLE_SUBJECTS||"").split(",").map(x=>x.trim());
  if(subjects.length>10 || !subjects.every(x=>/^\d{15,32}$/.test(x)) || new Set(subjects).size!==subjects.length)
    throw new Error("Configure explicit synthetic Google subjects for staging");
  const aliases={};
  for (const name of stageCredentialNames) {
    const value=env["STUDIO_STAGING_"+name];
    if (typeof value!=="string" || !value || value.trim()!==value)
      throw new Error("Missing dedicated STUDIO_STAGING_"+name);
    aliases[name]=value;
  }
  if (aliases.SESSION_SECRET.length<32)
    throw new Error("Staging session secret must have at least 32 characters");
  const google=googleProject(aliases.GOOGLE_CLIENT_ID), youtube=googleProject(aliases.YOUTUBE_CLIENT_ID);
  if (!google || !youtube || google===youtube || [google,youtube].includes(productionGoogleProject))
    throw new Error("Use separate non-production Google Cloud projects for Studio login and YouTube");
  for (const [name,path] of Object.entries(callbacks)) {
    const exact=stagingOrigin+path;
    if (env["STUDIO_STAGING_"+name]!==exact)
      throw new Error("Invalid dedicated STUDIO_STAGING_"+name);
    aliases[name]=exact;
  }
  return {staging:true,origin:stagingOrigin,sync,handoff,aliases,permitsSubject:subject=>subjects.includes(String(subject||""))};
}

// Stage is web-only for now. The production APK still owns its custom scheme,
// so starting native flows here could return the browser to the wrong app.
function blockedStagePath(path) {
  try{path=decodeURIComponent(path);}catch{return true;}
  return /^\/(?:auth\/(?:native|android-google|clips)(?:\/|$)|api\/(?:clips?|android-update)(?:\/|$)|api\/connections\/[^/]+\/reveal(?:\/|$)|auth\/platform\/kick(?:\/|$)|api\/(?:kick|webhooks\/kick)(?:\/|$))/i.test(path);
}
module.exports={resolveStudioEnvironment,blockedStagePath};
