import assert from "node:assert/strict";
import {once} from "node:events";
import test from "node:test";
import express from "express";
import registerPrivacyPage from "../server/privacy-page.js";

const configured={controllerName:"Pessoa Sintética"};
async function check(t,contact,options,verify){
  const app=express();
  registerPrivacyPage(app,contact,options);
  const server=app.listen(0,"127.0.0.1");
  t.after(()=>{server.closeAllConnections();server.close();});
  await once(server,"listening");
  const origin="http://127.0.0.1:"+server.address().port;
  for(const path of ["/privacy","/privacy/","/privacy-center","/privacy-center/"]){
    const res=await fetch(origin+path,{redirect:"manual"});
    await verify(res,await res.text(),path);
  }
}
test("policy and central are public without session, no-store, identify configured controller and contact",async t=>{
  await check(t," privacy@example.org ",configured,(res,body,path)=>{
    assert.equal(res.status,200);
    assert.match(res.headers.get("content-type"),/^text\/html/);
    assert.equal(res.headers.get("set-cookie"),null);
    assert.equal(res.headers.get("location"),null);
    assert.equal(res.headers.get("cache-control"),"no-store");
    assert.match(body,path.startsWith("/privacy-center")?/Central de Privacidade/:/Política de Privacidade do Bob Lost Studio/);
    assert.match(body,/Pessoa Sintética/);
    assert.match(body,/mailto:privacy@example\.org/);
    assert.match(body,/gov\.br\/anpd/);
    assert.doesNotMatch(body,/__PRIVACY_/);
    assert.doesNotMatch(body,/href="\/support\?area=privacidade"|href="\/privacy\/request"|<form\b|CPF|<input\b/);
    if(path.startsWith("/privacy-center")){
      assert.match(body,/href="\/privacy"/);
      assert.match(body,/não (?:confirma|inicia)/);
    }else{
      assert.match(body,/href="\/privacy-center"/);
      assert.match(body,/15 minutos sem acesso/);
      assert.match(body,/Estados Unidos/);
      assert.match(body,/https:\/\/security\.google\.com\/settings\/security\/permissions/);
      assert.match(body,/não elimina dados armazenados pelo YouTube/);
    }
  });
});
test("authenticated privacy intake link is off by default and only appears on explicit verified readiness flag",async t=>{
  await check(t,"privacy@example.org",{...configured,supportReady:true},(res,body,path)=>{
    assert.equal(res.status,200);
    if(path.startsWith("/privacy-center"))assert.match(body,/href="\/support\?area=privacidade"/);
    else assert.doesNotMatch(body,/href="\/support\?area=privacidade"/);
    assert.doesNotMatch(body,/<form\b/);
  });
});
test("escape configured controller and never interpolate requested identity",async t=>{
  const controllerName='Pessoa & <script>alert("test")</script> $&';
  await check(t,"privacy@example.org",{controllerName},(res,body)=>{
    assert.equal(res.status,200);
    assert.match(body,/Pessoa &amp; &lt;script&gt;alert\(&quot;test&quot;\)&lt;\/script&gt; \$&amp;/);
    assert.doesNotMatch(body,/<script>alert/);
  });
});
test("missing or malformed controller and contact fail closed without placeholders",async t=>{
  for(const [contact,options] of [['bad"@example.org',configured],["privacy@example.org",{}],["",configured],["privacy@example.org",{controllerName:"a\nb"}]]){
    await check(t,contact,options,(res,body)=>{
      assert.equal(res.status,503);
      assert.equal(res.headers.get("cache-control"),"no-store");
      assert.doesNotMatch(body,/mailto:|__PRIVACY_|Pessoa Sintética/);
    });
  }
});

test("navigation cannot submit a privacy request or override configured identity",async t=>{
 const app=express();registerPrivacyPage(app,"privacy@example.org",configured);
 const server=app.listen(0,"127.0.0.1");t.after(()=>{server.closeAllConnections();server.close();});
 await once(server,"listening");const origin="http://127.0.0.1:"+server.address().port;
 const res=await fetch(origin+"/privacy-center?controllerName=Unsafe&contact=bad%40example.org");
 const body=await res.text();assert.equal(res.status,200);assert.match(body,/Pessoa Sintética/);assert.doesNotMatch(body,/Unsafe|bad@example.org/);
 for(const path of ["/privacy","/privacy-center","/privacy/request"]){
   assert.equal((await fetch(origin+path,{method:"POST",body:"name=synthetic"})).status,404);
 }
});

 test("signed-out queue link appears only when registered and ready",async t=>{
 await check(t,"privacy@example.org",{...configured,queueReady:true},(res,body,path)=>{
  assert.equal(res.status,200);
  if(path.startsWith("/privacy-center"))assert.match(body,/href="\/privacy\/request"/);
  else assert.doesNotMatch(body,/href="\/privacy\/request"/);
 });
 });
