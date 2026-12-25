"use strict";
const page=`<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Exportação parcial | Bob Lost Studio</title><main style="max-width:640px;margin:2rem auto;padding:1rem;font:16px system-ui"><h1>Exportação gratuita de dados do Studio</h1><p>Baixe um JSON parcial com dados da sua conta, estrutura das cenas, tipos de conexões e situação de chamados. O arquivo não é um backup de restauração e não inclui textos livres, mídias, links privados, credenciais, chat, dados do Clips ou de terceiros. As listas têm limite declarado no arquivo. Nenhum dado será alterado.</p><form action="/privacy/export" method="post"><button type="submit">Baixar JSON parcial</button></form><p>Para obter informações que não estão incluídas, use o canal da <a href="/privacy">Política de Privacidade</a>.</p><a href="/">Voltar ao Studio</a></main></html>`;
module.exports=function registerPrivacyExport(app,{enabled,readStudioSession,callSyncFunction}){
  const path="/privacy/export";
  const protect=(req,res)=>{
    res.set({"Cache-Control":"no-store, private","Referrer-Policy":"no-referrer","X-Content-Type-Options":"nosniff","X-Robots-Tag":"noindex"});
    if(!enabled){res.status(404).type("text").send("Página não encontrada.");return null;}
    const user=readStudioSession(req);
    if(!user){if(req.method==="GET")res.redirect(302,"/login?next=%2Fprivacy%2Fexport");
      else res.status(401).json({error:"authentication_required"});return null;}
    return user;
  };
  app.get(path,(req,res)=>{if(protect(req,res))return res.type("html").send(page);});
  app.post(path,async(req,res)=>{
    const user=protect(req,res);if(!user)return;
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
