"use strict";
const {readFileSync}=require("node:fs");
const {join}=require("node:path");
const template=readFileSync(join(__dirname,"privacy-page.html"),"utf8");
const center=readFileSync(join(__dirname,"privacy-center.html"),"utf8");
const contactPattern=/^[a-z0-9][a-z0-9._+-]{0,62}@[a-z0-9](?:[a-z0-9.-]{0,250})\.[a-z]{2,}$/i;
const escapes={"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"};
const escapeHtml=value=>value.replace(/[&<>"']/g,c=>escapes[c]);
function privacyConfiguration(rawContact,rawController){
  const contact=typeof rawContact==="string"?rawContact.trim():"";
  const controller=typeof rawController==="string"?rawController.trim():"";
  const valid=contact.length<=254&&contactPattern.test(contact)&&controller.length>=2&&controller.length<=160&&!/[\p{C}\r\n]/u.test(controller);
  return valid?{contact,controller}:null;
}
function registerPrivacyPage(app,rawContact,options={}){
  // Values are public only through intended HTML, never request-controlled.
  const config=privacyConfiguration(rawContact,options.controllerName);
  const {contact="",controller=""}=config||{};
  const valid=Boolean(config);
  const supportLink=options.supportReady===true
    ? '<p>Se estiver com acesso à sua conta, também é possível <a href="/support?area=privacidade">abrir um chamado privado de privacidade</a> e acompanhar as respostas.</p>'
    : "";
  const queueLink=options.queueReady===true?'<p><a href="/privacy/request">Enviar solicitação pelo formulário, sem login</a>. Receba o protocolo após o registro do pedido.</p>':"";
  const render=source=>valid?source.replace(/__(PRIVACY_CONTACT|PRIVACY_CONTROLLER|PRIVACY_SUPPORT_LINK|PRIVACY_QUEUE_LINK)__/g,(_match,key)=>({
    PRIVACY_CONTACT:escapeHtml(contact),PRIVACY_CONTROLLER:escapeHtml(controller),PRIVACY_SUPPORT_LINK:supportLink,PRIVACY_QUEUE_LINK:queueLink
  })[key]):null;
  for(const [paths,source] of [[["/privacy","/privacy/"],template],[["/privacy-center","/privacy-center/"],center]]){
    const html=render(source);
    app.get(paths,(_req,res)=>{
      res.set("Cache-Control","no-store");
      if(!html)return res.status(503).type("text").send("Informações de privacidade temporariamente indisponíveis.");
      return res.type("html").send(html);
    });
  }
}
module.exports=registerPrivacyPage;
module.exports.privacyConfiguration=privacyConfiguration;
