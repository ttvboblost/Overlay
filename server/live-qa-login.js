"use strict";
const crypto = require("node:crypto");
const { urlencoded } = require("express");

const IDENTITY = Object.freeze({ email:"bob-live-qa@example.invalid", sub:"bob-live-qa", name:"BOB LIVE TESTE", role:"user" });
const MAX_TTL_MS = 24 * 60 * 60 * 1000;
function temporaryLoginConfig(env, now=Date.now()) {
  const inviteHash = env.BLS_QA_INVITE_SHA256 || "";
  const expiry = Date.parse(env.BLS_QA_INVITE_EXPIRES_AT || "");
  if (!/^[0-9a-f]{64}$/.test(inviteHash) || !Number.isFinite(expiry) || expiry > now + MAX_TTL_MS)
    throw new Error("Homologação BOB LIVE bloqueada: convite ou prazo de QA inválido.");
  let key;
  try { key = crypto.createPrivateKey({key:Buffer.from(env.BLS_QA_SIGNING_KEY || "", "base64"),type:"pkcs8",format:"der"}); } catch {}
  if (key?.asymmetricKeyType !== "ed25519") throw new Error("Homologação BOB LIVE bloqueada: chave de assinatura de QA inválida.");
  const verifier = crypto.createPublicKey(key).export({format:"der",type:"spki"}).toString("base64");
  return { inviteHash:Buffer.from(inviteHash,"hex"), expiry, key, verifier };
}

function installTemporaryLogin(app, config, { exchange, studioCookie, signSession, readSession, now=Date.now }) {
  const { origin, temporary, projectRef } = config;
  const recent = new Map();
  let globalCount=0, windowStart=0;
  const baseHeaders = res => res.set({"Cache-Control":"no-store","Referrer-Policy":"same-origin",
    "Content-Security-Policy":"default-src 'none'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'"});
  const page = (message,nonce="") => `<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>BOB LIVE TESTE</title><h1>BOB LIVE TESTE</h1><p>${message}</p>
<form action="/auth/qa" method="post"><label>Código temporário <input name="invite" type="password" maxlength="128" pattern="[0-9a-f]{64}" required autocomplete="off" autocapitalize="none" spellcheck="false" aria-describedby="inviteHelp"></label> <button>Entrar</button></form>
<p id="inviteHelp">Cole o código completo de 64 caracteres, sem espaços no meio.</p><p id="inviteStatus" role="status" aria-live="polite"></p>
${nonce?`<script nonce="${nonce}">
(function(){
  const form=document.querySelector("form"), field=form.elements.invite;
  const button=form.querySelector("button"), status=document.getElementById("inviteStatus");
  const messages={400:"Não consegui ler o código. Cole o código completo.",401:"Código inválido. Confira e tente de novo.",
    403:"O acesso foi recusado. Reabra esta tela de homologação.",410:"O acesso temporário expirou.",
    429:"Muitas tentativas. Aguarde um minuto antes de tentar de novo.",503:"A homologação está indisponível. Tente novamente."};
  field.addEventListener("input",function(){field.value=field.value.trim();status.textContent="";});
  field.addEventListener("invalid",function(){status.textContent="Cole o código completo de 64 caracteres, sem espaços no meio.";});
  form.addEventListener("submit",async function(event){
    event.preventDefault();
    if(button.disabled)return;
    button.disabled=true;
    status.textContent="Verificando…";
    try{
      const body=new URLSearchParams();
      body.set("invite",field.value.trim());
      const response=await fetch("/auth/qa",{method:"POST",credentials:"same-origin",body:body});
      const destination=new URL(response.url,location.href);
      if(response.ok&&response.redirected&&destination.origin===location.origin&&/^\\/studio\\/[a-zA-Z0-9_-]{4,80}$/.test(destination.pathname)){
        field.value="";
        location.replace(destination.pathname);
        return;
      }
      status.textContent=messages[response.status]||"Não foi possível entrar. Tente novamente.";
    }catch{
      status.textContent="Não foi possível conectar. Confira a internet e tente novamente.";
    }finally{
      button.disabled=false;
    }
  });
})();
</script>`:""}`;
  app.get("/login",(req,res)=>{
    baseHeaders(res);
    if(req.get("host")!==new URL(origin).host)return res.sendStatus(404);
    if(now()>=temporary.expiry)return res.status(410).type("text").send("O acesso temporário expirou.");
    if(readSession(req))return res.redirect(302,"/");
    const nonce=crypto.randomBytes(16).toString("base64");
    res.set("Content-Security-Policy",res.get("Content-Security-Policy")+
      "; connect-src 'self'; script-src 'nonce-"+nonce+"'");
    return res.type("html").send(page("Ambiente separado. Use o mesmo código nos dois aparelhos.",nonce));
  });
  const gate = (req,res,next)=>{
    baseHeaders(res);
    if(req.get("host")!==new URL(origin).host || req.get("origin")!==origin || !req.is("application/x-www-form-urlencoded"))return res.sendStatus(403);
    const t=now();
    if(t>=temporary.expiry)return res.status(410).type("text").send("O acesso temporário expirou.");
    if(t-windowStart>=60000){windowStart=t;globalCount=0;recent.clear();}
    const byIp=(recent.get(req.ip)||0)+1;
    if(++globalCount>120 || byIp>10)return res.set("Retry-After","60").sendStatus(429);
    recent.set(req.ip,byIp);
    return next();
  };
  app.post("/auth/qa",gate,urlencoded({limit:"512b",extended:false,parameterLimit:1}),async(req,res)=>{
    const invite = req.body?.invite;
    if(typeof invite!=="string" || !/^[0-9a-f]{64}$/.test(invite) ||
        !crypto.timingSafeEqual(crypto.createHash("sha256").update(invite).digest(),temporary.inviteHash))
      return res.status(401).type("html").send(page("Código inválido. Confira e tente de novo."));
    const at=now(), expires=Math.min(temporary.expiry,at+4*60*60*1000);
    if(expires<=at)return res.sendStatus(410);
    const sid=crypto.randomBytes(32).toString("base64url");
    try {
      const signed=JSON.stringify({profile:"bob-live-temporary-v1",projectRef,at,expires,tokenHash:crypto.createHash("sha256").update(sid).digest("hex")});
      const signature=crypto.sign(null,Buffer.from(signed),temporary.key).toString("base64");
      const result=await exchange({action:"create-qa-session",signed,signature},sid);
      if(!result?.roomKey || !/^[a-zA-Z0-9_-]{4,80}$/.test(result.roomKey) || now()>=expires)throw new Error("QA session unavailable");
      const maxAge=expires-now();
      res.cookie(studioCookie,signSession({...IDENTITY,sid,roomKey:result.roomKey},expires),{httpOnly:true,secure:true,sameSite:"lax",path:"/",maxAge});
      return res.redirect(303,"/studio/"+encodeURIComponent(result.roomKey));
    } catch {
      return res.status(503).type("text").send("A homologação está indisponível. Tente novamente.");
    }
  });
}
module.exports={temporaryLoginConfig,installTemporaryLogin,IDENTITY};
