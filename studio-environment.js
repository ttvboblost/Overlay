"use strict";

const production = "wxhmdvbsktdtdtzeweru";
const functions = ref => "https://" + ref + ".supabase.co/functions/v1/";

function studioEnvironment(env) {
  const staging = env.STUDIO_STAGING === "true";
  if (env.STUDIO_STAGING !== undefined && !["true", "false"].includes(env.STUDIO_STAGING)) {
    throw new Error("Invalid STUDIO_STAGING flag");
  }
  if (!staging) {
    if (env.RENDER_SERVICE_NAME === "bob-lost-studio-staging" ||
        env.RENDER_SERVICE_ID === "srv-dc94nrojo6nc73bgfnvg" ||
        env.RENDER_EXTERNAL_HOSTNAME === "bob-lost-studio-staging.onrender.com") {
      throw new Error("Staging requires STUDIO_STAGING=true");
    }
    return {
      sync: env.SUPABASE_SYNC_URL_V2 || functions(production) + "studio-sync-v2",
      handoff: functions(production) + "studio-native-handoff"
    };
  }
  const ref = env.STUDIO_STAGING_PROJECT_REF;
  if (!ref || !/^[a-z0-9]{20}$/.test(ref) || ref === production) {
    throw new Error("Configure a separate STUDIO_STAGING_PROJECT_REF");
  }
  const sync = functions(ref) + "studio-sync-staging";
  if (env.SUPABASE_SYNC_URL && env.SUPABASE_SYNC_URL !== sync) {
    throw new Error("Staging sync URL does not match the isolated project");
  }
  return {sync, handoff: functions(ref) + "studio-native-handoff"};
}

module.exports = studioEnvironment;

// OAuth callback hosts are independent of incoming Host or forwarded headers in staging.
const stagingOrigin="https://bob-lost-studio-staging.onrender.com";
studioEnvironment.nativeOrigin = env => env.STUDIO_STAGING==="true"
  ? stagingOrigin : "https://bob-lost-studio.onrender.com";
studioEnvironment.googleCallback = env => {
  const expected=studioEnvironment.nativeOrigin(env)+"/auth/google/callback";
  if(env.STUDIO_STAGING==="true" && env.GOOGLE_REDIRECT_URI && env.GOOGLE_REDIRECT_URI!==expected){
    throw new Error("Google callback must use the isolated staging host");
  }
  return env.GOOGLE_REDIRECT_URI||expected;
};
