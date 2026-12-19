import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import {readFileSync} from "node:fs";
const source=name=>readFileSync(new URL("../services/clips-api/src/"+name+".ts",import.meta.url),"utf8");
const index=source("index");
const route=index.slice(index.indexOf('app.post("/api/studio/management/keys/'),index.indexOf('app.delete("/api/studio/management/keys/'));
for(const expectedKeyId of [null,"12"]){
 test("stale Clips panel cannot replace another key, expected "+expectedKeyId,async()=>{
  let handler,status,released=false;
  const statements=[];
  const client={release(){released=true;},async query(sql,args){
   statements.push(sql);if(args)assert.equal(args[0],17);
   return {rows:[{id:"13"}]};
  }};
  vm.runInNewContext(route,{app:{post:(path,auth,fn)=>handler=fn},requireApiKey(){},
   studioIntegrationLabels:{nightbot:"Nightbot"},pool:{connect:async()=>client}});
  await handler({apiUserId:17,body:{expectedKeyId},params:{integration:"nightbot"}},{status(value){status=value;return this;},json(){}},e=>{throw e;});
  assert.equal(status,409);
  assert.equal(released,true);
  assert.equal(statements.length,4);
  assert.match(statements[1],/FROM users WHERE id=.1 FOR UPDATE/);
  assert.match(statements[2],/FROM api_keys WHERE user_id=.1 AND label=.2/);
  assert.equal(statements[3],"ROLLBACK");
 });
}
test("Clips discards a late refresh if the stored account has changed",async()=>{
 const twitch=source("twitch");
 const code=twitch.slice(twitch.indexOf("const refreshToken=token.refresh_token"),twitch.indexOf("\n}",twitch.indexOf("const refreshToken=token.refresh_token")));
 const account={twitch_user_id:"A",access_token:"old",refresh_token:"old-refresh"};
 let params,query;
 await assert.rejects(vm.runInNewContext("(async()=>{"+code+"})()",{
  account,token:{access_token:"new",expires_in:3600},userId:17,seal:x=>x,unseal:x=>x,
  pool:{query:async(sql,args)=>{query=sql;params=args;return {rowCount:0};}}
 }),e=>e.status===409);
 assert.match(query,/WHERE user_id=\$4 AND twitch_user_id=\$5 AND refresh_token=\$6 AND access_token=\$7/);
 assert.deepEqual([...params],["new","old-refresh",3600,17,"A","old-refresh","old"]);
});
