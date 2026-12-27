"use strict";
const {readFileSync}=require("node:fs");
const {join}=require("node:path");
const template=readFileSync(join(__dirname,"privacy-page.html"),"utf8");
const center=readFileSync(join(__dirname,"privacy-center.html"),"utf8");
const contactPattern=/^[a-z0-9][a-z0-9._+-]{0,62}@[a-z0-9](?:[a-z0-9.-]{0,250})\.[a-z]{2,}$/i;
module.exports=function registerPrivacyPage(app,rawContact){
  const contact=typeof rawContact==="string"?rawContact.trim():"";
  const valid=contact.length<=254&&contactPattern.test(contact);
  const render=source=>valid?source.replaceAll("__PRIVACY_CONTACT__",contact):null;
  for(const [routes,source] of [[["/privacy","/privacy/"],template],[["/privacy-center","/privacy-center/"],center]]){
    const html=render(source);
    app.get(routes,(_req,res)=>{
      res.set("Cache-Control","no-cache, must-revalidate");
      if(!html)return res.status(503).type("text").send("Informações de privacidade temporariamente indisponíveis.");
      return res.type("html").send(html);
    });
  }
};
