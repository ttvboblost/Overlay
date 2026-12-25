"use strict";
const {createHash}=require("node:crypto");

const STUDIO_ORIGIN="https://bob-lost-studio.onrender.com";
const STUDIO_SYNC="https://wxhmdvbsktdtdtzeweru.supabase.co/functions/v1/studio-sync-v2";
const WINDOW_MS=5000, MAX_CHECKS=256;
function productionRollout(env, syncUrl) {
  if (env.BLS_STUDIO_NATIVE_LIVE_ROLLOUT!=="1" || env.STUDIO_STAGING==="true" ||
      env.BLS_QA_AUTH_MODE || env.STUDIO_STAGING_PROJECT_REF ||
      env.RENDER_EXTERNAL_URL!==STUDIO_ORIGIN || syncUrl!==STUDIO_SYNC) return null;
  const subjects=(env.BLS_STUDIO_NATIVE_LIVE_SUBJECTS||"").split(",").map(x=>x.trim());
  if(subjects.length>50||!subjects.every(x=>/^\d{15,32}$/.test(x)))return null;
  const allowed=new Set(subjects);
  return { permits: user=>allowed.has(String(user?.sub||"")),
    accepts: req=>req.secure && req.get("host")==="bob-lost-studio.onrender.com",
    origin:STUDIO_ORIGIN };
}
function createLiveAccess(rollout, readSession, checkSession, now=Date.now) {
  const checks=new Map();
  return async req=>{
    if(!rollout.accepts(req))return {status:404};
    const user=readSession(req);
    if(!user?.sid)return {status:401};
    if(!rollout.permits(user))return {status:404};
    const providedOrigin=req.get("origin");
    const android=["/start","/heartbeat","/stop","/recording/start","/recording/heartbeat","/recording/facecam/receiver"].includes(req.path)&&req.get("x-bls-native")==="1";
    if((providedOrigin&&providedOrigin!==rollout.origin)||
       (req.method!=="GET" && req.method!=="HEAD" && !providedOrigin && !android))return {status:403};
    // At most one Edge session validation every five seconds for each signed
    // session. No keys or stream data cached; errors/revocation fail closed.
    const hash=createHash("sha256").update(user.sid).digest("hex");
    let shared=checks.get(hash);
    if(!shared||shared.until<=now()){
      if(checks.size>=MAX_CHECKS)for(const [k,entry] of checks){if(entry.until<=now())checks.delete(k);}
      if(checks.size>=MAX_CHECKS&&!checks.has(hash))return {status:503};
      shared={until:now()+WINDOW_MS,result:Promise.resolve().then(()=>checkSession(user.sid)).then(x=>x?.valid===true,()=>null)};
      checks.set(hash,shared);
    }
    const ok=await shared.result;
    if(ok===null){if(checks.get(hash)===shared)checks.delete(hash);return {status:503};}
    if(!ok)return {status:401};
    return {user};
  };
}
module.exports={productionRollout,createLiveAccess};
