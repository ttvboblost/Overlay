"use strict";
const crypto=require("node:crypto");
const endpoint="https://wxhmdvbsktdtdtzeweru.supabase.co/functions/v1/studio-native-handoff";

function remoteStore(privateKey, transport=fetch, target=endpoint) {
  const key=crypto.createPrivateKey({key:Buffer.from(privateKey,"base64"),format:"der",type:"pkcs8"});
  return async (op,{ref=null,ticket=null,proof=null,box=null})=>{
    const body=JSON.stringify({op,ref,ticket,proof,box,time:Date.now()});
    const signature=crypto.sign(null,Buffer.from(body),key).toString("base64");
    const response=await transport(target,{method:"POST",redirect:"error",cache:"no-store",
      headers:{"Content-Type":"application/json","x-studio-signature":signature},body,signal:AbortSignal.timeout(8000)});
    if(!response.ok)throw new Error("Handoff unavailable ("+response.status+")");
    const {result}=await response.json();
    if(result!==null && typeof result!=="string")throw new Error("Invalid handoff response");
    return result;
  };
}

// Development and tests only. Production uses the signed Edge Function.
function localStore() {
  const rows=new Map();
  return async (op,{ref,ticket,proof,box})=>{
    const now=Date.now();
    for(const [key,row] of rows)if(row.expires<=now)rows.delete(key);
    const row=rows.get(ref);
    if(op==="start"&&!row&&rows.size<1000){
      rows.set(ref,{stage:"start",box,expires:now+900000});
      return "ok";
    }
    if(op==="open"&&row?.stage==="start"){
      rows.set(ref,{stage:"opened",expires:row.expires});
      return row.box;
    }
    if(op==="finish"&&row?.stage==="opened"){
      rows.set(ref,{stage:"ready",ticket,proof,box,expires:now+60000});
      return "ok";
    }
    if(op==="exchange"){
      for(const [key,item] of rows){
        if(item.stage==="ready"&&item.ticket===ticket&&item.proof===proof){
          rows.delete(key);
          return item.box;
        }
      }
    }
    return null;
  };
}
module.exports={localStore,remoteStore};

// Run once per server boot, with random, non-session data and no public route.
module.exports.check=async function check(store){
  const nonce=()=>crypto.randomBytes(32).toString("hex");
  const ref=nonce(),ticket=nonce(),proof=nonce(),box=nonce();
  if(await store("start",{ref,box})!=="ok"||
     await store("open",{ref})!==box||
     await store("finish",{ref,ticket,proof,box})!=="ok"||
     await store("exchange",{ticket,proof})!==box||
     await store("exchange",{ticket,proof})!==null)throw new Error("Handoff verification failed");
};
