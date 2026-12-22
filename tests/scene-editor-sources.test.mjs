import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import assert from "node:assert/strict";
import { test } from "node:test";

const code = readFileSync(new URL("../public/scene-editor-sources.js", import.meta.url), "utf8");

class Node extends EventTarget {
  constructor(tag, options = {}) {
    super();
    this.tagName = tag.toUpperCase();
    this.children = [];
    this.dataset = {};
    this.attrs = {};
    this.style = { setProperty: (name, value, priority) => this.style[name] = [value, priority] };
    this.isConnected = true;
    this.clientWidth = 240;
    this.clientHeight = 120;
    Object.assign(this, options);
  }
  setAttribute(key, value) { this.attrs[key] = value; }
  append(...children) { this.children.push(...children); children.forEach(child => child.parent = this); }
  prepend(child) { this.append(child); this.children.unshift(this.children.pop()); }
  replaceChildren(...children) { this.children = []; this.append(...children); }
  remove() { if (this.parent) this.parent.children = this.parent.children.filter(c => c !== this); this.isConnected = false; }
  play() { return Promise.resolve(); }
}

function fixture(media = async () => { throw new Error("unexpected camera request"); }) {
  const doc = new Node("#document");
  doc.hidden = false;
  doc.createElement = tag => new Node(tag);
  const timers = new Map();
  let timerId = 0;
  const window = new EventTarget();
  const windowWithAPIs = Object.assign(window, {
    document: doc,
    location: {origin:"https://studio.example"},
    navigator: {mediaDevices:{getUserMedia:media}},
    isSecureContext: true,
    URL,
    setTimeout(fn) { const id = ++timerId; timers.set(id,fn); return id; },
    clearTimeout(id) { timers.delete(id); }
  });
  runInNewContext(code,{window:windowWithAPIs});
  const sources = windowWithAPIs.BobLostSceneSources;
  const states = [];
  const manager = sources.createManager({onStatus(id,{state,message}){states.push({id,state,message});}});
  const host = new Node("div");
  const runTimers = () => Array.from(timers.values()).forEach(f => f());
  return {doc,window:windowWithAPIs,sources,manager,host,states,runTimers};
}

const frameOf = host => host.children[0].children.find(child => child.tagName === "IFRAME");
const placeholderOf = host => host.children[0].children.find(child => child.className === "scene-source-status");
const videoOf = host => host.children[0].children.find(child => child.tagName === "VIDEO");

function stream() {
  const track = new EventTarget();
  let stops = 0;
  track.readyState = "live";
  track.stop = () => { stops++; track.readyState = "ended"; };
  return {track,stops:() => stops,stream:{getTracks:()=>[track],getVideoTracks:()=>[track]}};
}

test("web widgets retain alpha at each editor wrapper and keep one iframe during transform", () => {
  const {manager,host} = fixture();
  const layer = {id:"qr",type:"iframe",name:"QR",src:"https://widgets.example/qr",width:50,height:20};
  manager.mount(layer,host);
  const frame = frameOf(host);
  assert.match(host.children[0].style.cssText,/overflow:hidden;.*background:transparent/);
  assert.equal(frame.style.backgroundColor,"transparent");
  assert.equal(frame.style.colorScheme,"light");
  assert.equal(frame.style.visibility,"hidden");
  assert.equal(frame.attrs.sandbox,"allow-scripts");
  assert.equal(frame.referrerPolicy,"no-referrer");
  assert.equal(frame.style.width,"960px");
  assert.equal(frame.style.height,"216px");
  frame.dispatchEvent(new Event("load"));
  assert.equal(manager.status("qr").state,"embedded");
  assert.equal(frame.style.visibility,"visible");
  manager.mount({...layer,x:19,width:42,viewportWidth:480,viewportHeight:270},host,{portrait:true});
  assert.equal(frameOf(host),frame);
  assert.equal(frame.style.width,"480px");
  assert.equal(frame.style.height,"270px");
  manager.reload("qr");
  assert.notEqual(frameOf(host),frame);
  manager.reconcile([]);
  assert.equal(host.children.length,0);
  assert.equal(manager.status("qr"),undefined);
});

test("same-origin static frame can keep document alpha without combining sandbox privileges", () => {
  const {manager,host} = fixture();
  manager.mount({id:"w",type:"web_source",src:"https://studio.example/owned-widget"},host);
  const frame = frameOf(host);
  assert.equal(frame.attrs.sandbox,"allow-same-origin");
  const root = new Node("main");
  root.style.backgroundImage = "linear-gradient(white,transparent)";
  frame.contentDocument = {location:{origin:"https://studio.example"}, body:{},
    querySelectorAll(query) { assert.equal(query,"html,body,#root,#app"); return [root]; }};
  frame.dispatchEvent(new Event("load"));
  assert.equal(manager.status("w").state,"ready");
  assert.deepEqual(root.style["background-color"],["transparent","important"]);
  assert.equal(root.style.backgroundImage,"linear-gradient(white,transparent)");
  let readAttempted = false;
  manager.mount({id:"w",type:"iframe",src:"https://widgets.example/redirect"},host);
  const externalFrame = frameOf(host);
  Object.defineProperty(externalFrame,"contentDocument",{get(){readAttempted = true; throw new Error("No access");}});
  externalFrame.dispatchEvent(new Event("load"));
  assert.equal(readAttempted,false);
  assert.equal(manager.status("w").state,"embedded");
});

test("timeout, unsafe URL and so-called image SVG cannot become white fallback frames", () => {
  const {manager,host,runTimers} = fixture();
  manager.mount({id:"w",type:"iframe",src:"https://widgets.example/slow"},host);
  const oldFrame = frameOf(host);
  runTimers();
  assert.equal(frameOf(host),undefined);
  assert.equal(manager.status("w").state,"error");
  assert.equal(placeholderOf(host).hidden,false);
  oldFrame.dispatchEvent(new Event("load"));
  assert.equal(manager.status("w").state,"error");
  manager.mount({id:"w",type:"iframe",src:"https://user:pass@widgets.example/qr"},host);
  assert.equal(frameOf(host),undefined);
  manager.mount({id:"w",type:"iframe",src:"javascript:alert(1)"},host);
  assert.equal(frameOf(host),undefined);
  manager.mount({id:"w",type:"image",src:"data:image/svg+xml;base64,AAAA"},host);
  assert.equal(host.children[0].children.some(n => n.tagName === "IMG"),false);
});

test("page backgrounding unloads widgets; resume restores without requesting any camera", async () => {
  let calls = 0;
  const {manager,host,doc,window} = fixture(async () => {calls++;});
  const cameraHost = new Node("div");
  manager.mount({id:"w",type:"iframe",src:"https://widgets.example/moving"},host);
  manager.mount({id:"c",type:"camera"},cameraHost);
  const initialFrame = frameOf(host);
  doc.hidden = true;
  doc.dispatchEvent(new Event("visibilitychange"));
  assert.equal(manager.status("w").state,"paused");
  assert.equal(frameOf(host),undefined);
  await manager.startCamera("c");
  assert.equal(calls,0);
  doc.hidden = false;
  doc.dispatchEvent(new Event("visibilitychange"));
  assert.notEqual(frameOf(host),initialFrame);
  assert.equal(calls,0);
  window.dispatchEvent(new Event("pagehide"));
  assert.equal(frameOf(host),undefined);
  window.dispatchEvent(new Event("pageshow"));
  assert.equal(frameOf(host)?.tagName,"IFRAME");
  manager.destroy();
  assert.equal(host.children.length,0);
  assert.equal(cameraHost.children.length,0);
});

test("camera only opens on start, honors rear lens and distinct fits, and choosing a new lens stops it", async () => {
  const capture = stream();
  const requests = [];
  const {manager,host} = fixture(async options => {requests.push(options); return capture.stream;});
  let layer = {id:"c",type:"camera",facingMode:"environment",mirror:true,fit:"fill"};
  manager.mount(layer,host);
  assert.equal(requests.length,0);
  assert.equal(await manager.startCamera("c"),true);
  assert.equal(requests[0].audio,false);
  assert.equal(requests[0].video.facingMode,"environment");
  assert.equal(requests[0].video.width.ideal,1920);
  assert.equal(videoOf(host).style.objectFit,"fill");
  assert.equal(videoOf(host).style.transform,"scaleX(-1)");
  manager.mount({...layer,width:20,mirror:false,fit:"contain"},host);
  assert.equal(videoOf(host).style.objectFit,"contain");
  assert.equal(capture.stops(),0);
  manager.mount({...layer,cameraDeviceId:"front-id"},host);
  assert.equal(capture.stops(),1);
  assert.equal(manager.status("c").state,"idle");
  assert.equal(requests.length,1);
});

test("late camera permission is stopped when the layer is removed; error stays in source bounds", async () => {
  const capture = stream();
  let resolve;
  const {manager,host} = fixture(() => new Promise(next => {resolve = next;}));
  manager.mount({id:"c",type:"camera"},host);
  const started = manager.startCamera("c");
  manager.reconcile([]);
  resolve(capture.stream);
  assert.equal(await started,false);
  assert.equal(capture.stops(),1);
  assert.equal(host.children.length,0);

  const failed = fixture(async () => {throw Object.assign(new Error(),{name:"NotAllowedError"});});
  failed.manager.mount({id:"c",type:"camera"},failed.host);
  assert.equal(await failed.manager.startCamera("c"),false);
  assert.match(failed.manager.status("c").message,/Permita o acesso/);
  assert.equal(placeholderOf(failed.host).textContent,failed.manager.status("c").message);
});

test("revoked camera lease reports an inline error instead of prompting again", async () => {
  const capture = stream();
  const {manager,host} = fixture(async () => capture.stream);
  manager.mount({id:"c",type:"camera"},host);
  assert.equal(await manager.startCamera("c"),true);
  capture.track.dispatchEvent(new Event("ended"));
  assert.equal(videoOf(host),undefined);
  assert.equal(manager.status("c").message,"A câmera foi desconectada.");
});
