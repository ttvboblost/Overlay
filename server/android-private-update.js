"use strict";
const {mkdtemp,rm}=require("node:fs/promises");
const {createWriteStream}=require("node:fs");
const {createHash}=require("node:crypto");
const {Readable,Transform}=require("node:stream");
const {pipeline}=require("node:stream/promises");
const path=require("node:path");
const os=require("node:os");

const ORIGIN="https://bob-lost-studio.onrender.com";
const PACKAGE="com.boblost.studio";
const LANDING="/android-update";
const DOWNLOAD="/android-update/BOB-LOST-STUDIO.apk";
const FILE="BOB-LOST-STUDIO.apk";
const STORAGE_HOST="wxhmdvbsktdtdtzeweru.supabase.co";
const DIGEST=/^[a-f0-9]{64}$/i;
const MAX_SIZE=50_000_000;
const OFFICIAL_SIGNER="98a23f3e472615204e72bc5d08c0132189a2534a1cd922a2564a3d1692affc60";

function config(env) {
 if(env.BLS_STUDIO_ANDROID_PRIVATE_VERIFIED!=="1" || env.RENDER_EXTERNAL_URL!==ORIGIN ||
    env.STUDIO_STAGING==="true" || env.BLS_QA_AUTH_MODE) return null;
 const version=env.BLS_STUDIO_ANDROID_PRIVATE_VERSION || "";
 const rawBuild=env.BLS_STUDIO_ANDROID_PRIVATE_BUILD || "", build=Number(rawBuild);
 const rawSize=env.BLS_STUDIO_ANDROID_PRIVATE_SIZE || "", size=Number(rawSize);
 const signer=env.BLS_STUDIO_ANDROID_PRIVATE_SIGNER_SHA256 || "", digest=env.BLS_STUDIO_ANDROID_PRIVATE_APK_SHA256 || "";
 const subject=env.BLS_STUDIO_ANDROID_PRIVATE_SUBJECT || "";
 if (!/^\d+\.\d+\.\d+$/.test(version) || version.length>24 || !/^\d{1,10}$/.test(rawBuild) || build<1 || build>2100000000 ||
   !/^\d{1,8}$/.test(rawSize) || size<1 || size>MAX_SIZE || signer.toLowerCase()!==OFFICIAL_SIGNER || !DIGEST.test(digest) || !/^\d{10,35}$/.test(subject)) return null;
 let storage;
 try { storage=new URL(env.BLS_STUDIO_ANDROID_PRIVATE_STORAGE_URL); } catch { return null; }
 // This secret grants read access only to this immutable release object. Never redirect to it.
 const object="/storage/v1/object/sign/studio-android-private/"+version+"-"+build+"/"+FILE;
 if (storage.protocol!=="https:" || storage.hostname!==STORAGE_HOST || storage.port || storage.username ||
   storage.password || storage.hash || storage.pathname!==object || storage.searchParams.size!==1 ||
   !(storage.searchParams.get("token") || "").match(/^[A-Za-z0-9_.-]{10,3000}$/)) return null;
 return {subject,version,build,signer:signer.toLowerCase(),digest:digest.toLowerCase(),size,storageUrl:storage.href,
   metadata:{applicationId:PACKAGE,version,build,private:true,url:ORIGIN+LANDING}};
}
function verifiedFile(release,fetchImpl) {
 let pending;
 return () => (pending ||= (async()=>{
  const dir=await mkdtemp(path.join(os.tmpdir(),"studio-private-update-"));
  try {
   const file=path.join(dir,FILE);
   const response=await fetchImpl(release.storageUrl,{redirect:"error",headers:{"Accept-Encoding":"identity"},signal:AbortSignal.timeout(75_000)});
   const length=response.headers.get("content-length");
   if(!response.ok || !response.body || (length!==null && Number(length)!==release.size)) throw Error("artifact_size");
   let size=0;
   const hash=createHash("sha256");
   await pipeline(Readable.fromWeb(response.body),new Transform({transform(chunk,_encoding,callback){
    size+=chunk.length;
    if(size>release.size){callback(Error("artifact_size"));return;}
    hash.update(chunk);callback(null,chunk);
   }}),createWriteStream(file,{flags:"wx",mode:0o600}));
   if(size!==release.size || hash.digest("hex")!==release.digest) throw Error("artifact_digest");
   return file;
  } catch(error) {
   await rm(dir,{recursive:true,force:true}).catch(()=>{});
   throw error;
  }
 })().catch(error=>{pending=null;throw error;}));
}
function mountPrivateUpdate(app,{env,readSession,validateSession,fetchImpl=fetch}) {
 const release=config(env);
 const localFile=release ? verifiedFile(release,fetchImpl) : null;
 const safe=(req,res)=>{
   res.set({"Cache-Control":"private, no-store","Referrer-Policy":"no-referrer","X-Content-Type-Options":"nosniff"});
   return Boolean(release && req.secure && req.get("host")===new URL(ORIGIN).host);
 };
 const eligible=async req=>{
   try {
     const user=readSession(req);
     if(String(user?.sub)!==release.subject || !user.sid) return false;
     const result=await validateSession(user.sid);
     return result?.valid===true && result?.role==="owner";
   }
   catch { return false; }
 };
 app.get(LANDING,async(req,res)=>{
   if(!safe(req,res))return res.sendStatus(404);
   if(!readSession(req))return res.redirect(302,"/auth/google?next="+encodeURIComponent(LANDING));
   if(!(await eligible(req)))return res.sendStatus(404);
   res.type("html").send('<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'+
    '<title>Atualização privada do Studio</title><h1>Bob Lost Studio '+release.version+'</h1>'+
    '<p>Baixe o APK e abra o arquivo em Downloads para confirmar a atualização no Android.</p>'+
    '<p><a href="'+DOWNLOAD+'">Baixar atualização assinada</a></p></html>');
 });
 app.get(DOWNLOAD,async(req,res)=>{
   if(!safe(req,res)||!(await eligible(req)))return res.sendStatus(404);
   let file;
   try { file=await localFile(); } catch { return res.status(503).type("text").send("A atualização está indisponível no momento."); }
   // Storage downloads can take time; recheck session before the first APK byte.
   if(!(await eligible(req)))return res.sendStatus(404);
   res.attachment(FILE).type("application/vnd.android.package-archive");
   res.sendFile(file,{cacheControl:false,dotfiles:"deny",acceptRanges:true,lastModified:false},error=>{
    if(error&&!res.headersSent)res.status(503).end();
    else if(error&&!res.writableEnded)res.destroy();
   });
 });
 const offer=async(req,res)=>{
   if(!safe(req,res)||!(await eligible(req)))return false;
   res.json(release.metadata);
   return true;
 };
 return {enabled:Boolean(release),offer,async notice(req,res){
   if(!(await offer(req,res)))return res.status(204).end();
   return res;
 }};
}
module.exports={config,mountPrivateUpdate,verifiedFile};
