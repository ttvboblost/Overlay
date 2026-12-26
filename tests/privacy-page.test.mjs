import assert from "node:assert/strict";
import {once} from "node:events";
import test from "node:test";
import express from "express";
import registerPrivacyPage from "../server/privacy-page.js";

async function check(t,contact,verify){
  const app=express();
  registerPrivacyPage(app,contact);
  const server=app.listen(0,"127.0.0.1");
  t.after(()=>{server.closeAllConnections();server.close();});
  await once(server,"listening");
  const origin="http://127.0.0.1:"+server.address().port;
  for(const path of ["/privacy","/privacy/"]){
    const res=await fetch(origin+path,{redirect:"manual"});
    await verify(res,await res.text());
  }
}
test("public privacy policy is accessible without cookies and has a configured contact",async t=>{
  await check(t," privacy@example.org ",(res,body)=>{
    assert.equal(res.status,200);
    assert.match(res.headers.get("content-type"),/^text\/html/);
    assert.equal(res.headers.get("set-cookie"),null);
    assert.equal(res.headers.get("location"),null);
    assert.match(body,/Política de Privacidade do Bob Lost Studio/);
    assert.match(body,/mailto:privacy@example\.org/);
    assert.doesNotMatch(body,/__PRIVACY_CONTACT__/);
  });
});
test("unconfigured and malformed contacts do not produce a public placeholder",async t=>{
  await check(t,'bad"@example.org',(res,body)=>{
    assert.equal(res.status,503);
    assert.doesNotMatch(body,/mailto:|__PRIVACY_CONTACT__/);
  });
});

test("privacy center is public, identifies both request channels and does not automatically delete",async t=>{
 const app=express(); registerPrivacyPage(app,"privacy@example.org");
 const server=app.listen(0,"127.0.0.1");
 t.after(()=>{server.closeAllConnections();server.close();});
 await once(server,"listening");
 for(const path of ["/privacy-center","/privacy-center/"]){
  const response=await fetch("http://127.0.0.1:"+server.address().port+path,{redirect:"manual"});
  assert.equal(response.status,200);
  assert.equal(response.headers.get("set-cookie"),null);
  assert.match(response.headers.get("cache-control"),/no-cache/);
  const body=await response.text();
  assert.match(body,/href="\/support\?area=privacidade"/);
  assert.match(body,/mailto:privacy@example\.org/);
  assert.match(body,/Nenhuma solicitação nesta página exclui dados/);
  assert.doesNotMatch(body,/__PRIVACY_CONTACT__|__PRIVACY_EXPORT_LINK__|\/privacy\/export|<script|<form/);
 }
});
test("central never exposes an invalid public contact",async t=>{
 const app=express();registerPrivacyPage(app,'bad"@example.org');
 const server=app.listen(0,"127.0.0.1");
 t.after(()=>{server.closeAllConnections();server.close();});await once(server,"listening");
 const res=await fetch("http://127.0.0.1:"+server.address().port+"/privacy-center");
 assert.equal(res.status,503); assert.doesNotMatch(await res.text(),/mailto:|__PRIVACY_CONTACT__/);
});

test("privacy center only offers the partial export when enabled",async t=>{
 const app=express();registerPrivacyPage(app,"privacy@example.org",{exportEnabled:true});
 const server=app.listen(0,"127.0.0.1");t.after(()=>{server.closeAllConnections();server.close();});await once(server,"listening");
 const res=await fetch("http://127.0.0.1:"+server.address().port+"/privacy-center");
 const body=await res.text();assert.equal(res.status,200);
 assert.match(body,/href="\/privacy\/export"/);assert.match(body,/não é um backup nem uma exportação integral/);
 assert.doesNotMatch(body,/__PRIVACY_EXPORT_LINK__|<form/);
});
