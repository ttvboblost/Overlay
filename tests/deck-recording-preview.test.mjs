import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const deck = fs.readFileSync(new URL("../public/studio-mod-center.js", import.meta.url), "utf8");
const remote = fs.readFileSync(new URL("../public/studio-live-remote.js", import.meta.url), "utf8");
const frame = "/9j/AAAA";
const base = "/api/live/recording";

function fixture(channels = []) {
  let active = true, confirmed = false, lastSource = "", rec = { state: "unknown" }, pendingPreview;
  const calls = [];
  const listeners = new Map();
  const eventTarget = {
    addEventListener(name, listener) {
      if (!listeners.has(name)) listeners.set(name, new Set());
      listeners.get(name).add(listener);
    },
    removeEventListener(name, listener) { listeners.get(name)?.delete(listener); },
    dispatchEvent(event) { for (const listener of listeners.get(event.type) || []) listener(event); },
  };
  class Node {
    constructor(tagName) {
      this.tagName = tagName; this.children = []; this.style = {};
      this.attrs = new Map(); this.dataset = {}; this.hidden = false;
      this.classList = { add(){}, remove(){}, contains(name) { return name === "active" ? active : false; } };
    }
    set textContent(value) { this.innerText = value; this.children = []; }
    get textContent() { return (this.innerText || "") + this.children.map(n => n.textContent).join(""); }
    get firstChild() { return this.children[0] || null; }
    get firstElementChild() { return this.children.find(n => n.tagName !== "#text") || null; }
    get src(){ return this.getAttribute("src"); }
    set src(value){ this.setAttribute("src",value); }
    append(...nodes) { this.children.push(...nodes); }
    appendChild(node) { this.append(node); return node; }
    replaceChildren(...nodes) { this.innerText = ""; this.children = nodes; }
    contains(node) { return this === node || this.children.some(n => n.contains(node)); }
    setAttribute(key,value) { this.attrs.set(key,value); }
    getAttribute(key) { return this.attrs.get(key) ?? null; }
    removeAttribute(key) { this.attrs.delete(key); }
    addEventListener(name, listener) { this["on"+name] = listener; }
    closest() { return this; }
  }
  const host = new Node("preview");
  const root = new Node("liveRemoteControls");
  const control = new Node("deckLiveControls");
  const ids = {liveRemoteControls:root, deckLiveControls:control};
  const doc = {
    ...eventTarget, visibilityState:"visible", querySelector: () => ({}), getElementById: id => ids[id],
    createElement: tag => new Node(tag), createTextNode: value => { const node = new Node("#text"); node.textContent = value; return node; },
  };
  const state = { deckVisible:true, deckPreviewHost:host, deckOptions:{ preview:String(channels[0]?.id || "") } };
  const window = { ...eventTarget, confirm: () => confirmed };
  const SandboxEvent = function(type, opts) { this.type=type; this.detail=opts?.detail; };
  const context = vm.createContext({
    window, document:doc, state, CustomEvent:SandboxEvent, Date, AbortController, console,
    setInterval:() => 1, clearInterval(){}, setTimeout:() => 1, clearTimeout(){}, URLSearchParams,
    ownedChannels: () => channels,
    deckKey: () => "fixture",
    saveDeck: options => { lastSource = options.preview; state.deckOptions = options; void window.rerender(); },
    setLiveStatus: () => {},
    api: async () => ({status:"offline"}),
    fetch: async (url, options) => {
      calls.push({ url, method: options.method, body: options.body, signal: options.signal });
      const data = url === base + "/status?preview=1" && pendingPreview
        ? await pendingPreview : url === base + "/status?preview=1" ? rec : url === base + "/status"
        ? Object.fromEntries(Object.entries(rec).filter(([k]) => k !== "frame")) : { live:false };
      return {ok:true, json:async () => data};
    },
  });
  const code = deck.slice(deck.indexOf("function showVerificationError"), deck.indexOf("function parseTwitch"));
  vm.runInContext(code+"\nwindow.rerender = renderDeckPreview;", context);
  vm.runInContext(remote, context);
  const tree = (n) => [n, ...n.children.flatMap(tree)];
  const get = (root,tag, label) => tree(root).find(n=>n.tagName===tag && (label===undefined || label===n.textContent));
  const press = (label) => get(host,"button",label)?.onclick();
  const tick = () => window.dispatchEvent(new SandboxEvent("bls-live-panel-changed"));
  const wait = async () => { for (let i=0; i<4; i++) await new Promise(resolve=>setImmediate(resolve)); };
  const previewCalls = () => calls.filter(c=>c.url===base+"/status?preview=1");
  return { host, control, calls, get, press, tick, wait, previewCalls, render:window.rerender,
    source:()=>lastSource, recording: value => { rec=value; }, confirm: value => { confirmed=value; },
    hide:()=>{active=false;doc.visibilityState="hidden";tick();},
    delayPreview:()=>{ let release; pendingPreview=new Promise(resolve=>{release=resolve; });return value=>{release(value);pendingPreview=null;};},
  };
}

test("Gravação is a selectable silent preview without a live or platform account", async () => {
  const f=fixture();
  await f.render(); await f.wait();
  assert(f.get(f.host,"button","Gravação"));
  assert.equal(f.previewCalls().length,0);
  f.press("Gravação");
  await f.wait();
  assert.equal(f.get(f.host,"button","Gravação").getAttribute("aria-pressed"),"true");
  assert.match(f.host.textContent,/Nenhuma gravação compartilhada/);
  f.recording({state:"recording",id:"fixture",frame}); f.tick(); await f.wait();
  assert.equal(f.get(f.host,"img").src,"data:image/jpeg;base64,"+frame);
  assert(!f.get(f.host,"iframe") && !f.get(f.host,"audio"));
  assert.equal(f.source(),"");
  f.hide(); await f.wait();
  assert(!f.get(f.host,"img"));
  const previous=f.previewCalls().length; f.tick(); await f.wait();
  assert.equal(f.previewCalls().length,previous);
});

test("switching back to a platform aborts preview and discards late frames", async () => {
  const f=fixture([{id:"y",platform:"youtube",display_name:"Canal A"},{id:"t",platform:"twitch",display_name:"Canal B"}]);
  await f.render(); await f.wait();
  assert(f.get(f.host,"button","Gravação") && f.get(f.host,"button","Twitch") && f.get(f.host,"button","YouTube"));
  const release=f.delayPreview();
  f.press("Gravação"); await f.wait();
  const request=f.previewCalls().at(-1);
  f.press("YouTube"); await f.wait();
  assert(request.signal.aborted);
  release({state:"recording",id:"fixture",frame}); await f.wait();
  assert(!f.get(f.host,"img"));
  assert.match(f.host.textContent,/YOUTUBE • Canal A • OFFLINE/);
  assert.equal(f.source(),"y");
  f.tick(); await f.wait();
  assert.equal(f.previewCalls().length,1);
});

test("remote stop asks for confirmation, and only reports saved when the recorder reports saved", async () => {
  const f=fixture();
  await f.render(); await f.wait();
  f.recording({state:"recording",id:"fixture",frame}); f.press("Gravação"); await f.wait();
  const stop=f.get(f.control,"button","Parar gravação");
  await stop.onclick(); assert(!f.calls.some(c=>c.method==="POST"));
  f.confirm(true); await stop.onclick(); await f.wait();
  const command=f.calls.find(c=>c.method==="POST");
  assert.deepEqual([command.url,JSON.parse(command.body)], [base+"/stop",{id:"fixture"}]);
  assert.match(f.host.textContent,/Aguardando o outro celular salvar/);
  assert.doesNotMatch(f.host.textContent,/Gravação salva/);
  f.recording({state:"saved"}); f.tick(); await f.wait();
  assert.match(f.host.textContent,/Gravação salva no outro celular/);
  assert(!f.get(f.host,"img"));
});
