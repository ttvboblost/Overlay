"use strict";
const {readFileSync}=require("node:fs");
const {join}=require("node:path");
const template=readFileSync(join(__dirname,"privacy-page.html"),"utf8");
const contactPattern=/^[a-z0-9][a-z0-9._+-]{0,62}@[a-z0-9](?:[a-z0-9.-]{0,250})\.[a-z]{2,}$/i;
module.exports=function registerPrivacyPage(app,rawContact){
  const contact=typeof rawContact==="string"?rawContact.trim():"";
  const html=contact.length<=254&&contactPattern.test(contact)?template.replaceAll("__PRIVACY_CONTACT__",contact):null;
  app.get(["/privacy","/privacy/"],(_req,res)=>{
    res.set("Cache-Control","no-cache, must-revalidate");
    if(!html)return res.status(503).type("text").send("Política de privacidade temporariamente indisponível.");
    return res.type("html").send(html);
  });
};
