"use strict";
const crypto = require("node:crypto");

// Keep the single-use start and exchange codes local. Seal the longer consent phase.
module.exports = function installNativeAuth(app, {cookieValue, readStudioSession, sessionCookie, secret=process.env.SESSION_SECRET}) {
  const origin = "https://bob-lost-studio.onrender.com";
  const ttl = 15 * 60 * 1000;
  const pending = new Map();
  const codes = new Map();
  const random = () => crypto.randomBytes(32).toString("base64url");
  const digest = value => crypto.createHash("sha256").update(value).digest("hex");
  const options = {secure:true,httpOnly:true,sameSite:"lax",path:"/"};
  const proof = "__Host-bls-proof";
  const browser = "__Host-bls-browser";
  const keyMaterial = secret?.length >= 32
    ? crypto.createHmac("sha256",secret).update("studio-native-browser-v1:"+origin).digest()
    : crypto.randomBytes(32);
  const consumed = new Map();
  function seal(flow) {
    const iv=crypto.randomBytes(12);
    const cipher=crypto.createCipheriv("aes-256-gcm",keyMaterial,iv);
    const data=Buffer.concat([cipher.update(JSON.stringify(flow)),cipher.final()]);
    return Buffer.concat([iv,cipher.getAuthTag(),data]).toString("base64url");
  }
  function opened(req) {
    const value=cookieValue(req,browser);
    if (!value || value.length>2048 || get(consumed,value)) return null;
    const current=get(pending,value);
    if (current?.opened) return current;
    try {
      const bytes=Buffer.from(value,"base64url");
      if (bytes.toString("base64url")!==value) return null;
      const decipher=crypto.createDecipheriv("aes-256-gcm",keyMaterial,bytes.subarray(0,12));
      decipher.setAuthTag(bytes.subarray(12,28));
      const flow=JSON.parse(Buffer.concat([decipher.update(bytes.subarray(28)),decipher.final()]).toString());
      return flow.opened && flow.expires>Date.now() ? flow : null;
    } catch { return null; }
  }
  function get(map,key) {
    const item = map.get(key);
    if (item && item.expires > Date.now()) return item;
    map.delete(key);
  }
  setInterval(() => {
    for (const map of [pending,codes,consumed]) for (const key of map.keys()) get(map,key);
  },30000).unref();
  function guard(req,res,next) {
    res.set("Cache-Control","no-store").set("Referrer-Policy","no-referrer");
    if (req.get("host") !== new URL(origin).host || (req.method === "POST" &&
        (req.get("origin") !== origin || !req.is("application/json")))) return res.sendStatus(403);
    next();
  }
  app.post("/auth/native/start",guard,(req,res)=>{
    const platform = req.body?.platform;
    if (!["google","youtube","twitch","clips"].includes(platform)) return res.sendStatus(400);
    const user = readStudioSession(req);
    if (platform !== "google" && !user) return res.sendStatus(401);
    if (pending.size + codes.size >= 1000) return res.sendStatus(429);
    const key = random(), verifier = random();
    pending.set(key,{platform,owner:user?.sub,proof:digest(verifier),expires:Date.now()+ttl});
    res.cookie(proof,verifier,{...options,maxAge:ttl});
    res.json({url:origin+"/auth/native/open?id="+key});
  });
  app.get("/auth/native/open",guard,(req,res)=>{
    const id = String(req.query.id || "");
    const flow = get(pending,id);
    if (!flow || flow.opened) return res.sendStatus(410);
    pending.delete(id);
    const binding = seal({...flow,opened:true});
    pending.set(binding,{...flow,opened:true});
    res.cookie(browser,binding,{...options,maxAge:ttl});
    if (flow.platform === "google") return res.redirect("/auth/google?next=/auth/native/google");
    return res.redirect("/auth/native/continue");
  });
  app.get("/auth/native/continue",guard,(req,res)=>{
    const flow = opened(req);
    if (!flow?.opened || flow.platform === "google") return res.sendStatus(410);
    const user = readStudioSession(req);
    if (!user || user.sub !== flow.owner) {
      if (flow.retried) return res.status(403).send("Entre com a mesma conta Google usada no aplicativo.");
      const previous=cookieValue(req,browser);
      pending.delete(previous);
      consumed.set(previous,{expires:flow.expires});
      flow.retried = true;
      const nextBinding=seal(flow);
      pending.set(nextBinding,flow);
      res.cookie(browser,nextBinding,{...options,maxAge:flow.expires-Date.now()});
      return res.redirect("/auth/google?next=/auth/native/continue");
    }
    return res.redirect(flow.platform === "clips" ? "/auth/clips" : "/auth/platform/"+flow.platform);
  });
  app.post("/auth/native/exchange",guard,(req,res)=>{
    const code = String(req.body?.code || "");
    const item = get(codes,code);
    if (!item || digest(cookieValue(req,proof)) !== item.proof) return res.sendStatus(403);
    if (item.platform !== "google" && readStudioSession(req)?.sub !== item.owner) return res.sendStatus(403);
    codes.delete(code);
    res.clearCookie(proof,options);
    if (item.platform === "google") {
      if (item.result !== "connected" || !item.session) return res.json({platform:"google",result:"cancelled"});
      res.cookie(sessionCookie,item.session,{...options,maxAge:7*86400000});
    }
    return res.json({platform:item.platform,result:item.result});
  });
  function flowFor(req,platform) {
    const flow = opened(req);
    return flow?.opened && flow.platform === platform ? flow : null;
  }
  function finish(req,res,platform,result,session) {
    const flow = flowFor(req,platform);
    if (!flow) return false;

    if (platform !== "google" && readStudioSession(req)?.sub !== flow.owner) {
      res.sendStatus(403);
      return true;
    }
    const binding=cookieValue(req,browser);
    pending.delete(binding);
    consumed.set(binding,{expires:flow.expires});
    res.clearCookie(browser,options);
    const code = random();
    codes.set(code,{...flow,session,result,expires:Date.now()+60000});
    const link = "com.boblost.studio://oauth/callback#"+code;
    res.set("Cache-Control","no-store").set("Referrer-Policy","no-referrer").type("html").send(
      '<meta name="viewport" content="width=device-width,initial-scale=1"><title>Bob Lost Studio</title>'+
      '<body style="background:#091422;color:white;font:18px system-ui;padding:32px"><h2>Bob Lost Studio</h2>'+
      '<a style="color:#ffd568" href="'+link+'">Voltar ao aplicativo</a><script>location.replace("'+link+'")</script>');
    return true;
  }
  return {finish,flowFor};
};
