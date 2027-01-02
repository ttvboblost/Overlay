"use strict";
// The Android WebView DownloadListener cannot replay POST. Never start a
// document download inside that WebView or persist JSON through the bridge.
// Android uses its existing Browser plugin (custom tab), with independent sign-in.
function configureDownload(window,document){
  const form=document.getElementById("privacy-export-form");
  const submit=document.getElementById("privacy-export-submit");
  const browser=document.getElementById("privacy-export-browser");
  const open=document.getElementById("privacy-export-open");
  const address=document.getElementById("privacy-export-address");
  const status=document.getElementById("privacy-export-status");
  const cap=window.Capacitor;
  let native=false;
  try{native=cap?.isNativePlatform?.()===true;}catch{}
  const webview=/android/i.test(window.navigator.userAgent||"")&&/(?:^|[; ])wv(?:[;) ]|$)/i.test(window.navigator.userAgent||"");
  if(native||webview||form.hidden){
    form.hidden=true;
    submit.disabled=true;
    form.addEventListener("submit",event=>event.preventDefault());
    browser.hidden=false;
    const target=new URL("/privacy/export",window.location.origin);
    const trusted=["https://bob-lost-studio.onrender.com","https://bob-lost-studio-staging.onrender.com"].includes(target.origin);
    if(!trusted){
      address.textContent="";
      open.hidden=true;
      status.textContent="Origem do Studio não reconhecida. A exportação no navegador não está disponível neste ambiente.";
      return;
    }
    address.textContent=target.href;
    const available=typeof cap?.Plugins?.Browser?.open==="function";
    open.hidden=!available;
    if(available){
      let opening=false;
      open.addEventListener("click",async()=>{
        if(opening)return;
        opening=true;open.disabled=true;
        try{
          // No session token, referrer data, cookie, or export JSON is passed.
          // Browser opens only the non-sensitive GET page; the holder confirms
          // login there and makes the POST themselves.
          await cap.Plugins.Browser.open({url:target.href});
          status.textContent="Confira a conta no navegador. Após entrar, toque em Baixar JSON parcial.";
        }catch{
          status.textContent="Não foi possível abrir o navegador. Abra o Chrome manualmente no endereço acima.";
        }finally{opening=false;open.disabled=false;}
      });
    }
    return;
  }
  let submitting=false;
  form.addEventListener("submit",event=>{
    if(submitting){event.preventDefault();return;}
    submitting=true;submit.disabled=true;
    status.textContent="Solicitação enviada. Confira os downloads do navegador; recarregue esta página se precisar tentar novamente.";
  });
}
const isAndroidWebView=req=>{
  const agent=req.get("user-agent")||"";
  return /android/i.test(agent)&&/(?:^|[; ])wv(?:[;) ]|$)/i.test(agent);
};
const escapeHtml=value=>String(value||"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;","\"":"&quot;","'":"&#39;"}[c]));
const page=(webview,email)=>`<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Exportação parcial | Bob Lost Studio</title><main style="max-width:640px;margin:2rem auto;padding:1rem;font:16px system-ui"><h1>Exportação gratuita de dados do Studio</h1><p>Baixe um JSON parcial com dados da sua conta, estrutura das cenas, tipos de conexões e situação de chamados. O arquivo não é um backup de restauração e não inclui textos livres, mídias, links privados, credenciais, chat, dados do Clips ou de terceiros. As listas têm limite declarado no arquivo. Nenhum dado será alterado.</p><p id="privacy-export-account">Conta da sessão neste ambiente: <strong>${escapeHtml(email)}</strong>. Se não for a sua conta, não baixe. A sessão será validada novamente no envio.</p><form id="privacy-export-form" action="/privacy/export" method="post"${webview?" hidden":""}><button id="privacy-export-submit" type="submit"${webview?" disabled":""}>Baixar JSON parcial</button></form><section id="privacy-export-browser"${webview?"":" hidden"}><h2>Baixar pelo navegador do Android</h2><p>Abra esta página no Chrome ou no navegador padrão. Entre com a sua própria conta do Studio, confira o e-mail e toque em Baixar JSON parcial. A sessão do app não é transferida.</p><button type="button" id="privacy-export-open" hidden>Abrir navegador</button><p>Endereço: <span id="privacy-export-address"></span></p><noscript>Abra o endereço do Studio no Chrome e acesse /privacy/export.</noscript></section><p id="privacy-export-status" role="status" aria-live="polite"></p><p>Para obter informações que não estão incluídas, use o canal da <a href="/privacy">Política de Privacidade</a>.</p><a href="/">Voltar ao Studio</a></main><script>(${configureDownload.toString()})(window,document)</script></html>`;
module.exports=function registerPrivacyExport(app,{enabled,readStudioSession,callSyncFunction}){
  const path="/privacy/export";
  const protect=(req,res)=>{
    res.set({"Cache-Control":"no-store, private","Referrer-Policy":"no-referrer","X-Content-Type-Options":"nosniff","X-Robots-Tag":"noindex","X-Frame-Options":"DENY","Content-Security-Policy":"frame-ancestors 'none'; base-uri 'none'; form-action 'self'"});
    if(!enabled){res.status(404).type("text").send("Página não encontrada.");return null;}
    const user=readStudioSession(req);
    if(!user){if(req.method==="GET")res.redirect(302,"/login?next=%2Fprivacy%2Fexport");
      else res.status(401).json({error:"authentication_required"});return null;}
    return user;
  };
  app.get(path,(req,res)=>{const user=protect(req,res);if(user){
    // Chromium's POST form may send Origin:null under no-referrer; allow
    // referrers only within this same origin, and still require Origin exactly.
    return res.set("Referrer-Policy","same-origin").type("html").send(page(isAndroidWebView(req),user.email));
  }});
  app.post(path,async(req,res)=>{
    const user=protect(req,res);if(!user)return;
    // Defensive UX guard: in a recognised WebView even a stale page cannot
    // initiate the POST download. Authentication/ownership remain independent.
    if(isAndroidWebView(req))return res.status(409).json({error:"external_browser_required"});
    // Explicit same-origin form navigation; no automatic download via GET.
    if(req.get("origin")!==req.protocol+"://"+req.get("host") ||
       (req.get("sec-fetch-site") && req.get("sec-fetch-site")!=="same-origin")){
      return res.status(403).json({error:"origin_denied"});
    }
    if(Object.keys(req.query||{}).length || Object.keys(req.body||{}).length){
      return res.status(400).json({error:"invalid_export_request"});
    }
    try{
      const access=await callSyncFunction({action:"validate-session"},user.sid);
      if(access.valid!==true||access.email!==user.email)return res.status(401).json({error:"session_invalid"});
      const exportData=await callSyncFunction({action:"privacy-export"},user.sid);
      if(exportData?.version!==1||exportData.scope!=="studio_partial_metadata"||exportData.account?.email!==access.email)throw new Error("invalid export");
      return res.attachment("bob-lost-studio-dados-parciais.json").type("application/json").send(JSON.stringify(exportData,null,2));
    }catch{return res.status(503).json({error:"privacy_export_unavailable"});}
  });
};

module.exports.configureDownload=configureDownload;
