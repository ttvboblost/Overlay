import test from "node:test";
import assert from "node:assert/strict";
import install from "../native-auth.js";
const origin="https://bob-lost-studio.onrender.com";
function setup(){
  const routes={};
  const route=(path,guard,handler)=>{routes[path]=(req,res)=>guard(req,res,()=>handler(req,res));};
  const bridge=install({get:route,post:route},{cookieValue:(req,key)=>req.jar[key]||"",readStudioSession:req=>req.user,sessionCookie:"studio",secret:"test-only".repeat(5)});
  function request(path,jar,body,query={},user=null,site=origin){
    const req={jar,body,user,query,method:body?"POST":"GET",get:key=>key==="origin"?site:new URL(origin).host,is:()=>true};
    const res={set(){return this;},cookie(k,v){jar[k]=v;},clearCookie(k){delete jar[k];},sendStatus(n){this.status=n;},json(value){this.data=value;},redirect(url){this.url=url;},type(){return this;},send(html){this.html=html;}};
    routes["/auth/native/"+path](req,res);
    return {req,res};
  }
  return {request,bridge};
}
test("Native login binds both devices, expires, and cannot be replayed",t=>{
  t.mock.timers.enable({apis:["Date"],now:100});
  const {request,bridge}=setup();
  for (const expired of [false,true]){
    const app={},browser={};
    const {url}=request("start",app,{platform:"google"}).res.data;
    const id=new URL(url).searchParams.get("id");
    const {req,res}=request("open",browser,null,{id});
    assert.equal(request("open",{},null,{id}).res.status,410);
    assert.equal(bridge.finish(req,res,"google","connected","test-secret"),true);
    assert.ok(!res.html.includes("test-secret"));
    const code=res.html.match(/callback#([\w-]{43})/)[1];
    assert.equal(request("exchange",{},{code}).res.status,403);
    if(expired)t.mock.timers.tick(61000);
    const outcome=request("exchange",app,{code}).res;
    if(expired)assert.equal(outcome.status,403);
    else assert.equal(app.studio,"test-secret");
    assert.equal(request("exchange",app,{code}).res.status,403);
  }
});
test("Native connection rejects cross-origin, unauthenticated and mismatched accounts",()=>{
  const {request,bridge}=setup();
  assert.equal(request("start",{},{platform:"google"},{},null,"https://example.org").res.status,403);
  assert.equal(request("start",{},{platform:"twitch"}).res.status,401);
  const browser={},user={sub:"owner"};
  const {url}=request("start",{},{platform:"youtube"},{},user).res.data;
  request("open",browser,null,{id:new URL(url).searchParams.get("id")});
  const {req,res}=request("continue",browser,null,{},user);
  assert.equal(res.url,"/auth/platform/youtube");
  req.user={sub:"different"};
  bridge.finish(req,res,"youtube","connected");
  assert.equal(res.status,403);
});

test("A restart during provider consent preserves the WebView binding for all providers", t=>{
  t.mock.timers.enable({apis:["Date"],now:100});
  for(const platform of ["google","twitch","youtube","clips"]){
    const app={},browser={},user={sub:"owner"};
    const first=setup();
    const {url}=first.request("start",app,{platform},{},user).res.data;
    const {req,res}=first.request("open",browser,null,{id:new URL(url).searchParams.get("id")},user);
    const saved={...browser}, second=setup();
    const key="__Host-bls-browser";
    assert.equal(second.bridge.flowFor({...req,jar:{[key]:saved[key]+"x"}},platform),null);
    assert.ok(second.bridge.flowFor(req,platform));
    assert.equal(second.bridge.finish(req,res,platform,"connected","session"),true);
    assert.equal(second.bridge.finish({...req,jar:saved},res,platform,"connected","session"),false);
    const code=res.html.match(/callback#([\w-]{43})/)[1];
    assert.equal(second.request("exchange",{},{code},{},user).res.status,403);
    if(platform!=="google")assert.equal(second.request("exchange",app,{code},{},{sub:"other"}).res.status,403);
    assert.equal(second.request("exchange",app,{code},{},user).res.data.result,"connected");
    assert.equal(second.request("exchange",app,{code},{},user).res.status,403);
    t.mock.timers.tick(900001);
    assert.equal(setup().bridge.flowFor({...req,jar:saved},platform),null);
  }
});

test("A stale Google cancellation cannot close a newer Android login",async()=>{
  const {readFile}=await import("node:fs/promises");
  const {runInNewContext}=await import("node:vm");
  const source=await readFile(new URL("../server.js",import.meta.url),"utf8");
  const {request,bridge}=setup();
  const jar={},app={};
  const open=()=>{
    const {url}=request("start",app,{platform:"google"}).res.data;
    return request("open",jar,null,{id:new URL(url).searchParams.get("id")});
  };
  open();
  const old=jar["__Host-bls-browser"];
  const {req,res}=open();
  const state="a".repeat(22)+"."+"b".repeat(43);
  let callback,tx;
  runInNewContext(source.slice(source.indexOf("function googleRetry("),source.indexOf('app.get("/api/auth/me"')),{
    app:{get:(_,fn)=>{callback=fn;}},nativeAuth:bridge,GOOGLE_OAUTH_TTL_MS:900000,
    cookieValue:(_,key)=>key==="tx"?JSON.stringify(tx):jar[key],
    googleTransactionCookieName:()=>"tx",clearGoogleTransactionCookie(){},safeEqual:(a,b)=>a===b
  });
  res.status=function(n){this.httpStatus=n;return this;};
  req.query={state,error:"access_denied"};
  tx={state,codeVerifier:"verifier",createdAt:Date.now(),nativeBinding:old};
  await callback(req,res);
  assert.ok(bridge.flowFor(req,"google"));
  tx.nativeBinding=jar["__Host-bls-browser"];
  tx.state="wrong";
  await callback(req,res);
  assert.ok(bridge.flowFor(req,"google"));
  tx.state=state;
  await callback(req,res);
  assert.match(res.html,/oauth\/callback#/);
  assert.equal(bridge.flowFor(req,"google"),null);
});
