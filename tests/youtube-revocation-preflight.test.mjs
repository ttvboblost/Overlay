import test from 'node:test';
import assert from 'node:assert/strict';
import mod from '../server/youtube-revocation-preflight.js';
const {evaluateYoutubeRevocation,revokeYoutubeGrant}=mod;
const now=Date.parse('2026-12-30T00:00:00Z');
const valid=()=>({now,env:{BLS_YOUTUBE_REVOCATION_ENABLED:"true",GOOGLE_CLIENT_ID:"login-client",YOUTUBE_CLIENT_ID:"youtube-client",YOUTUBE_CLIENT_SECRET:"fixture-secret"},
 verifiedProjects:{source:"google_cloud_console",verifiedAt:new Date(now-86400000).toISOString(),evidenceReference:"private-review-ref",
  login:{clientId:"login-client",projectId:"login-fixture",projectNumber:"123456"},youtube:{clientId:"youtube-client",projectId:"youtube-fixture",projectNumber:"654321"}},
 owner:{id:"owner-fixture"},lease:{state:"leased",provider:"youtube",ownerId:"owner-fixture",connectionId:"connection-fixture",revision:"rev-fixture",accountId:"channel-fixture",generation:"gen-fixture",expiresAt:now+30000,localAccessBlocked:true,cleanupScheduled:true},
 grant:{ownerId:"owner-fixture",connectionId:"connection-fixture",revision:"rev-fixture",accountId:"channel-fixture",generation:"gen-fixture",issuedClientId:"youtube-client",refreshToken:"PRIVATE_FIXTURE_TOKEN",scopes:["https://www.googleapis.com/auth/youtube.force-ssl"]}});
test("off-by-default, no attestation inference, exact configured projects and user-scoped cleanup lease",async()=>{
 const cases=[
  [x=>delete x.env.BLS_YOUTUBE_REVOCATION_ENABLED,"disabled"],
  [x=>x.env.STUDIO_STAGING="true","staging"],
  [x=>delete x.env.YOUTUBE_CLIENT_ID,"distinct_client_configuration_required"],
  [x=>x.env.YOUTUBE_CLIENT_ID=x.env.GOOGLE_CLIENT_ID,"distinct_client_configuration_required"],
  [x=>delete x.verifiedProjects,"distinct_projects_not_attested"],
  [x=>x.verifiedProjects.youtube.projectNumber=x.verifiedProjects.login.projectNumber,"distinct_projects_not_attested"],
  [x=>x.verifiedProjects.youtube.projectId=x.verifiedProjects.login.projectId,"distinct_projects_not_attested"],
  [x=>x.verifiedProjects.youtube.clientId="other","distinct_projects_not_attested"],
  [x=>x.verifiedProjects.verifiedAt="2020-01-01T00:00:00Z","distinct_projects_not_attested"],
  [x=>x.lease.ownerId="different-owner","authenticated_cleanup_lease_required"],
  [x=>x.lease.cleanupScheduled=false,"authenticated_cleanup_lease_required"],
  [x=>x.lease.localAccessBlocked=false,"authenticated_cleanup_lease_required"],
  [x=>x.lease.expiresAt=now,"authenticated_cleanup_lease_required"],
  [x=>x.grant.generation="old-grant","fresh_bound_youtube_grant_required"],
  [x=>x.grant.revision="old-revision","fresh_bound_youtube_grant_required"],
  [x=>delete x.grant.issuedClientId,"fresh_bound_youtube_grant_required"],
  [x=>x.grant.issuedClientId="login-client","fresh_bound_youtube_grant_required"],
  [x=>x.grant.ownerId="other-owner","fresh_bound_youtube_grant_required"],
  [x=>x.grant.scopes.push("openid"),"youtube_only_grant_required"]
 ];
 for(const [mutate,reason] of cases){
  const x=valid();mutate(x);let calls=0;
  assert.deepEqual(evaluateYoutubeRevocation(x),{allowed:false,reason});
  assert.deepEqual(await revokeYoutubeGrant(x,{fetchImpl:()=>{calls++;throw Error("unexpected");}}),{confirmed:false,status:"not_attempted",reason});
  assert.equal(calls,0);
 }
});
test("verified mock grant only sends refresh token to fixed official endpoint, no credentials in receipt",async()=>{
 let calls=0;const x=valid();
 assert.deepEqual(evaluateYoutubeRevocation(x),{allowed:true});
 const result=await revokeYoutubeGrant(x,{fetchImpl:async(url,opts)=>{
  calls++;assert.equal(url,"https://oauth2.googleapis.com/revoke");assert.equal(opts.method,"POST");
  assert.equal(opts.redirect,"error");assert.deepEqual([...opts.body.entries()],[["token",x.grant.refreshToken]]);
  return {status:200,get body(){throw Error("must not read provider body");}};
 }});
 assert.deepEqual(result,{confirmed:true,status:"confirmed"});assert.equal(calls,1);
 assert.ok(!JSON.stringify(result).includes(x.grant.refreshToken));
});
test("ambiguous response, timeout and missing transport fail closed; retry preserves opaque status",async()=>{
 const x=valid();
 for(const fetchImpl of [async()=>({status:400}),async()=>({status:503}),async()=>({status:302}),async()=>{throw Error(x.grant.refreshToken);}])
  assert.deepEqual(await revokeYoutubeGrant(x,{fetchImpl}),{confirmed:false,status:"retry_required"});
 assert.deepEqual(await revokeYoutubeGrant(x),{confirmed:false,status:"not_attempted",reason:"worker_transport_required"});
});
