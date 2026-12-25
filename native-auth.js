"use strict";
const crypto = require("node:crypto");

const {localStore}=require("./native-handoff");
module.exports = function installNativeAuth(app, {cookieValue, readStudioSession, sessionCookie, store=localStore(), secret=process.env.SESSION_SECRET, kickEnabled=()=>false}) {
  const origin = "https://bob-lost-studio.onrender.com";
  const ttl = 15 * 60 * 1000;
  const random = () => crypto.randomBytes(32).toString("base64url");
  const digest = value => crypto.createHash("sha256").update(value).digest("hex");
  const options = {secure:true,httpOnly:true,sameSite:"lax",path:"/"};
  const proof = "__Host-bls-proof";
  const browser = "__Host-bls-browser";
  const keyMaterial = secret?.length >= 32
    ? crypto.createHmac("sha256",secret).update("studio-native-browser-v1:"+origin).digest()
    : crypto.randomBytes(32);
  const consumed = new Map();
  function seal(flow,context="browser") {
    const iv=crypto.randomBytes(12);
    const cipher=crypto.createCipheriv("aes-256-gcm",keyMaterial,iv);
    cipher.setAAD(Buffer.from(context));
    const data=Buffer.concat([cipher.update(JSON.stringify(flow)),cipher.final()]);
    return Buffer.concat([iv,cipher.getAuthTag(),data]).toString("base64url");
  }
  function unseal(value,context="browser") {
    if (!value || value.length>22000) return null;
    try {
      const bytes=Buffer.from(value,"base64url");
      if (bytes.toString("base64url")!==value) return null;
      const decipher=crypto.createDecipheriv("aes-256-gcm",keyMaterial,bytes.subarray(0,12));
      decipher.setAAD(Buffer.from(context));
      decipher.setAuthTag(bytes.subarray(12,28));
      const flow=JSON.parse(Buffer.concat([decipher.update(bytes.subarray(28)),decipher.final()]).toString());
      return flow.expires>Date.now() ? flow : null;
    } catch { return null; }
  }
  function opened(req) {
    const value=cookieValue(req,browser);
    if(consumed.has(value))return null;
    return unseal(value);
  }
  setInterval(()=>{
    for(const [key,row] of consumed)if(row.expires<=Date.now())consumed.delete(key);
  },30000).unref();
  function unavailable(res) {
    res.set("Cache-Control","no-store").status(503).send("Autorização indisponível. Volte ao Studio e tente novamente.");
  }
  const protect=handler=>(req,res)=>handler(req,res).catch(()=>unavailable(res));
  const exchangeProof=(hash,owner)=>digest(JSON.stringify([hash,owner||""]));
  function guard(req,res,next) {
    res.set("Cache-Control","no-store").set("Referrer-Policy","no-referrer");
    if (req.get("host") !== new URL(origin).host || (req.method === "POST" &&
        (req.get("origin") !== origin || !req.is("application/json")))) return res.sendStatus(403);
    return next();
  }
  app.post("/auth/native/start",guard,protect(async(req,res)=>{
    const platform = req.body?.platform;
    if (!["google","youtube","twitch","clips","kick"].includes(platform) || (platform==="kick" && !kickEnabled()))
      return res.sendStatus(400);
    const wantsBroadcast = req.body?.twitchBroadcast === true;
    if (req.body?.twitchBroadcast !== undefined && (platform !== "twitch" || !wantsBroadcast)) return res.sendStatus(400);
    const user = readStudioSession(req);
    if (platform !== "google" && !user) return res.sendStatus(401);
    const key=random(),ref=digest(key),verifier=platform+"."+random();
    const flow={ref,platform,twitchBroadcast:wantsBroadcast,owner:platform==="google"?undefined:user.sub,proof:digest(verifier),expires:Date.now()+ttl};
    if(await store("start",{ref,box:seal(flow,"start:"+ref)})!=="ok")return res.sendStatus(429);
    res.cookie(proof,verifier,{...options,maxAge:ttl+60000});
    res.json({url:origin+"/auth/native/open?id="+key});
  }));
  app.get("/auth/native/open",guard,protect(async(req,res)=>{
    const id = String(req.query.id || "");
    if(!/^[A-Za-z0-9_-]{43}$/.test(id))return res.sendStatus(410);
    const ref=digest(id);
    const flow=unseal(await store("open",{ref}),"start:"+ref);
    if (!flow || flow.ref!==ref) return res.sendStatus(410);
    const binding = seal({...flow,opened:true});
    res.cookie(browser,binding,{...options,maxAge:ttl});
    if (flow.platform === "google") return res.redirect("/auth/google?next=/auth/native/google");
    return res.redirect("/auth/native/continue");
  }));
  app.get("/auth/native/continue",guard,(req,res)=>{
    const flow = opened(req);
    if (!flow?.opened || flow.platform === "google") return res.sendStatus(410);
    const user = readStudioSession(req);
    if (!user || user.sub !== flow.owner) {
      if (flow.retried) return res.status(403).send("Entre com a mesma conta Google usada no aplicativo.");
      const previous=cookieValue(req,browser);
      consumed.set(previous,{expires:flow.expires});
      flow.retried = true;
      const nextBinding=seal(flow);
      res.cookie(browser,nextBinding,{...options,maxAge:flow.expires-Date.now()});
      return res.redirect("/auth/google?next=/auth/native/continue");
    }
    return res.redirect(flow.platform === "clips" ? "/auth/clips" : "/auth/platform/"+flow.platform);
  });
  app.post("/auth/native/exchange",guard,protect(async(req,res)=>{
    const code = String(req.body?.code || "");
    const verifier=cookieValue(req,proof);
    if(!/^[A-Za-z0-9_-]{43}$/.test(code)||!verifier)return res.sendStatus(403);
    const owner=verifier.startsWith("google.")?undefined:readStudioSession(req)?.sub;
    const ticket=digest(code),hash=digest(verifier);
    const item=unseal(await store("exchange",{ticket,proof:exchangeProof(hash,owner)}),"exchange:"+ticket);
    if (!item || hash!==item.proof || item.owner!==owner) return res.sendStatus(403);
    res.clearCookie(proof,options);
    if (item.platform === "google") {
      if (item.result !== "connected" || !item.session) return res.json({platform:"google",result:"cancelled"});
      res.cookie(sessionCookie,item.session,{...options,maxAge:7*86400000});
    }
    return res.json({platform:item.platform,result:item.result});
  }));
  function flowFor(req,platform) {
    const flow = opened(req);
    return flow?.opened && flow.platform === platform ? flow : null;
  }
  async function finish(req,res,platform,result,session) {
    const flow = flowFor(req,platform);
    if (!flow) return false;

    if (platform !== "google" && readStudioSession(req)?.sub !== flow.owner) {
      res.sendStatus(403);
      return true;
    }
    const binding=cookieValue(req,browser);
    const code=random(),ticket=digest(code);
    const box=seal({...flow,session,result,expires:Date.now()+60000},"exchange:"+ticket);
    try {
      const saved=await store("finish",{ref:flow.ref,ticket,proof:exchangeProof(flow.proof,flow.owner),box});
      if(saved!=="ok"){res.sendStatus(410);return true;}
    }catch{unavailable(res);return true;}
    consumed.set(binding,{expires:flow.expires});
    res.clearCookie(browser,options);
    const link = "com.boblost.studio://oauth/callback#"+code;
    res.set("Cache-Control","no-store").set("Referrer-Policy","no-referrer").type("html").send(
      '<meta name="viewport" content="width=device-width,initial-scale=1"><title>Bob Lost Studio</title>'+
      '<body style="background:#091422;color:white;font:18px system-ui;padding:32px"><h2>Bob Lost Studio</h2>'+
      '<a style="color:#ffd568" href="'+link+'">Voltar ao aplicativo</a><script>location.replace("'+link+'")</script>');
    return true;
  }
  return {finish,flowFor};
};
