import test from "node:test";
import assert from "node:assert/strict";
import install from "../native-auth.js";
const origin="https://bob-lost-studio.onrender.com";
function setup(){
  const routes={};
  const route=(path,guard,handler)=>{routes[path]=(req,res)=>guard(req,res,()=>handler(req,res));};
  const bridge=install({get:route,post:route},{cookieValue:(req,key)=>req.jar[key]||"",readStudioSession:req=>req.user,sessionCookie:"studio"});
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
