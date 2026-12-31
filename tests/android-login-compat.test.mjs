import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {runInNewContext} from "node:vm";

const html=await readFile(new URL("../public/login.html",import.meta.url),"utf8");
const bootstrap=html.match(/<script>([\s\S]*?)<\/script>/)[1];
const auth=await readFile(new URL("../public/native-auth.js",import.meta.url),"utf8");
const origin="https://bob-lost-studio.onrender.com";
const token="a".repeat(43),callback="com.boblost.studio://oauth/callback#"+token;
function node(){
  return {style:{},listeners:{},textContent:"",children:[],href:"",setAttribute(){},addEventListener(k,fn){this.listeners[k]=fn;},insertAdjacentElement(_,n){this.children.push(n);n.parentElement=this;},querySelector(){return null;}};
}
function setup({native=true,plugin=true,hint=false,search,fail="",startUrl=origin+"/auth/native/open?id="+token,sessionStatus=401,stored=false}={}){
  const google=node(),install=node(),requests=[],opened=[],routes=[],alerts=[],events={},nativeEvents={};
  install.nextElementSibling=node();install.parentElement=node();
  const nodes={googleLogin:google,installApp:install};
  const app={addListener(k,fn){nativeEvents[k]=fn;return Promise.resolve({remove(){}});},getLaunchUrl:async()=>undefined};
  const browser={open:async({url})=>opened.push(url)};
  const signIn={signIn:async()=>{if(fail==="google_cancelled"||fail==="google_unavailable")throw new Error(fail);return {idToken:"synthetic-id-token"};}};
  const cap={isNativePlatform:()=>true,getPlatform:()=>"android",Plugins:{App:app,Browser:browser,StudioGoogleSignIn:signIn},isPluginAvailable:name=>name!=="StudioGoogleSignIn"||plugin};
  const window={Capacitor:native?cap:undefined,matchMedia:()=>({matches:false}),navigator:{},addEventListener(k,fn){events[k]=fn;},dispatchEvent(){}};
  const location={origin,search:search??(hint?"?next=%2F%3Fbls_native%3D1":""),replace:x=>routes.push(x)};
  const storage=new Map(stored?[["bls_native_login","1"]]:[]);
  const sessionStorage={getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)};
  class XHR {
    open(method,path){this.method=method;this.path=path;}
    setRequestHeader(){}
    send(raw){
      requests.push({method:this.method,path:this.path,body:raw?JSON.parse(raw):null});
      const responses={
        "/api/auth/me":[sessionStatus,{}],
        "/auth/android-google/start":[fail==="start"?404:200,{nonce:token,clientId:"example.apps.googleusercontent.com"}],
        "/auth/android-google/exchange":[fail==="exchange"?401:200,{authenticated:true}],
        "/auth/native/start":[200,{url:startUrl}],
        "/auth/native/exchange":[200,{platform:"google",result:"connected"}],
      };
      const [status,data]=responses[this.path]||[500,{}];
      this.status=status;this.responseText=JSON.stringify(data);queueMicrotask(()=>this.onload());
    }
  }
  const context={window,location,sessionStorage,document:{getElementById:id=>nodes[id],createElement:node},XMLHttpRequest:XHR,alert:m=>alerts.push(m),Promise,CustomEvent:class{},encodeURIComponent,decodeURIComponent};
  runInNewContext(bootstrap,context);
  runInNewContext(auth,context);
  const status=google.children[0],fallback=status?.children[0];
  return {google,install,status,fallback,requests,opened,routes,alerts,nativeEvents,window,cap,
    async primary(){let prevented=false;google.listeners.click?.({preventDefault(){prevented=true;}});await new Promise(r=>setImmediate(r));return prevented;},
    async browser(){fallback?.listeners.click();await new Promise(r=>setImmediate(r));},
    async receive(){nativeEvents.appUrlOpen?.({url:callback});await new Promise(r=>setImmediate(r));}};
}
const posts=f=>f.requests.filter(r=>r.method==="POST").map(r=>r.path);

test("Old Android launch marker prevents embedded Google navigation even without a bridge", async()=>{
  const f=setup({native:false,hint:true});
  assert.equal(f.google.href,"#");assert.equal(f.install.style.display,"none");
  assert.equal(await f.primary(),true);
  assert.deepEqual(posts(f),[]);
  assert.match(f.status.textContent,/Android System WebView/);
  assert.equal(f.opened.length,0);
});
test("Native launch marker persists for a later unauthenticated navigation",()=>{
  const f=setup({native:false,stored:true});
  assert.equal(f.google.href,"#");
  assert.equal(f.install.style.display,"none");
});
test("A late Android bridge can still open the external browser from the login screen",async()=>{
  const f=setup({native:false,hint:true,plugin:false});f.window.Capacitor=f.cap;
  await f.primary();assert.deepEqual(f.opened,[origin+"/auth/native/open?id="+token]);
  assert.deepEqual(posts(f),["/auth/native/start"]);
});
test("Ordinary browser and PWA logins retain the validated return path and install button",()=>{
  const f=setup({native:false,search:"?next="+encodeURIComponent("/studio/test_room?tab=deck")});
  assert.equal(f.google.href,"/auth/google?next="+encodeURIComponent("/studio/test_room?tab=deck"));
  assert.equal(f.install.style.display,undefined);assert.equal(f.status,undefined);
  const invalid=setup({native:false,search:"?next="+encodeURIComponent("//evil.test")});
  assert.equal(invalid.google.href,"/auth/google?next=%2F");
});
test("Native Google selector uses the existing nonce exchange on success",async()=>{
  const f=setup();assert.equal(await f.primary(),true);
  assert.deepEqual(posts(f),["/auth/android-google/start","/auth/android-google/exchange"]);
  assert.deepEqual(f.routes,["/"]);assert.deepEqual(f.opened,[]);
});
test("Missing native Google plugin uses the secure external browser handoff",async()=>{
  const f=setup({plugin:false});assert.equal(await f.primary(),true);
  assert.deepEqual(posts(f),["/auth/native/start"]);
  assert.deepEqual(f.opened,[origin+"/auth/native/open?id="+token]);
  await f.receive();await f.receive();
  assert.deepEqual(posts(f),["/auth/native/start","/auth/native/exchange"]);
  assert.deepEqual(f.routes,["/"]);
});
for(const fail of ["start","exchange","google_unavailable","google_cancelled"]){
 test("Native login failure "+fail+" offers an explicit safe fallback without opening it automatically",async()=>{
   const f=setup({fail});await f.primary();assert.equal(f.opened.length,0);
   assert.ok(f.fallback);
   assert.match(f.status.textContent,fail==="google_cancelled"?/cancelado/:/Entrar pelo navegador/);
   await f.browser();assert.deepEqual(f.opened,[origin+"/auth/native/open?id="+token]);
   assert.equal(posts(f).at(-1),"/auth/native/start");
 });
}
test("A malformed or cross-origin handoff URL is not opened",async()=>{
 for(const url of ["https://evil.test/auth/native/open?id="+token,origin+"/auth/native/open?id="+token+"&next=https://evil.test"]){
  const f=setup({plugin:false,startUrl:url});await f.primary();assert.deepEqual(f.opened,[]);assert.match(f.status.textContent,/Não foi possível/);
 }
});
test("The login bootstrap avoids modern syntax unsupported by older WebViews",()=>{
 for(const source of [bootstrap,auth]){
   assert.doesNotMatch(source,/\?\.|\?\?|\b(?:const|let|async|await)\b|=>/);
 }
});

test("Existing Twitch authorization preserves the explicit broadcast permission",async()=>{
 const f=setup();await f.window.startStudioNativeAuth("twitch",{twitchBroadcast:true});
 assert.equal(f.requests.at(-1).body.platform,"twitch");assert.equal(f.requests.at(-1).body.twitchBroadcast,true);
 assert.deepEqual(f.opened,[origin+"/auth/native/open?id="+token]);
});
test("External browser is not opened when the Android callback listener cannot register",async()=>{
 const f=setup({native:false,hint:true,plugin:false});f.cap.Plugins.App.addListener=()=>Promise.reject(new Error("unavailable"));f.window.Capacitor=f.cap;
 await f.primary();assert.deepEqual(f.opened,[]);assert.deepEqual(posts(f),[]);assert.match(f.status.textContent,/Android System WebView/);
});
