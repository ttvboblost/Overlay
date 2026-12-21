"use strict";
const STUDIO_ORIGIN="https://bob-lost-studio.onrender.com";
const PACKAGE_ID="com.boblost.studio";

function getVerifiedAndroidUpdate(env) {
  if (env.BLS_STUDIO_ANDROID_RELEASE_VERIFIED!=="1" || env.RENDER_EXTERNAL_URL!==STUDIO_ORIGIN ||
      env.STUDIO_STAGING==="true" || env.BLS_QA_AUTH_MODE) return null;
  const build=Number(env.BLS_STUDIO_ANDROID_RELEASE_BUILD);
  if (!/^\d{1,10}$/.test(env.BLS_STUDIO_ANDROID_RELEASE_BUILD||"") || !Number.isSafeInteger(build) || build<1 || build>2100000000 ||
      !/^[a-fA-F0-9]{64}$/.test(env.BLS_STUDIO_ANDROID_RELEASE_SIGNER_SHA256||"")) return null;
  const version=env.BLS_STUDIO_ANDROID_RELEASE_VERSION||"";
  if (!/^\d+\.\d+\.\d+$/.test(version) || version.length>24) return null;
  const play="https://play.google.com/store/apps/details?id="+PACKAGE_ID;
  const git="https://github.com/ttvboblost/Overlay/releases/download/studio-v"+version+"/BOB-LOST-STUDIO.apk";
  const url=env.BLS_STUDIO_ANDROID_RELEASE_URL;
  if(url!==play && url!==git)return null;
  return { applicationId:PACKAGE_ID, build, version, url };
}

module.exports={getVerifiedAndroidUpdate};
