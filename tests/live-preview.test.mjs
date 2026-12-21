import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import vm from "node:vm";

const read = path => readFile(new URL(path, import.meta.url), "utf8");
const server = await read("../server.js");
const ui = await read("../public/studio-mod-center.js");
function lookup(nativeFetch) {
  const code = server.slice(server.indexOf("const nativeYouTubeSearchCache"),server.indexOf("async function saveOtherConnection"));
  return vm.runInNewContext(code+"\nfindNativeYouTubeLive", {nativeFetch, URLSearchParams});
}
test("YouTube uses a single status filter, isolates accounts and rejects invalid results", async () => {
  let calls = 0;
  const find = lookup(async (_,tokens,path) => {
    calls++;
    if (path.startsWith("search?")) return {items:[]};
    const params = new URLSearchParams(path.split("?")[1]);
    assert.equal(params.get("broadcastStatus"),"active");
    assert.equal(params.has("mine"),false);
    return calls === 1 ? {} : {items:[{id:"live",snippet:{channelId:"a"}}]};
  });
  const channel = {provider_id:"a"};
  await assert.rejects(find({accountId:"a"},channel),/inválida/);
  assert.equal((await find({accountId:"a"},channel)).videoId,"live");
  assert.equal(await find({accountId:"b"},channel),null);
  assert.equal(calls,3);
});
test("YouTube excludes finished streams even if search still returns them",async () => {
  const find = lookup(async (_,tokens,path) => path.startsWith("search?")
    ? {items:[{id:{videoId:"old"}}]}
    : {items:[{id:"old",liveStreamingDetails:{actualStartTime:"start",actualEndTime:"end"}}]});
  assert.equal(await find({accountId:"a"},{provider_id:"b"}),null);
});

class Element {
  constructor(tag) { this.tag=tag; this.children=[]; this.style={}; this.textContent=""; }
  get firstChild(){ return this.children[0]; }
  set textContent(value){ this.children=[]; this.text=value; }
  get textContent(){ return this.text; }
  contains(child){ return this.children.includes(child); }
  append(...children){ this.children.push(...children); }
  appendChild(child){ this.append(child); }
  replaceChildren(...children){ this.children=children; }
  querySelector(tag){ return this.children.find(child=>child.tag===tag); }
  addEventListener(){}
}
function renderer(api) {
  const code=ui.slice(ui.indexOf("function showVerificationError"),ui.indexOf("function renderDeckPreview()"));
  return vm.runInNewContext(code+"\nupdatePreview",{
    api, state:{}, URLSearchParams, location:{hostname:"example.com"}, setLiveStatus(){},
    document:{createElement:tag=>new Element(tag)}
  });
}
const youtube={id:"a",platform:"youtube",display_name:"A"};
const stage=host=>host.children.at(-1).children[1];
test("Deck and MOD share requests, retain the player on refresh and transient errors, and remove it offline",async()=>{
  let calls=0, result={status:"live",videoId:"one"};
  const render=renderer(async()=>{calls++;return result;});
  const mod=new Element(),deck=new Element();
  const refresh=()=>Promise.all([render(mod,[youtube],false),render(deck,[youtube],true)]);
  await refresh();
  assert.equal(calls,1);
  const frame=stage(deck).firstChild;
  assert.match(frame.src,/embed\/one/);
  await refresh();
  assert.equal(stage(deck).firstChild,frame);
  result={};
  await refresh();
  assert.equal(stage(deck).firstChild,frame);
  assert.match(deck.children.at(-1).firstChild.textContent,/ERRO/);
  result={status:"live",videoId:"two"};
  await refresh();
  assert.match(stage(deck).firstChild.src,/embed\/two/);
  result={status:"offline"};
  await refresh();
  assert.equal(stage(deck).children.length,0);
  assert.match(stage(mod).textContent,/OFFLINE/);
});
test("Late responses cannot overwrite a new selection and Twitch uses the provider login",async()=>{
  let finish;
  const render=renderer(path=>path.endsWith("=a")?new Promise(resolve=>{finish=resolve;}):Promise.resolve({status:"live",login:"canonical"}));
  const host=new Element();
  const slow=render(host,[youtube],false);
  await render(host,[{id:"b",platform:"twitch",login:"old"}],false);
  finish({status:"live",videoId:"stale"});
  await slow;
  assert.match(stage(host).firstChild.src,/channel=canonical/);
});
