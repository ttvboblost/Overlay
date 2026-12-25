"use strict";

// Private signaling for one explicitly armed recording and one locally opted-in publisher.
// No media goes through this module. SDP and short-lived leases stay in the room's memory.
const { randomUUID } = require("node:crypto");
const PUBLISHER_LEASE_MS = 12_000;
const SDP_MAX = 12_000;
const ID = /^[A-Za-z0-9_-]{8,64}$/;

function parseDescription(payload, role) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload) ||
      Object.keys(payload).length !== 2 || payload.type !== role ||
      typeof payload.sdp !== "string" || payload.sdp.length > SDP_MAX ||
      /[^\x09\x0a\x0d\x20-\x7e]/.test(payload.sdp)) return null;
  const lines=payload.sdp.split(/\r?\n/);
  const media=lines.filter(line=>line.startsWith("m="));
  if (lines[0]!=="v=0" || media.length!==1 || !/^m=video \d+ UDP\/TLS\/RTP\/SAVPF(?: |$)/.test(media[0])) return null;
  if(!lines.includes(role==="offer"?"a=sendonly":"a=recvonly")) return null;
  return { type:role, sdp:payload.sdp };
}
function createFacecam() {
  return { epoch:randomUUID(), publisher:null };
}
function clearPublisher(facecam) {
  facecam.epoch=randomUUID();
  facecam.publisher=null;
}
function livePublisher(facecam, now) {
  if(facecam.publisher && now>=facecam.publisher.expiresAt) clearPublisher(facecam);
  return facecam.publisher;
}
function publisherStatus(rec, sid, publisherId, now) {
  const facecam=rec.facecam;
  const publisher=livePublisher(facecam,now);
  const owned=publisher?.sid===sid&&publisher?.id===publisherId;
  if(owned)publisher.expiresAt=now+PUBLISHER_LEASE_MS;
  return {ok:true,enabled:true,id:rec.id,epoch:facecam.epoch,
    ...(owned&&publisher.answer?{answer:publisher.answer}:{})};
}
function publish(rec, sid, body, now) {
  const facecam=rec.facecam;
  const current=livePublisher(facecam,now);
  if (!body || typeof body!=="object" || Array.isArray(body) ||
      Object.keys(body).some(key=>!["id","epoch","publisherId","kind","payload"].includes(key)) ||
      body.id!==rec.id || !ID.test(typeof body.publisherId==="string"?body.publisherId:"") ||
      !["offer","stop"].includes(body.kind)) return { status:400, error:"invalid_facecam_request" };
  if(body.epoch!==facecam.epoch) return {status:409,error:"facecam_session_changed"};
  const owned=current?.sid===sid&&current?.id===body.publisherId;
  if(current&&!owned)return {status:409,error:"facecam_already_in_use"};
  if(body.kind==="stop"){
    if(body.payload!==undefined)return {status:400,error:"invalid_facecam_request"};
    if(owned)clearPublisher(facecam);
    return {status:200};
  }
  const offer=parseDescription(body.payload,"offer");
  if(!offer)return {status:400,error:"invalid_facecam_sdp"};
  if(owned && current.offer.sdp!==offer.sdp) return {status:409,error:"facecam_session_changed"};
  if(owned){current.expiresAt=now+PUBLISHER_LEASE_MS;return {status:200};}
  facecam.publisher={id:body.publisherId,sid,offer,answer:null,expiresAt:now+PUBLISHER_LEASE_MS};
  return {status:200};
}
function receiverStatus(rec, now) {
  const p=livePublisher(rec.facecam,now);
  return {epoch:rec.facecam.epoch,...(p?{publisherId:p.id,offer:p.offer}:{})};
}
function acceptAnswer(rec, body, now) {
  const p=livePublisher(rec.facecam,now);
  if(!p || body.epoch!==rec.facecam.epoch || body.publisherId!==p.id)return {status:409,error:"facecam_session_changed"};
  const answer=parseDescription(body.answer,"answer");
  if(!answer)return {status:400,error:"invalid_facecam_sdp"};
  if(p.answer&&p.answer.sdp!==answer.sdp)return {status:409,error:"facecam_session_changed"};
  p.answer=answer;
  return {status:200};
}
module.exports={createFacecam,publisherStatus,publish,receiverStatus,acceptAnswer};
