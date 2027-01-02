import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import crypto from "node:crypto";
import {readFileSync} from "node:fs";
const server=readFileSync(new URL("../server.js",import.meta.url),"utf8");
const start=server.indexOf("function deckAccountScope(");
const end=server.indexOf("\n});",server.indexOf('app.post("/api/mod-center/deck"',start))+4;
const routes={},storage=new Map();
let snapshotReads=0;
let ownedChannels;
const channels=[{id:"own",is_owner:true},{id:"other",is_owner:false}];
vm.runInNewContext(server.slice(start,end),{
 crypto,MOD_CENTER_SCOPE:"TEST ",app:{get:(k,v)=>routes.get=v,post:(k,v)=>routes.post=v},
 readStudioSession:req=>req.user,
 allStudioConnections:async()=>{snapshotReads++;return [];},
 getNativeChannels:async(_user,rows)=>{if(rows===undefined)snapshotReads++;return ownedChannels||channels;},
 getNativeSetting:async(user,key,_fallback,rows)=>{if(rows===undefined)snapshotReads++;return storage.get(user.email+key);},
 saveNativeSetting:async(user,key,value)=>storage.set(user.email+key,value)
});
async function run(method,email,body){
 const response={code:200,status(n){this.code=n;return this;},set(){return this;},json(value){this.value=value;}};
 await routes[method]({user:email?{email}:null,body},response);
 return response;
}
test("account isolation for Deck preferences, including two sessions with the same channel",async()=>{
 const a=(await run("get","a")).value,b=(await run("get","b")).value;
 assert.notEqual(a.scope,b.scope);
 assert.deepEqual([...a.channels.map(c=>c.id)],["own"]);
 const request={scope:a.scope,options:{preview:"own",chat:["own"],badges:false}};
 assert.equal((await run("post","b",request)).code,409);
 assert.equal((await run("post","a",{scope:a.scope,options:{preview:"own",chat:["other"]}})).code,409);
 assert.equal((await run("post","a",{scope:a.scope,options:{preview:"other",chat:[]}})).code,409);
 assert.equal(storage.size,0);
 assert.equal((await run("post","a",request)).value.saved,true);
 assert.equal((await run("get","b")).value.deck,null);
 assert.equal((await run("get","a")).value.deck.options.badges,false);
});
test("no reads or writes without a session",async()=>{
 for(const method of ["get","post"])assert.equal((await run(method,null)).code,401);
});

test("Concurrent sessions cannot overwrite a newer Deck revision in one Studio process",async()=>{
 const email="same", {scope}=(await run("get",email)).value;
 const save=(time,revision)=>run("post",email,{scope,revision,options:{chat:["own"],preview:"own",time}});
 const both=await Promise.all([save(true,null),save(false,null)]);
 assert.deepEqual(both.map(r=>r.code).sort(),[200,409]);
 const first=(await run("get",email)).value.deck;
 assert.equal((await save(!first.options.time,first.revision)).code,200);
 assert.equal((await save(first.options.time,first.revision)).code,409);
 assert.equal((await run("get",email)).value.deck.options.time,!first.options.time);
});

 test("owned Deck GET reads one authorized snapshot, including Kick fallback",async()=>{
  const email="quota-case";
  ownedChannels=[{id:"own",platform:"twitch",provider_id:"123",is_owner:true}];
  try {
   snapshotReads=0;
   const a=await run("get",email);
   assert.equal(a.code,200);assert.equal(snapshotReads,1);
   await run("post",email,{scope:a.value.scope,options:{preview:"own",chat:["own"]}});
   ownedChannels=[...ownedChannels,{id:"kick",platform:"kick",provider_id:"456",is_owner:true}];
   snapshotReads=0;
   const b=await run("get",email);
   assert.equal(b.code,200);assert.equal(snapshotReads,1);assert.deepEqual([...b.value.deck.options.chat],["own","kick"]);
   snapshotReads=0;assert.equal((await run("get",null)).code,401);assert.equal(snapshotReads,0);
  } finally {ownedChannels=undefined;}
 });
