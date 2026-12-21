import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import {readFileSync,readdirSync} from "node:fs";
const read=path=>readFileSync(new URL("../"+path,import.meta.url),"utf8");
const server=read("server.js");
test("Studio and Edge logs omit raw exceptions, storage keys, URLs and scene IDs",()=>{
 const browser=readdirSync(new URL("../public/",import.meta.url)).filter(x=>/\.(js|html)$/.test(x)).map(x=>"public/"+x);
 for(const path of ["server.js","native-auth.js","native-handoff.js",...browser,
   "supabase/functions/studio-sync-v2/index.ts","supabase/functions/studio-sync-staging/index.ts"]){
  for(const log of read(path).match(/console\.(?:log|info|warn|error)\([^;\n]+/g)||[]){
   assert.doesNotMatch(log.replace(/"[^"]*"/g,""),/,(?:\s*)(?:error\b|err\b|failure\b|message\b|saveError\b|key\b|nextSceneId\b|layer\b|name\b|token\b|req\b|raw\b|e\b)/,path);
  }
 }
});
test("Clips telemetry omits user and clip identifiers, provider bodies and database details",()=>{
 for(const file of ["index.ts","twitch.ts"]){
  for(const log of read("services/clips-api/src/"+file).match(/console\.\w+\([^;\n]+/g)||[]){
   assert.doesNotMatch(log,/userId|clipId|apiUserId|twitchMessage|rateLimit|\.code\b|,\s*(?:error|failure)\b|keyPresent|keyFormatValid/);
  }
 }
});
test("sync failure does not propagate the database response into errors",async()=>{
 const source=server.slice(server.indexOf("async function callSyncFunction("),server.indexOf("async function loadPersistentState("));
 const call=vm.runInNewContext(source+";callSyncFunction",{liveQA:null,SUPABASE_SYNC_URL:"mock",AbortSignal,
  fetch:async()=>({ok:false,status:503,text:async()=>"PRIVATE_MARKER"})});
 await assert.rejects(call({action:"list-connections"},"fake"),e=>e.message.includes("503")&&!e.message.includes("PRIVATE_MARKER"));
});
