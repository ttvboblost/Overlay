import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { once } from "node:events";
import express from "express";
import kick from "../server/kick-deck.js";

const {installKickDeck,CALLBACK,WEBHOOK}=kick;
const fixtureOrigin="http://fixture.invalid";
const {publicKey, privateKey}=crypto.generateKeyPairSync("rsa",{modulusLength:2048});
const pem=publicKey.export({type:"spki",format:"pem"});
const j=(body,status=200)=>Response.json(body,{status});
const uid=1337;
const mainUser={sub:"studio-one",sid:"session-one"};
const otherUser={sub:"studio-two",sid:"session-two"};
const cookieValue=(req,name)=>req.get("cookie")?.split("; ").find(f=>f.startsWith(name+"="))?.slice(name.length+1)||"";
async function harness({configured=true}={}) {
  const app=express(), rows=new Map(), calls=[], notices=[];
  app.use((req,res,next)=>{req.headers.host="fixture.invalid";next();});
  app.use("/api/kick/repair-chat",express.json());
  let time=Date.parse("2026-12-23T05:05:00Z"), seenVerifier, lastUid, live=true, broadcastId="kick-live-1", startedAt=new Date(time-60000).toISOString(), subscriptionExists=false, hideSubscription=false;
  const k=installKickDeck(app,{
    origin:fixtureOrigin,
    env:{SESSION_SECRET:"protected-fixture-session-secret-00000",STUDIO_KICK_DECK:configured?"1":"0",
      KICK_CLIENT_ID:"kick-client",KICK_CLIENT_SECRET:"server-only-key"},
    readSession:req=>req.get("x-qa-user")==="one"?mainUser:req.get("x-qa-user")==="two"?otherUser:null,
    cookieValue,nativeBinding:()=>"",
    finish:(res,platform,result,reason)=>{notices.push({platform,result});return res.json({platform,result,reason});},
    listConnections:async user=>rows.get(user.sub)||[],
    saveConnection:async(user,id,label,accountId,ciphertext)=>{
      assert.equal(accountId,String(uid));const row={id:id||"saved",label,kind:"other",secret_ciphertext:ciphertext};
      rows.set(user.sub,[row]);return {id:row.id};
    },
    deleteConnection:async user=>rows.delete(user.sub),
    encrypt:s=>Buffer.from(s).toString("base64"),
    decrypt:s=>Buffer.from(s,"base64").toString(),
    channelUuid:(provider,id)=>provider+"-"+id,
    now:()=>time,
    fetchImpl:async(raw,config)=>{
      const u=new URL(raw);
      calls.push({url:u.pathname,method:config.method||"GET"});
      if(u.pathname==="/oauth/token"){
        assert.equal(config.body.get("client_secret"),"server-only-key");
        if(config.body.get("grant_type")==="authorization_code"){
          assert.equal(config.body.get("redirect_uri"),fixtureOrigin+CALLBACK);
          seenVerifier=config.body.get("code_verifier");
          return j({access_token:"access-secret",refresh_token:"rotating-secret",expires_in:60});
        }
        if(config.body.get("grant_type")==="refresh_token"){assert.equal(config.body.get("refresh_token"),"rotating-secret");return j({access_token:"access-secret",refresh_token:"rotating-secret",expires_in:3600});}
        assert.equal(config.body.get("grant_type"),"client_credentials");
        return j({access_token:"app-token",expires_in:3600});
      }
      if(u.pathname==="/public/v1/users")return j({data:[{user_id:uid}]});
      if(u.pathname==="/public/v1/channels")return j({data:u.searchParams.get("slug")==="outro"?[{broadcaster_user_id:9090,slug:"outro"}]:[{broadcaster_user_id:uid,slug:"boblost"}]});
      if(u.pathname==="/public/v1/users/livestreams"){
        lastUid=u.searchParams.get("user_id");assert.equal(config.headers.Authorization,"Bearer app-token");
        return j({data:live?[{broadcaster_user:{id:uid},id:broadcastId,started_at:startedAt,title:"Live de teste"}]:[]});
      }
      if(u.pathname==="/public/v1/events/subscriptions"){
        if(config.method==="DELETE"){
          assert.equal(u.searchParams.get("id"),"subscription1");
          assert(["Bearer app-token","Bearer access-secret"].includes(config.headers.Authorization));subscriptionExists=false;
          return new Response(null,{status:204});
        }
        if(config.method!=="POST")return j({data:subscriptionExists&&!hideSubscription?[{id:"subscription1",event:"chat.message.sent",method:"webhook",version:1,broadcaster_user_id:uid}]:[]});
        assert.deepEqual(JSON.parse(config.body),{method:"webhook",events:[{name:"chat.message.sent",version:1}]});
        subscriptionExists=true;return j({data:[{name:"chat.message.sent",version:1,subscription_id:"subscription1"}]});
      }
      if(u.pathname==="/public/v1/chat"){assert.equal(config.headers.Authorization,"Bearer access-secret");assert.deepEqual(JSON.parse(config.body),{broadcaster_user_id:uid,content:"Olá",type:"user"});return j({data:{is_sent:true,message_id:"chat-new"}});}
      if(u.pathname==="/public/v1/chat/chat-1"){assert.equal(config.method,"DELETE");assert.equal(config.headers.Authorization,"Bearer access-secret");return new Response(null,{status:204});}
      if(u.pathname==="/public/v1/moderation/bans"){const body=JSON.parse(config.body);assert.equal(body.broadcaster_user_id,uid);assert.equal(body.user_id,42);if(config.method==="POST"&&body.duration!==undefined)assert.equal(body.duration,10);return j({data:{}});}
      if(u.pathname==="/public/v1/public-key")return j({data:{public_key:pem}});
      if(u.pathname==="/oauth/revoke"){
        assert.equal(config.body.get("token"),"rotating-secret");
        return new Response(null,{status:200});
      }
      throw Error("Unexpected "+u.href);
    }
  });
  const server=app.listen(0,"127.0.0.1");
  await once(server,"listening");
  const call=(url,o={})=>fetch("http://127.0.0.1:"+server.address().port+url,{...o,redirect:"manual",
    headers:{host:"fixture.invalid","x-qa-user":"one",...o.headers}});
  const close=()=>{server.closeAllConnections();server.close();};
  const login=async()=>{
    const begin=await call("/auth/platform/kick",{headers:{"x-qa-user":"one"}});
    assert.equal(begin.status,302);
    const oauth=new URL(begin.headers.get("location"));
    assert.equal(oauth.origin,"https://id.kick.com");
    assert.equal(oauth.searchParams.get("scope"),"user:read channel:read events:subscribe chat:write moderation:ban moderation:chat_message:manage");
    assert.equal(oauth.searchParams.get("code_challenge_method"),"S256");
    const cookie=begin.headers.get("set-cookie").split(";")[0];
    const stolen=await call(CALLBACK+"?code=code&state="+oauth.searchParams.get("state"),{headers:{cookie,"x-qa-user":"two"}});
    assert.equal(stolen.status,400);
    const wrong=await call(CALLBACK+"?code=code&state=wrong",{headers:{cookie}});
    assert.equal(wrong.status,400);
    const result=await call(CALLBACK+"?code=code&state="+oauth.searchParams.get("state"),{headers:{cookie}});
    assert.equal((await result.json()).result,"connected");
    assert.equal(oauth.searchParams.get("code_challenge"),crypto.createHash("sha256").update(seenVerifier).digest("base64url"));
  };
  const event=(id,body,t=time)=>{
    const ts=new Date(t).toISOString();
    const signature=crypto.sign("RSA-SHA256",Buffer.from(id+"."+ts+"."+body),privateKey).toString("base64");
    return {"content-type":"application/json","kick-event-message-id":id,"kick-event-message-timestamp":ts,
      "kick-event-type":"chat.message.sent","kick-event-version":"1","kick-event-signature":signature};
  };
  return {call,close,login,event,k,rows,calls,notices,dropSubscription:()=>{subscriptionExists=false;},hideSubscription:()=>{hideSubscription=true;},getTime:()=>time,advance:ms=>{time+=ms;},offline:()=>{live=false;},newLive:()=>{live=true;broadcastId="kick-live-2";startedAt=new Date(time).toISOString();},lastUid:()=>lastUid};
}
test("Kick is off without explicit configuration",async()=>{
  const h=await harness({configured:false});
  try {
    assert.equal((await h.call("/auth/platform/kick")).status,404);
    assert.deepEqual(await (await h.call("/api/kick/status")).json(),{configured:false});
    assert.equal(h.calls.length,0);
  }finally{h.close();}
});
test("Kick PKCE, authenticated binding, exact live lookup and only-same-origin disconnect",async()=>{
  const h=await harness();
  try{
    assert.equal((await h.call("/api/kick/status",{headers:{"x-qa-user":"none"}})).status,401);
    await h.login();
    const original=(h.rows.get(mainUser.sub)||[])[0];
    h.rows.set(otherUser.sub,[original]); // copied custody must not make another account the owner
    assert.equal(h.k.channel(otherUser,[original]),null);
    const row=h.k.channel(mainUser,[original]);assert.equal(row.login,"boblost");assert.equal(row.readOnly,false);assert.equal(row.chatWrite,true);
    await assert.rejects(h.k.send(otherUser,row.id,"Olá",{get:key=>key==="host"?"fixture.invalid":fixtureOrigin}),/não pertence/);
    assert.deepEqual(await h.k.send(mainUser,row.id,"Olá",{get:key=>key==="host"?"fixture.invalid":fixtureOrigin}),{sent:true});
    h.advance(35000);assert.deepEqual(await h.k.send(mainUser,row.id,"Olá",{get:key=>key==="host"?"fixture.invalid":fixtureOrigin}),{sent:true});
    const status=await (await h.call("/api/kick/status")).json();
    assert.deepEqual(status,{configured:true,connected:true,channel:"boblost",chatWrite:true,modBan:true,modDelete:true});
    const check=await (await h.call("/api/kick/status?check=1")).json();
    assert.equal(check.subscription,"confirmed");assert.equal(check.lastDelivery,null);
    assert.equal((await h.k.live(row)).status,"live");
    assert.equal(h.lastUid(),String(uid));
    h.offline();h.advance(21000);
    assert.equal((await h.k.live(row)).status,"offline");
    assert.equal((await h.call("/api/kick/connection",{method:"DELETE",headers:{origin:"https://other.invalid"}})).status,403);
    assert.equal((await h.call("/api/kick/connection",{method:"DELETE",headers:{origin:fixtureOrigin}})).status,204);
    assert.equal((await (await h.call("/api/kick/status")).json()).connected,false);
  }finally{h.close();}
});
test("Kick webhook uses exact signed bytes, deduplicates, expires and keeps only bounded display data",async()=>{
  const h=await harness();
  try {
    const body=JSON.stringify({broadcaster:{user_id:uid},sender:{username:"chat-user",user_id:1,profile_picture:"https://private.invalid"},message_id:"chat-1",content:"Olá <img src=bad>"});
    const ok=h.event("evt-1",body);
    const post=(headers,data=body)=>h.call(WEBHOOK,{method:"POST",headers,body:data});
    assert.equal((await post(ok,body+" ")).status,401);
    assert.equal((await post(h.event("stale",body,h.getTime()-300001))).status,400);
    assert.equal((await post(ok)).status,204);
    assert.equal((await post(ok)).status,204);
    assert.equal((await post(h.event("evt-new",body))).status,204);
    assert.equal(h.k.messages(uid).length,1);
    assert.equal(h.k.messages(uid)[0].content,"Olá <img src=bad>");
    assert.equal(h.k.messages(uid)[0].author_name,"chat-user");
    assert.equal(JSON.stringify(h.k.messages(uid)).includes("private.invalid"),false);
    assert.equal(h.k.messages("999").length,0);
    h.advance(900001);
    assert.equal(h.k.messages(uid).length,0);
    await h.login();
    const own=h.k.channel(mainUser,h.rows.get(mainUser.sub));
    const req={get:key=>key==="host"?"fixture.invalid":fixtureOrigin};
    assert.deepEqual(await h.k.resolveChannel(mainUser,"https://kick.com/boblost"),{id:String(uid),login:"boblost",name:"boblost"});
    assert.deepEqual(await h.k.resolveChannel(mainUser,"@outro"),{id:"9090",login:"outro",name:"outro"});
    assert.deepEqual(await h.k.moderate(mainUser,own.id,"42","timeout",600,"Motivo",req),{ok:true});
    assert.deepEqual(await h.k.moderate(mainUser,own.id,"42","ban",600,"Motivo",req),{ok:true});
    assert.deepEqual(await h.k.moderate(mainUser,own.id,"42","unban",600,"Motivo",req),{ok:true});
    await assert.rejects(h.k.removeChat(mainUser,own.id,"chat-1",req),/histórico/);
    assert.equal((await post(h.event("evt-last",body))).status,204);
    assert.deepEqual(await h.k.removeChat(mainUser,own.id,"chat-1",req),{deleted:true});
    assert.equal(h.k.messages(uid).length,0);
  }finally{h.close();}
});

test("Kick repairs a missing or stale subscription only for its authenticated owner",async()=>{
  const h=await harness();
  try{
    await h.login();h.dropSubscription();
    const opts={method:"POST",headers:{origin:fixtureOrigin,"content-type":"application/json"},body:JSON.stringify({rebuild:false})};
    assert.equal((await h.call("/api/kick/repair-chat",{...opts,headers:{...opts.headers,"x-qa-user":"two"}})).status,409);
    assert.equal((await h.call("/api/kick/repair-chat",{...opts,headers:{...opts.headers,origin:"https://other.invalid"}})).status,403);
    assert.deepEqual(await (await h.call("/api/kick/repair-chat",opts)).json(),{ok:true,subscription:"confirmed"});
    assert.equal((await h.call("/api/kick/status?check=1")).status,200);
    const next=await h.call("/api/kick/repair-chat",{...opts,body:JSON.stringify({rebuild:true})});
    assert.deepEqual(await next.json(),{ok:true,subscription:"confirmed"});
    assert.deepEqual(h.calls.filter(x=>x.url==="/public/v1/events/subscriptions"&&x.method==="DELETE").length,1);
  }finally{h.close();}
});

test("Kick pushes a verified event to authenticated SSE subscribers, never to another account",async()=>{
  const h=await harness();
  try{
    await h.login();
    const path="/api/kick/chat/stream?channelId=kick-"+uid;
    assert.equal((await h.call(path,{headers:{"x-qa-user":"two"}})).status,403);
    const stream=await h.call(path,{signal:AbortSignal.timeout(4000)});
    assert.equal(stream.status,200);assert.match(stream.headers.get("content-type"),/text\/event-stream/);
    const reader=stream.body.getReader(),decoder=new TextDecoder();let text="";
    const first=await reader.read();text+=decoder.decode(first.value);assert.match(text,/retry: 5000/);
    const body=JSON.stringify({broadcaster:{user_id:uid},sender:{username:"qa",user_id:42},message_id:"live-1",content:"Mensagem em tempo real"});
    assert.equal((await h.call(WEBHOOK,{method:"POST",headers:h.event("evt-stream",body),body})).status,204);
    for(let i=0;i<5&&!text.includes("Mensagem em tempo real");i++){const result=await reader.read();if(result.done)break;text+=decoder.decode(result.value);}
    assert.match(text,/event: messages/);assert.match(text,/Mensagem em tempo real/);
    await reader.cancel();
  }finally{h.close();}
});

test("Kick reports a successful create receipt as unconfirmed when the subscription cannot be read back",async()=>{
  const h=await harness();
  try{
    await h.login();h.hideSubscription();
    const result=await h.call("/api/kick/repair-chat",{method:"POST",headers:{origin:fixtureOrigin,"content-type":"application/json"},body:JSON.stringify({rebuild:false})});
    assert.deepEqual(await result.json(),{ok:true,subscription:"missing"});
    assert.equal((await (await h.call("/api/kick/status?check=1")).json()).subscription,"missing");
  }finally{h.close();}
});

test("Kick chat is discarded at a broadcast change and ignored while offline",async()=>{
 const h=await harness();
 try {
  await h.login();
  const row=h.k.channel(mainUser,h.rows.get(mainUser.sub));
  const post=(id,t=h.getTime())=>{
   const body=JSON.stringify({broadcaster:{user_id:uid},sender:{username:"qa",user_id:42},message_id:id,content:id,created_at:new Date(t).toISOString()});
   return h.call(WEBHOOK,{method:"POST",headers:h.event("event-"+id,body),body});
  };
  assert.equal((await post("old")).status,204);
  assert.equal(h.k.messages(uid).length,1);
  h.advance(21000);h.newLive();await h.k.live(row);
  assert.deepEqual(h.k.messages(uid),[]);
  assert.equal((await post("late",h.getTime()-1000)).status,204);
  assert.deepEqual(h.k.messages(uid),[]);
  assert.equal((await post("new")).status,204);
  assert.deepEqual(h.k.messages(uid).map(m=>m.content),["new"]);
  h.advance(21000);h.offline();await h.k.live(row);
  assert.equal((await post("offline")).status,204);
  assert.deepEqual(h.k.messages(uid),[]);
 }finally{h.close();}
});
