import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
const source=readFileSync(new URL("../server.js",import.meta.url),"utf8");
const start=source.indexOf('app.post("/auth/logout",');
const end=source.indexOf("\n});",start)+4;
function handler(fail,user={sid:"test"}) {
 let fn; const calls=[];
 vm.runInNewContext(source.slice(start,end),{app:{post:(_,f)=>fn=f},readStudioSession:()=>user,callSyncFunction:async()=>{calls.push("revoke");if(fail)throw Error("offline");},console:{error:()=>{}},GOOGLE_SESSION_COOKIE:"session"});
 const res={status(n){calls.push(n);return this},set(){return this},json(){return this},clearCookie(){calls.push("clear");return this},end(){return this}};
 return fn({},res).then(()=>calls);
}
test("failed remote revocation returns retryable failure without clearing session",async()=>assert.deepEqual(await handler(true),["revoke",503]));
test("successful revocation clears session",async()=>assert.deepEqual(await handler(false),["revoke","clear",204]));
test("anonymous logout remains idempotent",async()=>assert.deepEqual(await handler(false,null),["clear",204]));
