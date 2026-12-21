import test from "node:test";
import assert from "node:assert/strict";
import install from "../native-auth.js";
const origin="https://bob-lost-studio.onrender.com";
import stores from "../native-handoff.js";
function setup(store=stores.localStore(),config={}){
  const expectedOrigin=config.origin||origin;
  const routes={};
  const route=(path,guard,handler)=>{routes[path]=(req,res)=>guard(req,res,()=>handler(req,res));};
  const bridge=install({get:route,post:route},{store,cookieValue:(req,key)=>req.jar[key]||"",readStudioSession:req=>req.user,sessionCookie:"studio",secret:"test-only".repeat(5),...config});
  async function request(path,jar,body,query={},user=null,site=expectedOrigin){
    const req={jar,body,user,query,method:body?"POST":"GET",get:key=>key==="origin"?site:new URL(expectedOrigin).host,is:()=>true};
    const res={set(){return this;},cookie(k,v){jar[k]=v;},clearCookie(k){delete jar[k];},sendStatus(n){this.status=n;},json(value){this.data=value;},redirect(url){this.url=url;},type(){return this;},send(html){this.html=html;}};
    await routes["/auth/native/"+path](req,res);
    return {req,res};
  }
  return {request,bridge};
}
test("Native login binds both devices, expires, and cannot be replayed",async t=>{
  t.mock.timers.enable({apis:["Date"],now:100});
  const {request,bridge}=setup();
  for (const expired of [false,true]){
    const app={},browser={};
    const {url}=(await request("start",app,{platform:"google"})).res.data;
    const id=new URL(url).searchParams.get("id");
    const {req,res}=(await request("open",browser,null,{id}));
    assert.equal((await request("open",{},null,{id})).res.status,410);
    assert.equal(await bridge.finish(req,res,"google","connected","test-secret"),true);
    assert.ok(!res.html.includes("test-secret"));
    const code=res.html.match(/callback#([\w-]{43})/)[1];
    assert.equal((await request("exchange",{},{code})).res.status,403);
    if(expired)t.mock.timers.tick(61000);
    const outcome=(await request("exchange",app,{code})).res;
    if(expired)assert.equal(outcome.status,403);
    else assert.equal(app.studio,"test-secret");
    assert.equal((await request("exchange",app,{code})).res.status,403);
  }
});
test("Native connection rejects cross-origin, unauthenticated and mismatched accounts",async()=>{
  const {request,bridge}=setup();
  assert.equal((await request("start",{},{platform:"google"},{},null,"https://example.org")).res.status,403);
  assert.equal((await request("start",{},{platform:"twitch"})).res.status,401);
  const browser={},user={sub:"owner"};
  const {url}=(await request("start",{},{platform:"youtube"},{},user)).res.data;
  await request("open",browser,null,{id:new URL(url).searchParams.get("id")});
  const {req,res}=(await request("continue",browser,null,{},user));
  assert.equal(res.url,"/auth/platform/youtube");
  req.user={sub:"different"};
  await bridge.finish(req,res,"youtube","connected");
  assert.equal(res.status,403);
});

test("A restart during provider consent preserves the WebView binding for all providers", async t=>{
  t.mock.timers.enable({apis:["Date"],now:100});
  for(const platform of ["google","twitch","youtube","clips"]){
    const app={},browser={},user={sub:"owner"};
    const shared=stores.localStore(),first=setup(shared);
    const {url}=(await first.request("start",app,{platform},{},user)).res.data;
    const {req,res}=await first.request("open",browser,null,{id:new URL(url).searchParams.get("id")},user);
    const saved={...browser}, second=setup(shared);
    const key="__Host-bls-browser";
    assert.equal(second.bridge.flowFor({...req,jar:{[key]:saved[key]+"x"}},platform),null);
    assert.ok(second.bridge.flowFor(req,platform));
    assert.equal(await second.bridge.finish(req,res,platform,"connected","session"),true);
    assert.equal(await second.bridge.finish({...req,jar:saved},res,platform,"connected","session"),false);
    const code=res.html.match(/callback#([\w-]{43})/)[1];
    assert.equal((await second.request("exchange",{},{code},{},user)).res.status,403);
    if(platform!=="google")assert.equal((await second.request("exchange",app,{code},{},{sub:"other"})).res.status,403);
    assert.equal((await second.request("exchange",app,{code},{},user)).res.data.result,"connected");
    assert.equal((await second.request("exchange",app,{code},{},user)).res.status,403);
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
  const open=async()=>{
    const {url}=(await request("start",app,{platform:"google"})).res.data;
    return await request("open",jar,null,{id:new URL(url).searchParams.get("id")});
  };
  await open();
  const old=jar["__Host-bls-browser"];
  const {req,res}=await open();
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

test("Restart before open and before concurrent exchanges keeps one valid result",async()=>{
  const {generateKeyPairSync,verify}=await import("node:crypto");
  const pair=generateKeyPairSync("ed25519"),db=stores.localStore();
  const wire=[];
  const instance=()=>setup(stores.remoteStore(pair.privateKey.export({type:"pkcs8",format:"der"}).toString("base64"),async (_,options)=>{
    const body=options.body,signature=Buffer.from(options.headers["x-studio-signature"],"base64");
    assert.ok(verify(null,Buffer.from(body),pair.publicKey,signature));
    const {op,...args}=JSON.parse(body);
    wire.push(body);
    const result=await db(op,args);
    return {ok:true,json:async()=>({result})};
  }));
  const app={};
  const {url}=(await instance().request("start",app,{platform:"google"})).res.data;
  const id=new URL(url).searchParams.get("id");
  const {req,res}=await instance().request("open",{},null,{id});
  assert.equal((await instance().request("open",{},null,{id})).res.status,410);
  const copy={...req,jar:{...req.jar}};
  assert.equal(await instance().bridge.finish(req,res,"google","connected","private-session"),true);
  const code=res.html.match(/callback#([\w-]{43})/)[1];
  const duplicate={sendStatus(n){this.code=n;}};
  await instance().bridge.finish(copy,duplicate,"google","connected","another-session");
  assert.equal(duplicate.code,410);
  const jars=[{...app},{...app}];
  const results=await Promise.all(jars.map(jar=>instance().request("exchange",jar,{code})));
  assert.equal(results.filter(r=>r.res.status===403).length,1);
  assert.equal(jars.filter(j=>j.studio==="private-session").length,1);
  for(const value of [code,id,app["__Host-bls-proof"],"private-session"])assert.ok(!wire.join("").includes(value));
});

test("QA native handoff returns to the QA app, not the installed production app",async()=>{
  const stage="https://bob-lost-studio-staging.onrender.com";
  const {request,bridge}=setup(undefined,{origin:stage,callbackScheme:"com.boblost.studio.homolog",platforms:["google"]});
  const app={};
  const {url}=(await request("start",app,{platform:"google"})).res.data;
  const parsed=new URL(url);
  assert.equal(parsed.origin,stage);
  const {req,res}=await request("open",{},null,{id:parsed.searchParams.get("id")});
  assert.equal(await bridge.finish(req,res,"google","connected","fixture-session"),true);
  assert.match(res.html,/com\.boblost\.studio\.homolog:\/\/oauth\/callback#/);
  const code=res.html.match(/callback#([\w-]{43})/)[1];
  assert.equal((await request("exchange",app,{code})).res.data.result,"connected");
  assert.equal(app.studio,"fixture-session");
  assert.equal((await request("start",{},{platform:"clips"})).res.status,400);
});
