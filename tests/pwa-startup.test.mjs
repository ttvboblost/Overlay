import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const sw = await readFile(new URL("../public/sw.js", import.meta.url), "utf8");
const updater = await readFile(new URL("../public/pwa-update.js", import.meta.url), "utf8");

test("PWA navigation keeps the startup screen available while Render wakes", () => {
  assert.match(sw, /if \(request\.mode === "navigate"\)/);
  assert.match(sw, /async function startupFallback\(cache\)/);
  assert.match(sw, /return await cache\.match\("\/startup\.html"\) \|\| Response\.error\(\)/);
  assert.match(sw, /const timeout = new Promise/);
  assert.match(sw, /setTimeout\(async \(\) => resolve\(await startupFallback\(cache\)\), 2500\)/);
  assert.match(sw, /response\.status >= 500/);
  assert.doesNotMatch(sw, /boot\.html/);
});

test("OAuth callbacks bypass navigation fallback and are never cached", () => {
  assert.ok(sw.includes("const NEVER_CACHE = /^\\/(?:api\\/|auth\\/|login(?:\\/|$)|logout(?:\\/|$)|ws\\/)/;"));
  assert.ok(sw.includes("if (NEVER_CACHE.test(url.pathname)) return;"));
  assert.match(sw, /request\.mode === "navigate"/);
});

test("service worker caches only the explicit static app shell", () => {
  assert.ok(sw.includes('const APP_SHELL = ["/manifest.webmanifest", "/icon.svg", "/scene-editor.html", "/startup.html", "/pwa-update.js", "/studio-loading-logo.webp"]'));
  assert.ok(sw.includes("if (APP_SHELL.includes(url.pathname)"));
  assert.doesNotMatch(sw, /caches\.match\(request\)[\s\S]{0,200}request\.mode === "navigate"/);
});

test("PWA updates do not force reloads on every controller change", () => {
  assert.doesNotMatch(updater, /navigator\.serviceWorker\.addEventListener\("controllerchange",\s*\(\)\s*=>\s*location\.reload\(\)\s*\)/);
  assert.match(updater, /controllerchange/);
});

import {runInNewContext} from "node:vm";
const startup=(await readFile(new URL("../public/startup.html",import.meta.url),"utf8")).match(/<script>([\s\S]*?)<\/script>/)[1];
const origin="https://studio.test";
async function simulate(path,fetch,health=async()=>({ok:true,text:async()=>"ok"})){
  let destination;
  const nodes={};
  const location={origin,href:origin+path,replace(url){destination=url;}};
  runInNewContext(startup,{
    location,URL,AbortController,fetch:(url,opts)=>url==="/healthz"?health(url,opts):fetch(url,opts),clearTimeout(){},
    setTimeout(fn,ms){if(ms===1800)queueMicrotask(fn);},
    window:{addEventListener(){}},
    document:{getElementById(id){return nodes[id]??={style:{},addEventListener(){}};}}
  });
  await new Promise(resolve=>setImmediate(resolve));
  return {destination,nodes};
}
test("Slow startup keeps the selected room and bypasses a second startup cover",async()=>{
  const path="/studio/room_123?tab=deck#chat";
  let attempts=0;
  const {destination}=await simulate(path,async url=>({url,ok:++attempts===2,status:attempts===1?503:200}));
  assert.equal(destination,origin+"/studio/room_123?tab=deck&__bls_ready=1#chat");
  const handlers={};
  runInNewContext(sw,{URL,self:{location:{origin},addEventListener(k,fn){handlers[k]=fn;}}});
  for(const url of [destination,origin+"/support",origin+"/admin/support",origin+"/auth/google/callback"]){
    handlers.fetch({request:{url,method:"GET",mode:"navigate"},respondWith(){assert.fail("should use direct navigation");}});
  }
});
test("Failed startup stops after five attempts and offers retry without leaving the Studio",async()=>{
  let count=0;
  const result=await simulate("/startup.html?returnTo=//other.test",async url=>{
    count++;
    assert.equal(url,origin+"/");
    throw Error("offline");
  });
  assert.equal(count,5);
  assert.equal(result.destination,undefined);
  assert.equal(result.nodes.retry.style.display,"block");
  assert.equal(result.nodes.login.href,"/login?next=%2F");
});
test("a gateway loading page cannot impersonate a ready backend",async()=>{
 let attempts=0,visits=0;
 const result=await simulate("/",async()=>{visits++;},async()=>{
  attempts++;return {ok:true,text:async()=>"<html>Loading</html>"};
 });
 assert.equal(attempts,5);
 assert.equal(visits,0);
 assert.equal(result.destination,undefined);
 assert.equal(result.nodes.retry.style.display,"block");
});
test("legacy boot stops, allows retry and cannot redirect to itself",async()=>{
 const boot=(await readFile(new URL("../public/boot.html",import.meta.url),"utf8")).match(/<script>([\s\S]*?)<\/script>/)[1];
 let attempts=0,destination;
 const handlers={},nodes={};
 runInNewContext(boot,{
  navigator:{},location:{href:origin+"/boot.html",replace:url=>destination=url},URL,AbortController,
  window:{addEventListener(){}},document:{getElementById:id=>nodes[id]??={style:{},addEventListener:(k,f)=>handlers[k]=f}},
  clearTimeout(){},setTimeout(fn,ms){if(ms===1800)queueMicrotask(fn);},
  fetch:async()=>({ok:true,text:async()=>++attempts>5?"ok":"<html>"})
 });
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(attempts,5);
 assert.equal(nodes.retry.style.display,"block");
 assert.equal(destination,undefined);
 await handlers.click();
 assert.equal(new URL(destination).pathname,"/");
});

test("Waiting pages show a normal loading state; a persistent failure still allows retry",async()=>{
 const pages=await Promise.all(["index","boot","startup"].map(name=>readFile(new URL("../public/"+name+".html",import.meta.url),"utf8")));
 for(const [index,html] of pages.entries()){
  const page=index===0?html.slice(html.indexOf('<div id="studioStartupScreen"'),html.indexOf('<div id="studio"')):html;
  assert.match(page,/Carregando…/);
  assert.doesNotMatch(page,/Aguardando o Render|Tentativa .*de 5|Verifique a conexão|Confira a conexão/);
 }
 const result=await simulate("/",async()=>{throw Error("offline");});
 assert.equal(result.nodes.message.textContent,"Não foi possível carregar agora.");
 assert.equal(result.nodes.retry.style.display,"block");
});

test("each loading screen renders the approved full logo without a network request or mask", async () => {
 const artwork = await readFile(new URL("../public/studio-loading-logo.webp", import.meta.url));
 const css = await readFile(new URL("../public/studio-controls.css", import.meta.url), "utf8");
 for (const name of ["index", "boot", "startup", "android-offline"]) {
   const html = await readFile(new URL("../public/"+name+".html", import.meta.url), "utf8");
   const image = html.match(/<img class="studio-loading-logo" src="data:image\/webp;base64,([^"]+)" width="416" height="416" alt="Bob Lost Studio"/);
   assert.ok(image, name);
   assert.deepEqual(Buffer.from(image[1], "base64"), artwork, name);
   const rules = Array.from((name === "index" ? css : html).matchAll(/\.studio-loading-logo\s*\{([^}]+)\}/g), m => m[1]);
   assert.ok(rules.length > 0, name);
   rules.forEach(rule => assert.doesNotMatch(rule, /mask-image|object-fit\s*:\s*cover/));
 }
});
