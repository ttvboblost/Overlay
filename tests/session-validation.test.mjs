import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {runInNewContext} from "node:vm";

const source=await readFile(new URL("../server.js",import.meta.url),"utf8");
const sync=source.slice(source.indexOf("async function callSyncFunction("),source.indexOf("async function loadPersistentState("));
const me=source.slice(source.indexOf('app.get("/api/auth/me"'),source.indexOf('app.post("/auth/logout"'));

async function check(status,body){
  let handler;
  const response={
    set(){return this;},clearCookie(name){this.cleared=name;},
    status(n){this.code=n;return this;},json(data){this.data=data;}
  };
  runInNewContext(sync+me,{
    app:{get:(_,fn)=>{handler=fn;}},GOOGLE_SESSION_COOKIE:"studio",
    readStudioSession:()=>({sid:"test"}),liveQA:null,SUPABASE_SYNC_URL:"test",AbortSignal,
    fetch:async()=>({status,ok:status===200,text:async()=>JSON.stringify(body)})
  });
  await handler({},response);
  return response;
}
test("Expired, revoked and disabled accounts leave the login loop",async()=>{
  for(const [status,error] of [[401,"session_invalid"],[403,"account_not_authorized"]]){
    const res=await check(status,{error});
    assert.equal(res.code,401);
    assert.equal(res.cleared,"studio");
    assert.equal(res.data.authenticated,false);
  }
});
test("Do not discard the session on infrastructure errors",async()=>{
  for(const [status,body] of [[503,{}],[401,{error:"gateway"}],[200,{}],[200,null]]){
    const res=await check(status,body);
    assert.equal(res.code,503);
    assert.equal(res.cleared,undefined);
  }
  assert.equal((await check(200,{valid:true,role:"user"})).data.authenticated,true);
});
