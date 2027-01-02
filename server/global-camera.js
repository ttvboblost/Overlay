"use strict";
const {packStack}=require("../public/source-video-filters.js");

// Shared room setting controls visibility/layout, not permission or capture.
function projectGlobalCamera(value) {
  if (!value || typeof value !== "object" || Array.isArray(value) || typeof value.enabled !== "boolean") return undefined;
  const bound=(n,min,max,fallback)=>typeof n==="number"&&Number.isFinite(n)?Math.min(max,Math.max(min,n)):fallback;
  const width=bound(value.width,5,100,28),height=bound(value.height,5,100,30);
  return {enabled:value.enabled,x:bound(value.x,width/2,100-width/2,Math.min(100-width/2,68)),
    y:bound(value.y,height/2,100-height/2,Math.min(100-height/2,65)),width,height,mirror:value.mirror!==false,...(typeof value.nativeCaptureEnabled==="boolean"?{nativeCaptureEnabled:value.nativeCaptureEnabled}:{}),...(Array.isArray(value.videoFilters)?{videoFilters:packStack(value.videoFilters)}:{})};
}

function updateGlobalCamera(state,enabled,nativeCaptureEnabled) {
  if (!state||typeof enabled!=="boolean") return null;
  const current=state.settings?.globalCamera;
  const legacy=state.layers?.find(l=>l.type==="camera"&&l.sceneId===state.currentScene&&l.visible!==false);
  const camera=projectGlobalCamera({...legacy,...current,enabled,...(typeof nativeCaptureEnabled==="boolean"?{nativeCaptureEnabled}:{})});
  return {...state,settings:{...state.settings,globalCamera:camera},updatedAt:Date.now()};
}
// Whole-state writes from a stale scene editor or remote controller may
// never overwrite the independently commanded room-wide camera setting.
function preserveGlobalCamera(next,current) {
  const globalCamera=projectGlobalCamera(current?.settings?.globalCamera);
  if(globalCamera)next.settings.globalCamera=globalCamera;
  else delete next.settings.globalCamera;
  return next;
}
function updateGlobalCameraFilters(state,filters) {
  if(!state||!Array.isArray(filters))return null;
  const current=state.settings?.globalCamera;
  if(typeof current?.enabled!=="boolean")return null;
  const camera=projectGlobalCamera({...current,videoFilters:packStack(filters)});
  return {...state,settings:{...state.settings,globalCamera:camera},updatedAt:Date.now()};
}
module.exports={projectGlobalCamera,updateGlobalCamera,preserveGlobalCamera,updateGlobalCameraFilters};
