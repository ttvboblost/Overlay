"use strict";
const express=require("express");
const {createHash,randomUUID}=require("node:crypto");
const ROUTE = "/privacy/request";
const CATEGORIES = new Set(["confirmacao","acesso","correcao","exclusao","consentimento","portabilidade","compartilhamento","oposicao","revisao","outro"]);
const FORM = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Solicitação sem login | Bob Lost Studio</title><link rel="stylesheet" href="/privacy-requests.css"></head><body><main>
<h1>Solicitação de privacidade sem login</h1>
<p>Use um e-mail de contato ao qual você tenha acesso. Não informe senhas, tokens, chaves, documentos pessoais, dados de terceiros ou anexos. Apenas descreva o pedido.</p>
<p>A solicitação não confirma a identidade nem a existência de qualquer conta, não concede acesso e não altera ou exclui dados. Um operador precisa verificar a identidade e a abrangência antes de atender o pedido.</p>
<form method="post" action="${ROUTE}"><input type="hidden" name="requestKey" value="__REQUEST_KEY__">
<p><label>E-mail de contato <input name="contactEmail" type="email" maxlength="254" autocomplete="email" required></label></p>
<p><label>Tipo de solicitação <select name="category" required><option value="confirmacao">Confirmação de tratamento</option><option value="acesso">Acesso ou cópia</option><option value="correcao">Correção</option><option value="exclusao">Exclusão, anonimização ou bloqueio</option><option value="consentimento">Consentimento ou revogação</option><option value="portabilidade">Portabilidade</option><option value="compartilhamento">Informações sobre compartilhamento</option><option value="oposicao">Oposição ao tratamento</option><option value="revisao">Revisão de decisão automatizada</option><option value="outro">Outro</option></select></label></p>
<p><label>Descrição <textarea name="requestText" maxlength="1000" required></textarea></label></p>
<button type="submit">Enviar solicitação</button>
</form><p><a href="/privacy">Política de Privacidade</a></p></main></body></html>`;
const RECEIPT = "Solicitação recebida para análise e verificação de identidade. Nenhum dado foi alterado. Este recebimento não confirma a existência de uma conta.";
const INVALID = "Não foi possível receber a solicitação. Confira os campos e tente novamente.";
const LIMITED = "Limite temporário de recebimento. Tente novamente mais tarde ou use o contato público da Política de Privacidade.";
const UNAVAILABLE = "Canal temporariamente indisponível. Tente novamente mais tarde ou use o contato público da Política de Privacidade.";


function secureResponse(_req, res, next) {
  res.set({
    "Cache-Control": "no-store, private",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
    "X-Robots-Tag": "noindex",
    "X-Frame-Options": "DENY",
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
const outcomes={fulfilled:"Atendida",partial_justified:"Atendida em parte, com justificativa",identity_not_verified:"Identidade não verificada",not_controller:"Não somos o controlador",legal_limitation:"Impedimento jurídico ou material justificado",duplicate:"Duplicidade tratada",withdrawn:"Retirada pelo titular verificado"};
const channels={verified_email:"E-mail do destinatário verificado",private_support:"Canal privado com conta verificada",general_notice:"Aviso neutro ao contato não verificado — sem dados"};
const filters={open:"Abertas",due:"Prazo próximo ou vencido",retention:"Revisão de retenção",all:"Todas"};
const operations={hold:"Marcar preservação obrigatória",release_hold:"Remover preservação obrigatória",redact:"Remover contato e descrição do pedido"};
const deadlines={open:"Em aberto",due_soon:"Prazo interno em até 3 dias",overdue:"Prazo interno vencido",finished:"Encerrada"};
const isTerminal=next=>next==="closed"||next==="rejected";
const hidden=(name,value="")=>'<input type="hidden" name="'+esc(name)+'" value="'+esc(value)+'">';
function select(name,label,values,choices){
 return '<label>'+esc(label)+' <select name="'+esc(name)+'" required><option value="">Selecione</option>'+choices.map(value=>'<option value="'+esc(value)+'">'+esc(values[value])+'</option>').join("")+'</select></label>';
}
const confirmation=label=>select("attestation",label,{confirmed:"Confirmo que fiz a revisão"},["confirmed"]);
function rowIdentity(r){return hidden("id",r.id)+hidden("revision",r.revision);}
function transitionForms(r){
 return (transitions[r.state]||[]).map(next=>{
  let html='<form method="post" action="'+ADMIN+'">'+rowIdentity(r)+hidden("next",next);
  if(next==="identity_verified"){
   html+='<p>Revise o controle da conta ou confirme manualmente a identidade e a abrangência. O e-mail declarado sozinho não comprova identidade. Não arquive documentos, senhas ou tokens nesta fila.</p>'+
    select("verification","Verificação humana concluída",{account_control_reviewed:"Controle de conta revisado",identity_manually_reviewed:"Identidade revisada manualmente"},["account_control_reviewed","identity_manually_reviewed"]);
  }else html+=hidden("verification");
  if(isTerminal(next)){
   const verified=Boolean(r.verified_at);
   const choices=verified?(next==="closed"?["fulfilled","partial_justified","withdrawn"]:["not_controller","legal_limitation","duplicate","withdrawn"]):["identity_not_verified","not_controller"];
   html+='<p>Registre somente após enviar manualmente a resposta e confirmar o destinatário. '+(verified?"Revise o escopo e a entrega por canal privado, sem dados alheios ou segredos.":"Sem verificação, envie somente aviso neutro, sem confirmar a existência de conta, fornecer dados ou alterar registros.")+' A fila não envia mensagens.</p>'+
    select("outcome","Resultado já comunicado",outcomes,choices)+
    select("responseChannel","Canal utilizado",channels,verified?["verified_email","private_support"]:["general_notice"])+
    confirmation("Confirmação de resposta manual já entregue (inclusive justificativa, se aplicável)");
  }else html+=hidden("outcome")+hidden("responseChannel")+hidden("attestation");
  return html+'<button type="submit">'+esc(labels[next])+'</button></form>';
 }).join("");
}
function rightsForms(r,rightsEnabled){
 if(!rightsEnabled||r.state!=="in_progress"||!r.verified_at||r.verification_method!=="account_control_reviewed")return "";
 const options=[["subject_manifest","Baixar inventário para revisão"]];
 if(["acesso","exclusao"].includes(r.category))options.push(["subject_export","Baixar complemento de metadados para revisão"]);
 return options.map(([operation,title])=>'<form method="post" action="'+ADMIN+'">'+rowIdentity(r)+hidden("operation",operation)+
 '<p>Arquivo privado somente para o operador: revisão manual, não envio ao titular, não relatório completo nem autorização de exclusão. Verifique o controle da conta exata e a abrangência antes de baixar. Não compartilhe sem revisar dados de terceiros, segredos e omissões.</p>'+
 confirmation("Controle da conta e escopo conferidos")+'<button type="submit">'+esc(title)+'</button></form>').join("");
}
function retentionForms(r,redactionEnabled){
 if(r.redacted_at)return "";
 const options=[r.retention_hold?"release_hold":"hold"];
 if(redactionEnabled&&r.retention_review_due&&!r.retention_hold&&r.closed_at)options.push("redact");
 return options.map(operation=>'<form method="post" action="'+ADMIN+'">'+rowIdentity(r)+hidden("operation",operation)+
  (operation==="redact"?'<p>Remoção irreversível somente do contato e da descrição deste pedido encerrado. Revise a necessidade de guarda, eventuais obrigações legais e disputas, bem como cópias e backups. Não é eliminação da conta nem dos dados do Studio. O protocolo e a trilha mínima de auditoria permanecem.</p>':
  '<p>Revise se há obrigação de guarda, disputa, incidente ou outro motivo documentado fora da fila. A marcação impede a remoção de contato e descrição até revisão e retirada explícita.</p>')+
  confirmation("Revisão manual de retenção concluída")+'<button type="submit">'+esc(operations[operation])+'</button></form>').join("");
}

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
function registerPrivacyQueue(app,{enabled=false,origin,queue,readStudioSession,validateSession,fixtureOnly=false,now=Date.now,redactionEnabled=false,rightsEnabled=false}={}){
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
  if(++attempts>30){res.set("Retry-After","60");return res.status(429).type("text").send(LIMITED)}
  next();
 }
 const form=express.urlencoded({extended:false,limit:"16kb",parameterLimit:4,inflate:false});
 const adminForm=express.urlencoded({extended:false,limit:"4kb",parameterLimit:7,inflate:false});
 function parseFailure(err,_req,res,next){if(res.headersSent)return next(err);return res.status(err.status===413?413:err.status===415?415:400).type("text").send(INVALID)}
 app.get(ROUTE,secureResponse,allowedHost,(req,res)=>req.originalUrl.includes("?")?res.status(400).type("text").send(INVALID):res.type("html").send(FORM.replace("__REQUEST_KEY__",randomUUID())));
 app.post(ROUTE,secureResponse,allowedHost,sameOrigin,burst,form,async(req,res)=>{
  const fields=validateFields(req.body);if(!fields)return res.status(400).type("text").send(INVALID);
  try{
   const result=await queue({action:"submit",...fields});
   if(result?.status==="invalid")return res.status(400).type("text").send(INVALID);
   if(result?.status==="limited"){res.set("Retry-After","3600");return res.status(429).type("text").send(LIMITED)}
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
  const filter=req.query.filter===undefined?"open":req.query.filter;
  if(typeof filter!=="string"||!Object.hasOwn(filters,filter)||keys.some(k=>!["filter","before","beforeId"].includes(k)))return res.sendStatus(400);
  let before=null,beforeId=null;
  if(req.query.before!==undefined||req.query.beforeId!==undefined){
   if(typeof req.query.before!=="string"||!Number.isFinite(Date.parse(req.query.before))||typeof req.query.beforeId!=="string"||!uuid.test(req.query.beforeId))return res.sendStatus(400);
   before=req.query.before;beforeId=req.query.beforeId;
  }
  try{
   const result=await queue({action:"list",sessionHash:req.privacySessionHash,before,beforeId,filter});
   if(result?.status==="denied")return res.sendStatus(404);
   if(result?.status!=="ok"||!Array.isArray(result.requests)||result.requests.length>50||
     !result.summary||["open","due","overdue","retention_review","on_hold"].some(k=>!Number.isSafeInteger(result.summary[k])||result.summary[k]<0))throw Error("Queue unavailable");
   const rows=result.requests;
   const history=r=>Array.isArray(r.audit)?'<ol>'+r.audit.slice(0,20).map(a=>'<li>'+esc(a.occurred_at)+' | '+esc(a.actor)+' | '+esc(labels[a.old_state]||a.old_state)+' → '+esc(labels[a.new_state]||a.new_state)+(a.event&&a.event!=="transition"?(' | '+esc(operations[a.event]||a.event)):"")+(a.response_outcome?(' | '+esc(outcomes[a.response_outcome]||a.response_outcome)+' | '+esc(channels[a.response_channel]||a.response_channel)):"")+'</li>').join("")+'</ol>':"";
   const html=rows.map(r=>{
    if(!uuid.test(r.id)||!Number.isSafeInteger(r.revision)||r.revision<0||!Object.hasOwn(labels,r.state))throw Error("Queue unavailable");
    const content=r.redacted_at?'<p>Contato e descrição removidos em '+esc(r.redacted_at)+'.</p>':'<p>Contato: '+esc(r.contact_email)+'</p><p>'+esc(r.description)+'</p>';
    return '<article><h2>Protocolo '+esc(r.id)+'</h2><p>'+esc(r.received_at)+' | '+esc(r.category)+' | '+esc(labels[r.state])+'</p><p>Meta interna de resposta completa: '+esc(r.due_at||"Indisponível")+' | '+esc(deadlines[r.deadline_status]||"Confira o prazo")+'</p>'+content+
     '<p>Verificação: '+esc(r.verified_at||"Ainda não verificada")+'</p>'+
     (r.closed_at?'<p>Resposta registrada em '+esc(r.closed_at)+' | '+esc(outcomes[r.response_outcome]||"")+' | '+esc(channels[r.response_channel]||"")+'</p><p>Revisão de retenção a partir de '+esc(r.retention_review_at)+' (não automática).</p>':"")+
     '<p>Preservação obrigatória: '+(r.retention_hold?"Ativa":"Não marcada")+'</p>'+
     (r.audit?.length?'<p>Histórico recente (até 20 eventos):</p>'+history(r):"")+transitionForms(r)+rightsForms(r,rightsEnabled)+retentionForms(r,redactionEnabled)+'</article>';
   }).join("");
   const last=rows[rows.length-1],more=rows.length===50?'<a href="'+ADMIN+'?filter='+encodeURIComponent(filter)+'&amp;before='+encodeURIComponent(last.received_at)+'&amp;beforeId='+encodeURIComponent(last.id)+'">Próxima página</a>':"";
   const summary=result.summary;
   const nav='<p>'+Object.entries(filters).map(([k,label])=>'<a href="'+ADMIN+'?filter='+k+'"'+(k===filter?' aria-current="page"':"")+'>'+esc(label)+'</a>').join(' • ')+'</p>';
   const totals='<p>Abertas: '+summary.open+' | Próximas ou vencidas: '+summary.due+' | Vencidas: '+summary.overdue+' | Revisão de retenção: '+summary.retention_review+' | Preservadas: '+summary.on_hold+'</p>';
   return res.type("html").send(page("Fila privada de solicitações","<p>Consulte diariamente. Confirmação e acesso simplificados: atendimento imediato; a data exibida é meta interna conservadora de 15 dias para resposta completa, não autorização para adiar. Verifique a identidade e a abrangência e, se houver impedimento, comunique a justificativa. A fila não associa contas automaticamente, não envia resposta, nem executa exclusão de dados do Studio.</p>"+nav+totals+(html||"<p>Nenhum pedido nesta página.</p>")+more));
  }catch{return res.status(503).type("text").send(UNAVAILABLE)}
 });
 app.post(ADMIN,secureResponse,allowedHost,sameOrigin,owner,adminForm,async(req,res)=>{
  const b=req.body;
  if(!b||typeof b.id!=="string"||!uuid.test(b.id)||typeof b.revision!=="string"||!/^\d{1,8}$/.test(b.revision))return res.status(400).type("text").send(INVALID);
  const exact=names=>Object.keys(b).length===names.length&&names.every(k=>Object.hasOwn(b,k)&&typeof b[k]==="string");
  let payload;
  if(exact(["id","revision","operation","attestation"])&&["subject_manifest","subject_export"].includes(b.operation)&&b.attestation==="confirmed"){
   if(!rightsEnabled)return res.status(503).type("text").send(UNAVAILABLE);
   try{
    const result=await queue({action:b.operation,sessionHash:req.privacySessionHash,id:b.id,revision:Number(b.revision)});
    if(result?.status==="denied"||result?.status==="not_found")return res.sendStatus(404);
    if(result?.status==="conflict")return res.status(409).type("text").send("Pedido atualizado por outro operador. Reabra a fila.");
    if(result?.status==="invalid_category")return res.status(400).type("text").send(INVALID);
    if(result?.status==="manual_identity_review_required")return res.status(422).type("text").send("Verificação de controle da conta ou escopo requer revisão manual. Nenhum arquivo foi gerado.");
    const manifest=b.operation==="subject_manifest";
    if(result?.requestId!==b.id||result.revision!==Number(b.revision)||result.complete!==false||
       (manifest?(result.status!=="review_required"||result.executionAvailable!==false):result.status!=="operator_review_required"||result.scope!=="studio_subject_metadata_addendum"))throw Error("Rights unavailable");
    const body=JSON.stringify(result);
    if(Buffer.byteLength(body,"utf8")>1048576)throw Error("Rights response too large");
    res.set("Content-Disposition",'attachment; filename="'+(manifest?"inventario-privacidade-revisao.json":"complemento-metadados-privacidade-revisao.json")+'"');
    return res.status(200).type("application/json").send(body);
   }catch{return res.status(503).type("text").send(UNAVAILABLE)}
  }else if(exact(["id","revision","operation","attestation"])&&Object.hasOwn(operations,b.operation)&&b.attestation==="confirmed"){
   if(b.operation==="redact"&&!redactionEnabled)return res.status(503).type("text").send(UNAVAILABLE);
   payload={action:"retention",sessionHash:req.privacySessionHash,id:b.id,revision:Number(b.revision),operation:b.operation,reviewConfirmed:true};
  }else if(exact(["id","revision","next","verification","outcome","responseChannel","attestation"])&&Object.hasOwn(labels,b.next)&&["","account_control_reviewed","identity_manually_reviewed"].includes(b.verification)){
   if((b.next==="identity_verified")!==Boolean(b.verification))return res.status(400).type("text").send(INVALID);
   if(isTerminal(b.next)?(!Object.hasOwn(outcomes,b.outcome)||!Object.hasOwn(channels,b.responseChannel)||b.attestation!=="confirmed"):(b.outcome!==""||b.responseChannel!==""||b.attestation!==""))return res.status(400).type("text").send(INVALID);
   payload={action:"transition",sessionHash:req.privacySessionHash,id:b.id,revision:Number(b.revision),next:b.next,verification:b.verification||null,outcome:b.outcome||null,responseChannel:b.responseChannel||null,responseConfirmed:b.attestation==="confirmed"};
  }else return res.status(400).type("text").send(INVALID);
  try{
   const result=await queue(payload);
   if(result?.status==="denied"||result?.status==="not_found")return res.sendStatus(404);
   if(result?.status==="invalid")return res.status(400).type("text").send(INVALID);
   if(result?.status==="conflict")return res.status(409).type("text").send("Pedido atualizado por outro operador. Reabra a fila.");
   if(result?.status!=="ok")throw Error("Not persisted");
   return res.redirect(303,ADMIN+"?filter=all");
  }catch{return res.status(503).type("text").send(UNAVAILABLE)}
 },parseFailure);
 return true;
}
function registerConfiguredPrivacyQueue(app,{env=process.env,syncUrl,readStudioSession,validateSession}={}){
 if(env.BLS_PRIVACY_QUEUE_ENABLED!=="1")return false;
 try{return registerPrivacyQueue(app,{enabled:true,origin:env.BLS_PRIVACY_QUEUE_ORIGIN,queue:queueAdapter({url:env.BLS_PRIVACY_QUEUE_EDGE_URL,syncUrl,key:env.BLS_PRIVACY_QUEUE_KEY}),readStudioSession,validateSession,redactionEnabled:env.BLS_PRIVACY_QUEUE_REDACTION_ENABLED==="1",rightsEnabled:env.BLS_PRIVACY_RIGHTS_ENABLED==="1"})}catch{return false}
}
module.exports={registerPrivacyQueue,registerConfiguredPrivacyQueue,queueAdapter};
