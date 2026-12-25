// Browser-only regression using a synthetic loopback server and fake native
// bridge. Never contacts production, opens a real external URL or uses real data.
const assert=require("node:assert/strict");
const express=require("express");
const {chromium}=require("playwright-core");
const {once}=require("node:events");
const {createServer}=require("node:https");
const {mkdtempSync,readFileSync,rmSync}=require("node:fs");
const {tmpdir}=require("node:os");
const {join}=require("node:path");
const {spawnSync}=require("node:child_process");
const registerPrivacyExport=require("../../server/privacy-export.js");

(async()=>{
  const tmp=mkdtempSync(join(tmpdir(),"studio-privacy-browser-"));
  let server,browser;
  try{
    const generated=spawnSync("openssl",["req","-x509","-newkey","rsa:2048","-nodes","-days","1","-subj","/CN=localhost","-keyout",join(tmp,"key"),"-out",join(tmp,"cert")],{stdio:"ignore"});
    assert.equal(generated.status,0,"Could not create loopback fixture certificate");
    const data={version:1,scope:"studio_partial_metadata",account:{email:"owner@example.invalid"},project:null,connections:{records:[],limited:false},support:{records:[],limited:false}};
    const calls=[];
    const app=express();
    registerPrivacyExport(app,{enabled:true,
      readStudioSession:()=>({email:data.account.email,sid:"synthetic-session"}),
      callSyncFunction:async(payload,sid)=>{
        assert.equal(sid,"synthetic-session");calls.push(payload.action);
        return payload.action==="validate-session"?{valid:true,email:data.account.email}:data;
      }});
    server=createServer({key:readFileSync(join(tmp,"key")),cert:readFileSync(join(tmp,"cert"))},app);
    server.listen(0,"127.0.0.1");await once(server,"listening");
    const origin="https://127.0.0.1:"+server.address().port;
    const url=origin+"/privacy/export";
    browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||"/usr/bin/chromium",args:["--no-sandbox","--disable-dev-shm-usage"]});
    const chrome=await browser.newContext({ignoreHTTPSErrors:true,acceptDownloads:true,viewport:{width:390,height:844},
      userAgent:"Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36"});
    const page=await chrome.newPage();
    const posts=[];page.on("request",request=>{if(request.method()==="POST")posts.push(request.url());});
    const html=await (await page.goto(url)).text();
    assert.equal(await page.locator("#privacy-export-account strong").textContent(),data.account.email);
    assert.equal(await page.locator("#privacy-export-browser").isVisible(),false);
    assert.deepEqual(calls,[]);
    const downloaded=page.waitForEvent("download",{timeout:10000});
    await page.getByRole("button",{name:"Baixar JSON parcial"}).click();
    const download=await downloaded;
    assert.equal(download.suggestedFilename(),"bob-lost-studio-dados-parciais.json");
    assert.deepEqual(JSON.parse(readFileSync(await download.path(),"utf8")),data);
    assert.deepEqual(posts,[url]);assert.deepEqual(calls,["validate-session","privacy-export"]);
    assert.equal(await page.locator("#privacy-export-submit").isDisabled(),true);
    await chrome.close();

    const native=await browser.newContext({ignoreHTTPSErrors:true,viewport:{width:844,height:390},
      userAgent:"Mozilla/5.0 (Linux; Android 13; Pixel Build/QA; wv) AppleWebKit/537.36"});
    await native.addInitScript(()=>{
      window.__opened=[];
      window.Capacitor={isNativePlatform:()=>true,Plugins:{Browser:{open:async request=>{window.__opened.push(request);}}}};
    });
    const view=await native.newPage();
    const nativePosts=[];view.on("request",request=>{if(request.method()==="POST")nativePosts.push(request.url());});
    // Never contact a hosted service. Intercept every request; the local
    // HTML is rendered at a synthetic staging URL solely to test preservation
    // of the trusted origin (not an actual staging deployment).
    const stageUrl="https://bob-lost-studio-staging.onrender.com/privacy/export";
    await view.route("**/*",route=>route.request().url()===stageUrl+"?ignored=fixture"?
      route.fulfill({status:200,contentType:"text/html",body:html}):
      route.request().url()===url?route.continue():route.abort());
    await view.goto(stageUrl+"?ignored=fixture");
    assert.equal(await view.locator("#privacy-export-form").isVisible(),false);
    assert.equal(await view.locator("#privacy-export-browser").isVisible(),true);
    assert.deepEqual(await view.evaluate(()=>window.__opened),[]);
    await view.getByRole("button",{name:"Abrir navegador"}).click();
    assert.deepEqual(await view.evaluate(()=>window.__opened),[{url:stageUrl}]);
    assert.deepEqual(nativePosts,[]);assert.deepEqual(calls,["validate-session","privacy-export"]);
    assert.equal(await view.locator("#privacy-export-address").textContent(),stageUrl);
    await view.goto(url);
    assert.equal(await view.locator("#privacy-export-open").isVisible(),false);
    assert.equal(await view.locator("#privacy-export-address").textContent(),"");
    assert.match(await view.locator("#privacy-export-status").textContent(),/Origem .* não reconhecida/);
    assert.deepEqual(nativePosts,[]);
    await native.close();
    console.log("PASS: mobile Chrome POST downloaded one synthetic JSON; Android WebView simulation made zero export requests and opened only fixed browser page after tap.");
  }finally{
    if(browser)await browser.close();
    if(server){server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
    rmSync(tmp,{recursive:true,force:true});
  }
})().catch(()=>{console.error("Privacy export browser regression failed");process.exitCode=1;});
