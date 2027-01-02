// Separate privacy intake; no association with an account on public submit.
// Deploy only after SQL review in a disposable project. Verify_jwt=false is
// required for the dedicated server bridge; shared key is mandatory and checked first.
import { createClient } from "npm:@supabase/supabase-js@2.49.4";
const encoder=new TextEncoder();
const json=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{"Content-Type":"application/json","Cache-Control":"no-store"}});
const equal=async(a:string,b:string)=>{
 const [x,y]=await Promise.all([crypto.subtle.digest("SHA-256",encoder.encode(a)),crypto.subtle.digest("SHA-256",encoder.encode(b))]);
 let diff=0;const u=new Uint8Array(x),v=new Uint8Array(y);
 for(let i=0;i<u.length;i++)diff|=u[i]^v[i];
 return diff===0;
};
async function readBounded(req:Request){
 const reader=req.body?.getReader();if(!reader)throw Error("bad body");
 const chunks:Uint8Array[]=[];let length=0;
 while(true){const {value,done}=await reader.read();if(done)break;
  length+=value.byteLength;if(length>16384){await reader.cancel();throw Error("body limit")}
  chunks.push(value);
 }
 const result=new Uint8Array(length);let cursor=0;
 for(const c of chunks){result.set(c,cursor);cursor+=c.byteLength}
 return JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(result));
}
const categories=new Set(["confirmacao","acesso","correcao","exclusao","consentimento","portabilidade","compartilhamento","oposicao","revisao","outro"]);
const filters=new Set(["all","open","due","retention"]);
const operations=new Set(["hold","release_hold","redact"]);
const outcomes=new Set(["fulfilled","partial_justified","identity_not_verified","not_controller","legal_limitation","duplicate","withdrawn"]);
const channels=new Set(["verified_email","private_support","general_notice"]);
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const hash=/^[a-f0-9]{64}$/;
function keys(body:Record<string,unknown>,names:string[]){return Object.keys(body).length===names.length&&names.every(k=>Object.hasOwn(body,k));}
Deno.serve(async req=>{
 const key=Deno.env.get("BLS_PRIVACY_QUEUE_KEY")||"";
 if(Deno.env.get("BLS_PRIVACY_QUEUE_ENABLED")!=="1"||!/^[A-Za-z0-9_-]{32,256}$/.test(key))return json({status:"unavailable"},503);
 if(req.method!=="POST"||req.headers.get("content-type")!=="application/json"||new URL(req.url).search)return json({status:"invalid"},400);
 const supplied=req.headers.get("x-studio-privacy-bridge")||"";
 if(supplied.length>256||!await equal(key,supplied))return json({status:"denied"},403);
 try{
  const b=await readBounded(req);if(!b||typeof b!=="object"||Array.isArray(b))return json({status:"invalid"},400);
  const client=createClient(Deno.env.get("SUPABASE_URL")!,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,{auth:{persistSession:false,autoRefreshToken:false}});
  let name:string,params:Record<string,unknown>;
  if(b.action==="submit"&&keys(b,["action","contactEmail","category","requestText","requestKey"])){
   const email=b.contactEmail,desc=b.requestText;
   if(typeof b.requestKey!=="string"||!uuid.test(b.requestKey)||typeof email!=="string"||email.length>254||!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email)||/[<>\x00-\x1f\x7f]/.test(email)||
      !categories.has(b.category)||typeof desc!=="string"||!desc.trim()||desc.length>1000||encoder.encode(desc).length>4000||/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(desc))return json({status:"invalid"},400);
   name="studio_privacy_submit";params={p_email:email,p_category:b.category,p_description:desc,p_key:b.requestKey};
  }else if(b.action==="list"&&keys(b,["action","sessionHash","before","beforeId","filter"])&&typeof b.sessionHash==="string"&&hash.test(b.sessionHash)&&filters.has(b.filter)){
   if((b.before===null)!==(b.beforeId===null)||b.before!==null&&(typeof b.before!=="string"||!Number.isFinite(Date.parse(b.before))||typeof b.beforeId!=="string"||!uuid.test(b.beforeId)))return json({status:"invalid"},400);
   name="studio_privacy_queue_list";params={p_session_hash:b.sessionHash,p_before:b.before,p_before_id:b.beforeId,p_filter:b.filter};
  }else if(b.action==="transition"&&keys(b,["action","sessionHash","id","revision","next","verification","outcome","responseChannel","responseConfirmed"])&&typeof b.sessionHash==="string"&&hash.test(b.sessionHash)&&typeof b.id==="string"&&uuid.test(b.id)&&Number.isSafeInteger(b.revision)&&b.revision>=0&&b.revision<=99999999&&typeof b.next==="string"&&(b.verification===null||typeof b.verification==="string")&&(b.outcome===null||outcomes.has(b.outcome))&&(b.responseChannel===null||channels.has(b.responseChannel))&&typeof b.responseConfirmed==="boolean"){
   name="studio_privacy_queue_transition";params={p_session_hash:b.sessionHash,p_id:b.id,p_revision:b.revision,p_next:b.next,p_verification:b.verification,p_outcome:b.outcome,p_response_channel:b.responseChannel,p_response_confirmed:b.responseConfirmed};
  }else if((b.action==="subject_manifest"||b.action==="subject_export")&&keys(b,["action","sessionHash","id","revision"])&&typeof b.sessionHash==="string"&&hash.test(b.sessionHash)&&typeof b.id==="string"&&uuid.test(b.id)&&Number.isSafeInteger(b.revision)&&b.revision>=0&&b.revision<=99999999){
   if(Deno.env.get("BLS_PRIVACY_RIGHTS_ENABLED")!=="1")return json({status:"unavailable"},503);
   name=b.action==="subject_manifest"?"studio_privacy_subject_manifest":"studio_privacy_subject_export";params={p_session_hash:b.sessionHash,p_request_id:b.id,p_revision:b.revision};
  }else if(b.action==="retention"&&keys(b,["action","sessionHash","id","revision","operation","reviewConfirmed"])&&typeof b.sessionHash==="string"&&hash.test(b.sessionHash)&&typeof b.id==="string"&&uuid.test(b.id)&&Number.isSafeInteger(b.revision)&&b.revision>=0&&b.revision<=99999999&&operations.has(b.operation)&&b.reviewConfirmed===true){
   if(b.operation==="redact"&&Deno.env.get("BLS_PRIVACY_QUEUE_REDACTION_ENABLED")!=="1")return json({status:"unavailable"},503);
   name="studio_privacy_queue_retention";params={p_session_hash:b.sessionHash,p_id:b.id,p_revision:b.revision,p_operation:b.operation,p_review_confirmed:b.reviewConfirmed};
  }else return json({status:"invalid"},400);
  const {data,error}=await client.rpc(name,params);
  if(error||!data||typeof data.status!=="string")return json({status:"unavailable"},503);
  return json(data);
 }catch{return json({status:"unavailable"},503)}
});
