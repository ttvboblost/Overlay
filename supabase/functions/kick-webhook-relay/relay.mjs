// A narrow, provider-signed webhook relay. No database, user/session tokens or body logging.
const KICK_KEY="https://api.kick.com/public/v1/public-key";
const STUDIO_WEBHOOK="https://bob-lost-studio.onrender.com/api/webhooks/kick";
const MAX_BODY=32*1024;
const WINDOW=5*60_000;
const ID=/^[A-Za-z0-9_-]{1,128}$/;
const encoder=new TextEncoder();
const from64=(value)=>Uint8Array.from(atob(value),char=>char.charCodeAt(0));
const response=(status)=>new Response(null,{status,headers:{"Cache-Control":"no-store"}});
async function limitedBody(req){
  if(Number(req.headers.get("content-length"))>MAX_BODY)throw new Error("body_too_large");
  const reader=req.body?.getReader();
  if(!reader)return new Uint8Array();
  const chunks=[];let total=0;
  try{while(true){const {done,value}=await reader.read();if(done)break;total+=value.length;if(total>MAX_BODY){await reader.cancel();throw new Error("body_too_large");}chunks.push(value);}}
  finally{reader.releaseLock();}
  const body=new Uint8Array(total);let offset=0;
  for(const part of chunks){body.set(part,offset);offset+=part.length;}
  return body;
}
export function createRelay({fetcher=fetch,now=Date.now,log=(reason)=>console.info("[KickRelay] "+reason)}={}){
  let cached,cachedAt=0,inFlight=null;
  const recentLogs=new Map();
  const note=(reason)=>{const t=now();if(t-(recentLogs.get(reason)??-Infinity)>=5000){recentLogs.set(reason,t);log(reason);}};
  async function publicKey(){
    if(cached&&now()-cachedAt<60_000)return cached;
    if(!inFlight)inFlight=(async()=>{
      try{
        const r=await fetcher(KICK_KEY,{redirect:"error",signal:AbortSignal.timeout(5000)});
        if(!r.ok)throw Error("key");
        const pem=(await r.json())?.data?.public_key;
        if(typeof pem!=="string"||pem.length>3500)throw Error("key");
        const spki=from64(pem.replace(/-----BEGIN PUBLIC KEY-----|-----END PUBLIC KEY-----|\s/g,""));
        const key=await crypto.subtle.importKey("spki",spki,{name:"RSASSA-PKCS1-v1_5",hash:"SHA-256"},false,["verify"]);
        cached=key;cachedAt=now();return key;
      }finally{inFlight=null;}
    })();
    return inFlight;
  }
  return async function relay(req){
    if(req.method==="GET"){note("health_check");return new Response("ok",{status:200,headers:{"Cache-Control":"no-store","Content-Type":"text/plain"}});}
    if(req.method!=="POST"){note("method_rejected");return response(405);}
    note("request_received");
    try{
    const headers=req.headers,id=headers.get("Kick-Event-Message-Id")||"",ts=headers.get("Kick-Event-Message-Timestamp")||"",sig=headers.get("Kick-Event-Signature")||"";
    if(!id||!ts||!sig){note("required_header_missing");return response(400);}
    if(!ID.test(id)||!Number.isFinite(Date.parse(ts))||Math.abs(now()-Date.parse(ts))>WINDOW){note("headers_or_timestamp_rejected");return response(400);}
    if(!sig||sig.length>1024||!/^[A-Za-z0-9+/]+={0,2}$/.test(sig)){note("signature_format_rejected");return response(400);}
    if(!/^application\/json(?:\s*;|$)/i.test(headers.get("Content-Type")||"")){note("content_type_rejected");return response(415);}
    const encoding=headers.get("Content-Encoding");if(encoding&&encoding.toLowerCase()!=="identity"){note("content_encoding_rejected");return response(415);}
    let body;
    try{body=await limitedBody(req);}catch{note("body_rejected");return response(413);}
    try{
      const prefix=encoder.encode(id+"."+ts+".");
      const signed=new Uint8Array(prefix.length+body.length);signed.set(prefix);signed.set(body,prefix.length);
      let signature;try{signature=from64(sig);}catch{note("signature_format_rejected");return response(400);}
      const key=await publicKey();
      if(!await crypto.subtle.verify("RSASSA-PKCS1-v1_5",key,signature,signed)){note("signature_rejected");return response(401);}
    }catch{note("key_unavailable");return response(503);}
    if(headers.get("Kick-Event-Type")!=="chat.message.sent"||headers.get("Kick-Event-Version")!=="1"){note("event_ignored_filter");return response(204);}
    const forward=new Headers({"Content-Type":"application/json","Kick-Event-Message-Id":id,"Kick-Event-Message-Timestamp":ts,"Kick-Event-Signature":sig,"Kick-Event-Type":"chat.message.sent","Kick-Event-Version":"1"});
    const subscription=headers.get("Kick-Event-Subscription-Id");if(subscription&&ID.test(subscription))forward.set("Kick-Event-Subscription-Id",subscription);
    try{
      const result=await fetcher(STUDIO_WEBHOOK,{method:"POST",headers:forward,body:body.slice().buffer,redirect:"error",signal:AbortSignal.timeout(10000)});
      if(!result.ok){note("studio_rejected_"+result.status);return response(503);}
      note("chat_forwarded");return response(204);
    }catch(error){note(error?.name==="TimeoutError"||error?.name==="AbortError"?"studio_timeout":"studio_unavailable");return response(503);}
    }catch{note("event_internal_error");return response(503);}
  };
}
