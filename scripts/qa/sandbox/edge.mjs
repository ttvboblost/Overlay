import assert from "node:assert/strict";
const local="http://127.0.0.1:54321/functions/v1/";
async function request(name,body){
 return fetch(local+name,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body),redirect:"error",signal:AbortSignal.timeout(30000)});
}
const sync=await request("studio-sync-staging",{action:"validate-session",sessionToken:crypto.randomUUID()});
assert.equal(sync.status,401);
assert.equal((await sync.json()).error,"session_invalid");
const handoff=await request("studio-native-handoff",{});
assert.equal(handoff.status,403);
console.log("Local database lookup rejected an unknown session and native handoff rejected an unsigned request");
import {readFileSync} from "node:fs";
import handoffClient from "../../../native-handoff.js";
const store=handoffClient.remoteStore(readFileSync("temp-key.der").toString("base64"),(_unused,options)=>
 fetch(local+"studio-native-handoff",options));
await handoffClient.check(store);
console.log("Signed local Android handoff, single use and replay rejection verified");
