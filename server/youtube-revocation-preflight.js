"use strict";
// Preparation only. Never wire to a public route until a durable, authenticated
// owner-scoped revocation lease and data cleanup workflow exist. Inputs must
// come from trusted server records, never request body or client flags.
const GOOGLE_REVOKE="https://oauth2.googleapis.com/revoke";
const validString=(v,max=512)=>typeof v==="string"&&v.length>0&&v.length<=max&&!/\s/.test(v);
function deny(reason){return {allowed:false,reason};}
function evaluateYoutubeRevocation({env={},verifiedProjects,lease,grant,owner,now=Date.now()}={}){
 if(env.BLS_YOUTUBE_REVOCATION_ENABLED!=="true")return deny("disabled");
 // Staging cannot revoke a real Google grant; only mocked provider tests.
 if(env.STUDIO_STAGING==="true")return deny("staging");
 const google=env.GOOGLE_CLIENT_ID,youtube=env.YOUTUBE_CLIENT_ID;
 if(!validString(google)||!validString(youtube)||google===youtube||!validString(env.YOUTUBE_CLIENT_SECRET,4096))return deny("distinct_client_configuration_required");
 // This attestation is supplied by the trusted operator after actual Cloud
 // Console verification. Client strings/prefixes are NOT project evidence.
 const proof=verifiedProjects;
 const login=proof?.login,yt=proof?.youtube;
 const stamp=Date.parse(proof?.verifiedAt||"");
 const evidenceOk=proof?.source==="google_cloud_console"&&validString(proof?.evidenceReference)
   &&Number.isFinite(stamp)&&stamp<=now&&now-stamp<=90*24*60*60*1000;
 const projectOk=p=>p&&validString(p.projectId,128)&&/^\d{6,30}$/.test(p.projectNumber||"");
 if(!evidenceOk||!projectOk(login)||!projectOk(yt)||login.clientId!==google||yt.clientId!==youtube
   ||login.projectId===yt.projectId||login.projectNumber===yt.projectNumber)return deny("distinct_projects_not_attested");
 // Lease ownership and generation are revalidated transactionally by the
 // future workflow before this helper is called. No HTTP caller may supply them.
 if(!owner||!validString(owner.id)||!lease||lease.state!=="leased"||lease.provider!=="youtube"
   ||lease.ownerId!==owner.id||lease.localAccessBlocked!==true||lease.cleanupScheduled!==true
   ||!validString(lease.connectionId)||!validString(lease.revision)||!validString(lease.accountId)
   ||!validString(lease.generation)||!Number.isFinite(lease.expiresAt)||lease.expiresAt<=now)return deny("authenticated_cleanup_lease_required");
 if(!grant||grant.ownerId!==owner.id||grant.connectionId!==lease.connectionId||grant.revision!==lease.revision
   ||grant.accountId!==lease.accountId||grant.generation!==lease.generation
   ||grant.issuedClientId!==youtube||!validString(grant.refreshToken,16384))return deny("fresh_bound_youtube_grant_required");
 // Restrict this path to a YouTube-only grant. Do not revoke combined Google
 // scopes, even when the operator attests to separate projects.
 const scopes=Array.isArray(grant.scopes)?grant.scopes:[];
 if(!scopes.length||scopes.some(s=>typeof s!=="string"||!/^https:\/\/www\.googleapis\.com\/auth\/youtube(?:\.[A-Za-z0-9_-]+)?$/.test(s)))return deny("youtube_only_grant_required");
 return {allowed:true};
}
async function revokeYoutubeGrant(context,{fetchImpl}={}){
 const gate=evaluateYoutubeRevocation(context);
 if(!gate.allowed)return {confirmed:false,status:"not_attempted",reason:gate.reason};
 // The worker injects its transport; no implicit live request in staging or tests.
 if(typeof fetchImpl!=="function")return {confirmed:false,status:"not_attempted",reason:"worker_transport_required"};
 try{
  const response=await fetchImpl(GOOGLE_REVOKE,{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},
   body:new URLSearchParams({token:context.grant.refreshToken}),redirect:"error",signal:AbortSignal.timeout(10000)});
  // Never propagate provider body, token, account IDs, or thrown error text.
  if(response?.status===200)return {confirmed:true,status:"confirmed"};
 }catch{}
 return {confirmed:false,status:"retry_required"};
}
module.exports={evaluateYoutubeRevocation,revokeYoutubeGrant};
