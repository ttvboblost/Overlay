import { test } from "node:test";
import assert from "node:assert/strict";
import { createRelay } from "../supabase/functions/kick-webhook-relay/relay.mjs";
import { generateKeyPairSync, sign } from "node:crypto";
const {publicKey,privateKey}=generateKeyPairSync("rsa",{modulusLength:2048});
const pem=publicKey.export({format:"pem",type:"spki"});
const now=Date.parse("2026-12-23T05:00:00Z"),ts=new Date(now).toISOString();
const body='{"content": "mensagem de teste", "unicode":"á"}';
test("relay verifies the signature and forwards the original bytes to the fixed Studio endpoint",async()=>{
  const calls=[];
  const relay=createRelay({now:()=>now,log:()=>{},fetcher:async(url,init)=>{
    if(url==="https://api.kick.com/public/v1/public-key")return Response.json({data:{public_key:pem}});
    calls.push({url,init});
    return new Response(null,{status:204});
  }});
  const id="message-id",signature=sign("RSA-SHA256",Buffer.from(id+"."+ts+"."+body),privateKey).toString("base64");
  const headers={"Content-Type":"application/json","Kick-Event-Message-Id":id,"Kick-Event-Message-Timestamp":ts,"Kick-Event-Signature":signature,"Kick-Event-Type":"chat.message.sent","Kick-Event-Version":"1"};
  const request=(payload,extra={})=>new Request("https://relay.invalid/kick",{method:"POST",headers:{...headers,...extra},body:payload});
  assert.equal((await relay(new Request("https://relay.invalid/kick",{method:"POST",body:"{}"}))).status,400);
  assert.equal((await relay(request(body+" "))).status,401);
  assert.equal((await relay(request(body,{"Kick-Event-Message-Timestamp":"2026-12-23T04:30:00Z"}))).status,400);
  assert.equal(calls.length,0);
  assert.equal((await relay(request(body))).status,204);
  assert.equal(calls.length,1);
  assert.equal(calls[0].url,"https://bob-lost-studio.onrender.com/api/webhooks/kick");
  assert.equal(Buffer.from(calls[0].init.body).toString(),body);
  assert.equal(calls[0].init.headers.get("Kick-Event-Signature"),signature);
});
