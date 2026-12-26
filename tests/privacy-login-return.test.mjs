import assert from "node:assert/strict";
import test from "node:test";
import { once } from "node:events";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

test("real Studio redirects signed-out privacy requests through login and back to the support category", {timeout:30000}, async t=>{
 const dir=await mkdtemp(join(tmpdir(),"studio-privacy-login-"));
 t.after(()=>rm(dir,{recursive:true,force:true}));
 // The actual Studio application, routes, cookies and next-path validation run
 // unchanged. Only external Google and the Edge session provider are synthetic.
 const preload=join(dir,"oauth.cjs");
 await writeFile(preload,`
 const {OAuth2Client}=require(require.resolve("google-auth-library",{paths:[process.cwd()]}));
 OAuth2Client.prototype.getToken=async()=>({tokens:{id_token:"fixture-id-token"}});
 OAuth2Client.prototype.verifyIdToken=async()=>({getPayload:()=>({sub:"fixture-sub",email:"fixture@example.invalid",email_verified:true})});
 const original=global.fetch;
 global.fetch=(url,...args)=>{if(new URL(url).hostname!=="127.0.0.1")throw Error("Fixture blocked external fetch");return original(url,...args);};
 `);
 const edge=createServer(async(req,res)=>{
  let data="";for await (const chunk of req)data+=chunk;
  const body=JSON.parse(data);
  let result;
  if(body.action==="create-session")result={sessionToken:"fixture-only",role:"user"};
  else if(body.action==="validate-session"&&body.sessionToken==="fixture-only")result={valid:true,role:"user",email:"fixture@example.invalid"};
  else if(body.action==="privacy-export"&&body.sessionToken==="fixture-only")result={version:1,scope:"studio_partial_metadata",account:{email:"fixture@example.invalid"}};
  else {res.writeHead(400);res.end("{}");return;}
  res.setHeader("Content-Type","application/json");res.end(JSON.stringify(result));
 });
 edge.listen(0,"127.0.0.1");await once(edge,"listening");
 t.after(()=>{edge.closeAllConnections();edge.close();});
 const reserve=createServer();reserve.listen(0,"127.0.0.1");await once(reserve,"listening");const port=reserve.address().port;await new Promise(resolve=>reserve.close(resolve));
 const origin="http://127.0.0.1:"+port;
 const child=spawn(process.execPath,["--require",preload,"server.js"],{env:{PATH:process.env.PATH,PORT:String(port),SESSION_SECRET:"synthetic-session-secret-for-privacy-tests",GOOGLE_CLIENT_ID:"fixture-client",GOOGLE_CLIENT_SECRET:"fixture-secret",GOOGLE_REDIRECT_URI:origin+"/auth/google/callback",SUPABASE_SYNC_URL_V2:"http://127.0.0.1:"+edge.address().port+"/sync",BLS_PRIVACY_CONTACT:"privacy@example.invalid",BLS_PRIVACY_EXPORT_ENABLED:"1"},stdio:"ignore"});
 t.after(()=>child.kill());
 let ready=false;
 for(let i=0;i<100;i++){if(child.exitCode!==null)break;try{if((await fetch(origin+"/health",{signal:AbortSignal.timeout(500)})).ok){ready=true;break;}}catch{}await delay(100);}
 assert(ready,"local Studio process did not start");
 const next="/support?area=privacidade";
 const protectedPage=await fetch(origin+next,{redirect:"manual"});
 assert.equal(protectedPage.status,302);
 assert.equal(protectedPage.headers.get("location"),"/login?next="+encodeURIComponent(next));
 const login=await fetch(origin+"/auth/google?next="+encodeURIComponent(next),{redirect:"manual"});
 assert.equal(login.status,302);
 const state=new URL(login.headers.get("location")).searchParams.get("state");
 assert(state);
 const tx=login.headers.getSetCookie().find(x=>x.startsWith("bob_google_oauth_tx_")).split(";")[0];
 const callback=await fetch(origin+"/auth/google/callback?"+new URLSearchParams({state,code:"fixture-code"}),{redirect:"manual",headers:{Cookie:tx}});
 assert.equal(callback.status,302);
 assert.equal(callback.headers.get("location"),next);
 const session=callback.headers.getSetCookie().find(x=>x.startsWith("bob_studio_session=")).split(";")[0];
 const form=await fetch(origin+next,{redirect:"manual",headers:{Cookie:session}});
 assert.equal(form.status,200);
 assert.match(await form.text(),/Privacidade/);
 const center=await fetch(origin+"/privacy-center");
 assert.match(await center.text(),/href="\/privacy\/export"/);
 const exportPage=await fetch(origin+"/privacy/export",{redirect:"manual",headers:{Cookie:session}});
 assert.equal(exportPage.status,200);assert.match(await exportPage.text(),/Baixar JSON parcial/);
 const csv=await fetch(origin+"/privacy/export",{method:"POST",headers:{Cookie:session,Origin:origin,"Sec-Fetch-Site":"same-origin"}});
 assert.equal(csv.status,200);assert.match(csv.headers.get("cache-control"),/no-store/);
 assert.match(csv.headers.get("content-disposition"),/bob-lost-studio-dados-parciais.json/);
 assert.equal((await csv.json()).account.email,"fixture@example.invalid");
});
