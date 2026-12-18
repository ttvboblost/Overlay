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
  assert.ok(sw.includes('const APP_SHELL = ["/manifest.webmanifest", "/icon.svg", "/scene-editor.html", "/startup.html", "/pwa-update.js"]'));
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
async function simulate(path,fetch){
  let destination;
  const nodes={};
  const location={origin,href:origin+path,replace(url){destination=url;}};
  runInNewContext(startup,{
    location,URL,AbortController,fetch,clearTimeout(){},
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
