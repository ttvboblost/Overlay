import { temporaryQaBinding } from "./temporary-qa-binding.mjs";
export const TEMPORARY_PROJECT_REF = "diejuktnumtvibcqgwsj";
export const QA_IDENTITY = Object.freeze({email:"bob-live-qa@example.invalid",sub:"bob-live-qa"});
export function temporaryQaProfile(url, binding=temporaryQaBinding) {
  const expected = "https://" + TEMPORARY_PROJECT_REF + ".supabase.co";
  if (binding === null && url !== expected) return null;
  if (url !== expected || binding?.projectRef !== TEMPORARY_PROJECT_REF ||
      !/^[A-Za-z0-9+/]{59}=$/.test(binding?.publicKey || ""))
    throw new Error("Invalid temporary QA deployment");
  return {profile:"bob-live-temporary-v1",projectRef:binding.projectRef,verifier:binding.publicKey};
}
export async function validatedQaSession(profile, body, now=Date.now()) {
  const {signed,signature}=body;
  if(typeof signed!=="string" || signed.length>400 || !/^[A-Za-z0-9+/]{86}==$/.test(signature || ""))return null;
  const bytes = raw => Uint8Array.from(atob(raw),c=>c.charCodeAt(0));
  try {
    const verifier = await crypto.subtle.importKey("spki",bytes(profile.verifier),"Ed25519",false,["verify"]);
    if(!await crypto.subtle.verify("Ed25519",verifier,bytes(signature),new TextEncoder().encode(signed)))return null;
    const claims=JSON.parse(signed);
    if(claims.profile!==profile.profile || claims.projectRef!==profile.projectRef ||
        !Number.isSafeInteger(claims.at) || Math.abs(now-claims.at)>30000 ||
        !Number.isSafeInteger(claims.expires) || claims.expires<=now || claims.expires>claims.at+4*60*60*1000 ||
        !/^[a-f0-9]{64}$/.test(claims.tokenHash || ""))return null;
    return {token_hash:claims.tokenHash,email:QA_IDENTITY.email,expires_at:new Date(claims.expires).toISOString()};
  } catch { return null; }
}
