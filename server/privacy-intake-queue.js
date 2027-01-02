"use strict";
const express=require("express");
const {createHash,randomUUID}=require("node:crypto");
const ROUTE = "/privacy/request";
const CATEGORIES = new Set(["acesso", "correcao", "exclusao", "consentimento", "outro"]);
const FORM = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Solicitação sem login | Bob Lost Studio</title><link rel="stylesheet" href="/privacy-requests.css"></head><body><main>
<h1>Solicitação de privacidade sem login</h1>
<p>Use um e-mail de contato ao qual você tenha acesso. Não informe senhas, tokens, chaves, documentos pessoais, dados de terceiros ou anexos. Apenas descreva o pedido.</p>
<p>A solicitação não confirma a identidade nem a existência de qualquer conta, não concede acesso e não altera ou exclui dados. Um operador precisa verificar a identidade e a abrangência antes de atender o pedido.</p>
<form method="post" action="${ROUTE}"><input type="hidden" name="requestKey" value="__REQUEST_KEY__">
<p><label>E-mail de contato <input name="contactEmail" type="email" maxlength="254" autocomplete="email" required></label></p>
<p><label>Tipo de solicitação <select name="category" required><option value="acesso">Acesso ou cópia</option><option value="correcao">Correção</option><option value="exclusao">Exclusão</option><option value="consentimento">Consentimento</option><option value="outro">Outro</option></select></label></p>
<p><label>Descrição <textarea name="requestText" maxlength="1000" required></textarea></label></p>
<button type="submit">Enviar solicitação</button>
</form><p><a href="/privacy">Política de Privacidade</a></p></main></body></html>`;
const RECEIPT = "Solicitação recebida para análise e verificação de identidade. Nenhum dado foi alterado. Este recebimento não confirma a existência de uma conta.";
const INVALID = "Não foi possível receber a solicitação. Confira os campos e tente novamente.";
const UNAVAILABLE = "Canal temporariamente indisponível. Tente novamente mais tarde ou use o contato público da Política de Privacidade.";


function secureResponse(_req, res, next) {
  res.set({
    "Cache-Control": "no-store, private",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
    "X-Robots-Tag": "noindex",
    "Content-Security-Policy": "default-src 'none'; style-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'"
  });
  next();
}
function loopback(address) {
  return ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(address);
}

function validateFields(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const keys = Object.keys(body);
  if (keys.length !== 4 || ["contactEmail", "category", "requestText", "requestKey"].some(key =>
    !Object.hasOwn(body, key) || typeof body[key] !== "string")) return null;
  const contactEmail = body.contactEmail.trim(), category = body.category;
  const requestText = body.requestText.trim();
  if (!uuid.test(body.requestKey) || !contactEmail || contactEmail.length > 254 || !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(contactEmail) ||
      /[\x00-\x1f\x7f]/.test(contactEmail) || !CATEGORIES.has(category) ||
      !requestText || requestText.length > 1000 || Buffer.byteLength(requestText, "utf8") > 4000 ||
      /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(requestText)) return null;
  return { contactEmail, category, requestText, requestKey:body.requestKey };
}


const ADMIN="/admin/privacy-requests";
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const transitions={received:["verification_pending","rejected"],verification_pending:["identity_verified","rejected"],identity_verified:["in_progress","rejected"],in_progress:["closed","rejected"]};
const labels={received:"Recebida",verification_pending:"Verificação pendente",identity_verified:"Identidade verificada",in_progress:"Em tratamento manual",closed:"Encerrada",rejected:"Recusada"};
function page(title,body){return '<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>'+esc(title)+'</title><link rel="stylesheet" href="/privacy-requests.css"><main><h1>'+esc(title)+'</h1>'+body+'</main></html>'}
function verifiedOrigin(value,fixtureOnly){
 try{const u=new URL(value);return u.origin===value&&(u.protocol==="https:"||(fixtureOnly&&u.protocol==="http:"&&u.hostname==="127.0.0.1"))?u:null}catch{return null}
}
function queueAdapter({url,syncUrl,key,fetchImpl=fetch}){
 const u=new URL(url),sync=new URL(syncUrl);
 if(u.protocol!=="https:"||u.origin!==sync.origin||u.pathname!=="/functions/v1/studio-privacy-intake"||u.search||u.hash||u.username||u.password||!/^[\w-]{32,256}$/.test(key))throw Error("Privacy queue bridge configuration invalid");
 return async payload=>{
  const res=await fetchImpl(u.href,{method:"POST",headers:{"Content-Type":"application/json","x-studio-privacy-bridge":key},body:JSON.stringify(payload),redirect:"error",cache:"no-store",signal:AbortSignal.timeout(12000)});
  if(!res.ok)throw Error("Privacy queue unavailable");
  return res.json();
 };
}
function registerPrivacyQueue(app,{enabled=false,origin,queue,readStudioSession,validateSession,fixtureOnly=false,now=Date.now}={}){
 if(!enabled)return false;
 const reviewed=verifiedOrigin(origin,fixtureOnly);
 // Fail closed; missing settings must not break the rest of the Studio.
 if(!reviewed||typeof queue!=="function"||typeof readStudioSession!=="function"||typeof validateSession!=="function")return false;
 let windowStart=0,attempts=0;
 function allowedHost(req,res,next){
  if(req.get("host")!==reviewed.host||(!fixtureOnly&&!req.secure)||(fixtureOnly&&!loopback(req.socket.remoteAddress)))return res.sendStatus(404);
  next();
 }
 function sameOrigin(req,res,next){
  if(req.get("origin")!==reviewed.origin||(req.get("sec-fetch-site")&&req.get("sec-fetch-site")!=="same-origin"))return res.status(403).type("text").send(INVALID);
  if(req.originalUrl.includes("?"))return res.status(400).type("text").send(INVALID);
  if(!req.is("application/x-www-form-urlencoded"))return res.status(415).type("text").send(INVALID);
  next();
 }
 // Local burst brake protects the Edge service; actual quota is transactional in
 // SQL across all instances, independent of proxy headers or restart.
 function burst(req,res,next){
  const current=now();
  if(current<windowStart||current-windowStart>=60000){windowStart=current;attempts=0}
  if(++attempts>30){res.set("Retry-After","60");return res.status(429).type("text").send(INVALID)}
  next();
 }
 const form=express.urlencoded({extended:false,limit:"16kb",parameterLimit:4,inflate:false});
 const adminForm=express.urlencoded({extended:false,limit:"4kb",parameterLimit:4,inflate:false});
 function parseFailure(err,_req,res,next){if(res.headersSent)return next(err);return res.status(err.status===413?413:err.status===415?415:400).type("text").send(INVALID)}
 app.get(ROUTE,secureResponse,allowedHost,(req,res)=>req.originalUrl.includes("?")?res.status(400).type("text").send(INVALID):res.type("html").send(FORM.replace("__REQUEST_KEY__",randomUUID())));
 app.post(ROUTE,secureResponse,allowedHost,sameOrigin,burst,form,async(req,res)=>{
  const fields=validateFields(req.body);if(!fields)return res.status(400).type("text").send(INVALID);
  try{
   const result=await queue({action:"submit",...fields});
   if(result?.status==="invalid")return res.status(400).type("text").send(INVALID);
   if(result?.status==="limited"){res.set("Retry-After","3600");return res.status(429).type("text").send(INVALID)}
   if(result?.status!=="accepted"||typeof result.requestId!=="string"||!uuid.test(result.requestId))throw Error("Not persisted");
   return res.status(202).type("text").send(RECEIPT+" Protocolo: "+result.requestId+". Guarde este código.");
  }catch{return res.status(503).type("text").send(UNAVAILABLE)}
 },parseFailure);
 async function owner(req,res,next){
  try{
   const user=readStudioSession(req);
   if(!user?.sid)return res.sendStatus(404);
   const auth=await validateSession(user.sid);
   if(auth?.valid!==true||auth.role!=="owner")return res.sendStatus(404);
   req.privacySessionHash=createHash("sha256").update(user.sid).digest("hex");
   return next();
  }catch{return res.status(503).type("text").send(UNAVAILABLE)}
 }
 app.get(ADMIN,secureResponse,allowedHost,owner,async(req,res)=>{
  const keys=Object.keys(req.query);
  let before=null,beforeId=null;
  if(keys.length){
   if(keys.length!==2||typeof req.query.before!=="string"||!Number.isFinite(Date.parse(req.query.before))||typeof req.query.beforeId!=="string"||!uuid.test(req.query.beforeId))return res.sendStatus(400);
   before=req.query.before;beforeId=req.query.beforeId;
  }
  try{
   const result=await queue({action:"list",sessionHash:req.privacySessionHash,before,beforeId});
   if(result?.status==="denied")return res.sendStatus(404);
   if(result?.status!=="ok"||!Array.isArray(result.requests)||result.requests.length>50)throw Error("Queue unavailable");
   const rows=result.requests;
   const html=rows.map(r=>{
    const next=transitions[r.state]||[];
    const form=next.length?'<form method="post" action="'+ADMIN+'"><input type="hidden" name="id" value="'+esc(r.id)+'"><input type="hidden" name="revision" value="'+esc(r.revision)+'"><label>Próximo estado <select name="next">'+next.map(s=>'<option value="'+esc(s)+'">'+esc(labels[s])+'</option>').join("")+'</select></label><label>Verificação humana (preencher somente para identidade verificada) <select name="verification"><option value="">Nenhuma</option><option value="account_control_reviewed">Controle de conta revisado</option><option value="identity_manually_reviewed">Identidade revisada manualmente</option></select></label><button>Registrar avanço manual</button></form>':"";
    const history=Array.isArray(r.audit)?'<ol>'+r.audit.slice(0,10).map(a=>'<li>'+esc(a.occurred_at)+' | '+esc(a.actor)+' | '+esc(labels[a.old_state]||a.old_state)+' → '+esc(labels[a.new_state]||a.new_state)+'</li>').join("")+'</ol>':"";
    return '<article><h2>Protocolo '+esc(r.id)+'</h2><p>'+esc(r.received_at)+' | '+esc(r.category)+' | '+esc(labels[r.state]||r.state)+'</p><p>Contato: '+esc(r.contact_email)+'</p><p>'+esc(r.description)+'</p><p>Verificação: '+esc(r.verified_at||"Ainda não verificada")+'</p>'+history+form+'</article>';
   }).join("");
   const last=rows[rows.length-1],more=rows.length===50?'<a href="'+ADMIN+'?before='+encodeURIComponent(last.received_at)+'&amp;beforeId='+encodeURIComponent(last.id)+'">Próxima página</a>':"";
   return res.type("html").send(page("Fila privada de solicitações","<p>Não associe pedidos a contas nem execute alterações ou exclusões sem identificar a pessoa e verificar a abrangência. Esta fila apenas registra o tratamento manual.</p>"+(html||"<p>Nenhum pedido nesta página.</p>")+more));
  }catch{return res.status(503).type("text").send(UNAVAILABLE)}
 });
 app.post(ADMIN,secureResponse,allowedHost,sameOrigin,owner,adminForm,async(req,res)=>{
  const b=req.body;
  if(!b||Object.keys(b).length!==4||typeof b.id!=="string"||!uuid.test(b.id)||typeof b.revision!=="string"||!/^\d{1,8}$/.test(b.revision)||typeof b.next!=="string"||!Object.hasOwn(labels,b.next)||typeof b.verification!=="string"||!["","account_control_reviewed","identity_manually_reviewed"].includes(b.verification))return res.status(400).type("text").send(INVALID);
  if((b.next==="identity_verified")!==Boolean(b.verification))return res.status(400).type("text").send(INVALID);
  try{
   const result=await queue({action:"transition",sessionHash:req.privacySessionHash,id:b.id,revision:Number(b.revision),next:b.next,verification:b.verification||null});
   if(result?.status==="denied"||result?.status==="not_found")return res.sendStatus(404);
   if(result?.status==="invalid")return res.status(400).type("text").send(INVALID);
   if(result?.status==="conflict")return res.status(409).type("text").send("Pedido atualizado por outro operador. Reabra a fila.");
   if(result?.status!=="ok")throw Error("Not persisted");
   return res.redirect(303,ADMIN);
  }catch{return res.status(503).type("text").send(UNAVAILABLE)}
 },parseFailure);
 return true;
}
function registerConfiguredPrivacyQueue(app,{env=process.env,syncUrl,readStudioSession,validateSession}={}){
 if(env.BLS_PRIVACY_QUEUE_ENABLED!=="1")return false;
 try{return registerPrivacyQueue(app,{enabled:true,origin:env.BLS_PRIVACY_QUEUE_ORIGIN,queue:queueAdapter({url:env.BLS_PRIVACY_QUEUE_EDGE_URL,syncUrl,key:env.BLS_PRIVACY_QUEUE_KEY}),readStudioSession,validateSession})}catch{return false}
}
module.exports={registerPrivacyQueue,registerConfiguredPrivacyQueue,queueAdapter};
