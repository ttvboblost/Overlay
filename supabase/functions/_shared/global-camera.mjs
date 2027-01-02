import {packStack} from "./source-video-filters.mjs";
// Shared room setting controls visibility/layout, not permission or capture.
export function projectGlobalCamera(value) {
  if (!value || typeof value !== "object" || Array.isArray(value) || typeof value.enabled !== "boolean") return undefined;
  const bound=(n,min,max,fallback)=>typeof n==="number"&&Number.isFinite(n)?Math.min(max,Math.max(min,n)):fallback;
  const width=bound(value.width,5,100,28),height=bound(value.height,5,100,30);
  return {enabled:value.enabled,x:bound(value.x,width/2,100-width/2,Math.min(100-width/2,68)),
    y:bound(value.y,height/2,100-height/2,Math.min(100-height/2,65)),width,height,mirror:value.mirror!==false,...(typeof value.nativeCaptureEnabled==="boolean"?{nativeCaptureEnabled:value.nativeCaptureEnabled}:{}),...(Array.isArray(value.videoFilters)?{videoFilters:packStack(value.videoFilters)}:{})};
}
