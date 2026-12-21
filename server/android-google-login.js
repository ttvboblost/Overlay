"use strict";

const {randomBytes}=require("node:crypto");
const origin="https://bob-lost-studio.onrender.com";
const noncePattern=/^[A-Za-z0-9_-]{43}$/;
const clientPattern=/^[A-Za-z0-9._-]+\.apps\.googleusercontent\.com$/;
const cookie="__Host-bls-android-google";
const options={httpOnly:true,secure:true,sameSite:"strict",path:"/"};
const ttl=5*60*1000;
const capacity=1024;

module.exports=function registerAndroidGoogleLogin(app,{env,cookieValue,verify,authorize,now=Date.now}){
  const outstanding=new Map();
  const clientId=env.GOOGLE_CLIENT_ID||"";
  function guard(req,res,next){
    res.set("Cache-Control","no-store").set("Referrer-Policy","no-referrer");
    if(env.BLS_ANDROID_GOOGLE_NATIVE!=="1"||!clientPattern.test(clientId)||!(env.SESSION_SECRET?.length>=32))return res.sendStatus(404);
    if(!req.secure||req.get("host")!==new URL(origin).host||req.get("origin")!==origin||!req.is("application/json"))return res.sendStatus(403);
    return next();
  }
  app.post("/auth/android-google/start",guard,(req,res)=>{
    const timestamp=now();
    for(const [nonce,expiry] of outstanding){if(expiry<=timestamp)outstanding.delete(nonce);}
    outstanding.delete(cookieValue(req,cookie));
    if(outstanding.size>=capacity)return res.sendStatus(503);
    const nonce=randomBytes(32).toString("base64url");
    outstanding.set(nonce,timestamp+ttl);
    res.cookie(cookie,nonce,{...options,maxAge:ttl});
    return res.json({nonce,clientId});
  });
  app.post("/auth/android-google/exchange",guard,async(req,res)=>{
    const nonce=cookieValue(req,cookie);
    const idToken=req.body?.idToken;
    if(!noncePattern.test(nonce)||typeof idToken!=="string"||idToken.length>12000||!/^[-\w]+\.[-\w]+\.[-\w]+$/.test(idToken))return res.sendStatus(400);
    const expires=outstanding.get(nonce);
    if(!expires||expires<=now()){outstanding.delete(nonce);return res.sendStatus(403);}
    // Consume before awaiting provider verification; there is no concurrent replay.
    outstanding.delete(nonce);
    res.clearCookie(cookie,options);
    try{
      const identity=await verify(idToken,clientId);
      if(!identity?.sub||!identity.email||identity.email_verified!==true||identity.nonce!==nonce)return res.sendStatus(401);
      const result=await authorize(identity,idToken);
      if(!result?.session)return res.sendStatus(401);
      res.cookie(result.cookie,result.session,{httpOnly:true,secure:true,sameSite:"lax",path:"/",maxAge:7*86400000});
      return res.json({authenticated:true});
    }catch{return res.sendStatus(401);}
  });
};
