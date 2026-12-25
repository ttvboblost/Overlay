"use strict";

// This boundary is intentionally not configurable in staging. A Clips sandbox
// will need a separate, reviewed service and storage boundary before enablement.
const DISABLED_CODE="clips_disabled_in_staging";
const DISABLED_MESSAGE="Bob Lost Clips desabilitado nesta homologação isolada.";

function clipsDisabledResponse(res){
 return res.set("Cache-Control","no-store").set("X-Content-Type-Options","nosniff").status(503).json({
  ok:false,configured:false,online:false,error:DISABLED_CODE,message:DISABLED_MESSAGE
 });
}
function isClipsConnection(kind){
 return typeof kind==="string"&&kind.toLowerCase()==="clips";
}
function clipsRoute(path){
 // Match Express's default case-insensitive and optional trailing slash routes.
 return /^\/(?:auth\/clips|api\/clips?)(?:\/|$)/i.test(path)||
   /^\/api\/connections\/[^/]+\/reveal\/?$/i.test(path);
}
function stagingClipsGuard(req,res,next){
 if(clipsRoute(req.path))return clipsDisabledResponse(res);
 return next();
}
function assertClipsAvailable(isStaging){
 if(isStaging)throw new Error(DISABLED_CODE);
}
module.exports={clipsDisabledResponse,isClipsConnection,stagingClipsGuard,assertClipsAvailable};
