import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {createRequire} from "node:module";
import {readFile,rm} from "node:fs/promises";
import path from "node:path";
const require=createRequire(import.meta.url);
const {config,mountPrivateUpdate,verifiedFile}=require("../server/android-private-update.js");
const host="bob-lost-studio.onrender.com", origin="https://"+host;
const data=Buffer.from("release fixture only");
const hash=v=>createHash("sha256").update(v).digest("hex");
const storage="https://wxhmdvbsktdtdtzeweru.supabase.co/storage/v1/object/sign/studio-android-private/1.0.6-7/BOB-LOST-STUDIO.apk?token=fixture_token_only123";
const sub="123456789012345678901";
const env={RENDER_EXTERNAL_URL:origin,BLS_STUDIO_ANDROID_PRIVATE_VERIFIED:"1",BLS_STUDIO_ANDROID_PRIVATE_VERSION:"1.0.6",
 BLS_STUDIO_ANDROID_PRIVATE_BUILD:"7",BLS_STUDIO_ANDROID_PRIVATE_SIZE:String(data.length),BLS_STUDIO_ANDROID_PRIVATE_APK_SHA256:hash(data),
 BLS_STUDIO_ANDROID_PRIVATE_SIGNER_SHA256:"98a23f3e472615204e72bc5d08c0132189a2534a1cd922a2564a3d1692affc60",BLS_STUDIO_ANDROID_PRIVATE_SUBJECT:sub,
 BLS_STUDIO_ANDROID_PRIVATE_STORAGE_URL:storage};
test("private Android config is opt-in, production-pinned, exact-path, and never returns storage token",()=>{
 const release=config(env);
 assert.deepEqual(release.metadata,{applicationId:"com.boblost.studio",build:7,version:"1.0.6",private:true,url:origin+"/android-update"});
 assert.doesNotMatch(JSON.stringify(release.metadata),/storage|token|SHA/);
 assert.equal(config({...env,STUDIO_STAGING:"true"}),null);
 assert.equal(config({...env,BLS_STUDIO_ANDROID_PRIVATE_SIGNER_SHA256:"a".repeat(64)}),null);
 assert.equal(config({...env,BLS_STUDIO_ANDROID_PRIVATE_VERIFIED:"0"}),null);
 for(const candidate of [storage.replace("co/storage","co.evil.test/storage"),storage.replace("/sign/","/public/"),
   storage.replace("1.0.6-7","1.0.5-6"),storage+"&extra=bad",storage+"#extra"])
   assert.equal(config({...env,BLS_STUDIO_ANDROID_PRIVATE_STORAGE_URL:candidate}),null);
});
function reply(){
 return {statusCode:200,headers:{},set(headers){Object.assign(this.headers,headers);return this;},
 status(n){this.statusCode=n;return this;},sendStatus(n){return this.status(n).end();},end(){return this;},
 type(){return this;},send(value){this.body=value;return this;},json(value){this.body=value;return this;},
 redirect(n,url){this.statusCode=n;this.headers.location=url;return this;}};
}
test("notice and download fail closed for anonymous, wrong-account, and revoked users",async()=>{
 const routes=new Map();let blobRequests=0;
 const main=mountPrivateUpdate({get:(p,fn)=>routes.set(p,fn)},{
  env,readSession:req=>req.user,validateSession:async sid=>({valid:sid!=="revoked",role:sid==="viewer"?"user":"owner"}),
  fetchImpl:()=>{blobRequests++;throw Error("not allowed");}
 });
 const req=(user,secure=true)=>({secure,user,get:()=>host});
 const get=(p,user)=>routes.get(p)(req(user),reply());
 const download="/android-update/BOB-LOST-STUDIO.apk";
 const owner={sub,sid:"owner"};
 assert.equal((await main.notice(req(null),reply())).statusCode,204);
 assert.equal((await main.notice(req(owner,false),reply())).statusCode,204);
 assert.equal((await main.notice(req(owner),reply())).body.private,true);
 assert.equal((await get("/android-update",null)).headers.location,"/auth/google?next=%2Fandroid-update");
 for(const user of [null,{sub:"2222222222222",sid:"owner"},{sub,sid:"revoked"},{sub,sid:"viewer"}])
  assert.equal((await get(download,user)).statusCode,404);
 assert.equal(blobRequests,0);
});
test("proxy rejects wrong bytes, retries safely, and only caches verified content",async()=>{
 let reads=0;
 const get=verifiedFile(config(env),async (url,options)=>{
   assert.equal(url,storage);assert.equal(options.redirect,"error");
   const bytes=reads++===0?Buffer.alloc(data.length,65):data;
   return new Response(bytes,{headers:{"content-length":String(bytes.length)}});
 });
 await assert.rejects(get(),/artifact_digest/);
 const [file,same]=await Promise.all([get(),get()]);
 try { assert.equal(file,same);assert.deepEqual(await readFile(file),data);assert.equal(reads,2); }
 finally { await rm(path.dirname(file),{recursive:true,force:true}); }
});
