import test from "node:test";
import assert from "node:assert/strict";
import {request} from "node:http";
import {once} from "node:events";
import express from "express";
import Stripe from "stripe";
import billing from "../server/stripe-sandbox.js";

const origin="https://test.invalid";
const env={BLS_STRIPE_SANDBOX:"1",STUDIO_STAGING:"true",BLS_BILLING_ORIGIN:origin,
  STRIPE_TEST_KEY:"sk_test_fixture",STRIPE_TEST_PRICE:"price_1UqYDNAasnEAontifnPwqDfw",STRIPE_TEST_WEBHOOK:"whsec_fixture",
  BLS_BILLING_SECRET:"x".repeat(40)};
const cfg=billing.config(env);
test("Stripe stays off by default and rejects production settings",()=>{
  assert.equal(billing.config({}),null);
  for(const invalid of [{STUDIO_STAGING:"false"},{STRIPE_TEST_KEY:"sk_live_fixture"},
    {BLS_BILLING_ORIGIN:"https://bob-lost-studio.onrender.com"},{BLS_BILLING_ORIGIN:"http://test.invalid"},
    {BLS_BILLING_SECRET:""},{STRIPE_TEST_WEBHOOK:"wrong"}]){
    assert.throws(()=>billing.config({...env,...invalid}));
  }
});
test("Stripe sandbox with signed test events",async t=>{
  const customers=[],sessions=[],subs=new Map();
  const price={id:cfg.price,livemode:false,active:true,currency:"brl",unit_amount:990,
    recurring:{interval:"month",interval_count:1,usage_type:"licensed"}};
  const sdk=new Stripe(cfg.key);
  const charge={paid:true,disputed:false,refunded:false,amount_refunded:0};
  const stripe={
    webhooks:sdk.webhooks,prices:{retrieve:async()=>price},
    customers:{
      search:async({query})=>({data:customers.filter(c=>query.includes(c.metadata.bls))}),
      retrieve:async id=>customers.find(c=>c.id===id),
      create:async p=>{const c={...p,id:"cus_"+customers.length,livemode:false};customers.push(c);return c;}},
    subscriptions:{list:async({customer})=>({data:subs.get(customer)||[],has_more:false})},
    invoicePayments:{list:async()=>({data:[{amount_paid:990,payment:{type:"payment_intent",payment_intent:"pi_test"}}]})},
    paymentIntents:{retrieve:async()=>({customer:"cus_0",livemode:false,currency:"brl",status:"succeeded",amount_received:990,latest_charge:charge})},
    checkout:{sessions:{list:async({customer})=>({data:sessions.filter(s=>s.customer===customer)}),create:async (p,opts)=>{
      assert.equal(p.mode,"subscription");assert.equal(p.line_items[0].price,cfg.price);
      assert.ok(opts.idempotencyKey);assert.equal(p.subscription_data.metadata.bls,p.client_reference_id);
      const s={...p,status:"open",id:"cs_"+sessions.length,livemode:false,url:"https://checkout.stripe.com/c/"+sessions.length};
      sessions.push(s);return s;
    },retrieve:async id=>sessions.find(s=>s.id===id)}},
    billingPortal:{sessions:{list:async({customer})=>({data:sessions.filter(s=>s.customer===customer)}),create:async({customer})=>({customer,livemode:false,url:"https://billing.stripe.com/p/"+customer})}}
  };
  const app=express().set("trust proxy",1);
  billing.mount(app,{cfg,stripe,readStudioSession:r=>r.get("x-fixture")?{sub:r.get("x-fixture"),sid:"s-"+r.get("x-fixture")}:null,
    validate:async sid=>({valid:sid!=="s-revoked"})});
  const server=app.listen(0,"127.0.0.1");await once(server,"listening");
  t.after(async()=>{server.close();});
  const call=(path,user="",body,headers={})=>new Promise((resolve,reject)=>{
    const req=request({hostname:"127.0.0.1",port:server.address().port,path:"/api/billing/"+path,
      method:body?"POST":"GET",headers:{host:"test.invalid","x-forwarded-proto":"https",origin,
      "content-type":"application/json","x-fixture":user,...headers}},res=>{
      let out="";res.on("data",chunk=>out+=chunk);
      res.on("end",()=>resolve({status:res.statusCode,data:out.startsWith("{")?JSON.parse(out):out,location:res.headers.location}));
    });req.on("error",reject);req.end(body);
  });
  const status=async user=>(await call("status",user)).data;
  assert.equal((await call("status")).status,401);
  assert.equal((await call("status","revoked")).status,401);
  const a={"x-studio-csrf":(await status("a")).csrf},b={"x-studio-csrf":(await status("b")).csrf};
  assert.equal((await call("checkout","a","{}",b)).status,403);
  assert.equal((await call("checkout","a","{}",{...a,origin:"https://invalid.example"})).status,403);
  assert.equal((await call("checkout","a",'{"amount":1}',a)).status,403);
  assert.equal((await call("checkout","a","{}",a)).data.url,"https://checkout.stripe.com/c/0");
  assert.equal((await call("checkout","a","{}",a)).data.url,"https://checkout.stripe.com/c/0");
  assert.equal(sessions.length,1);
  assert.equal((await call("return?paid=1&next=https://example.org","a")).location,"/");
  assert.equal((await status("a")).state,"free");
  assert.equal((await call("portal","b","{}",b)).status,409);
  assert.equal((await call("checkout","b","{}",b)).data.url,"https://checkout.stripe.com/c/1");
  assert.equal((await call("portal","b","{}",b)).data.url,"https://billing.stripe.com/p/cus_1");
  assert.notEqual(customers[0].metadata.bls,customers[1].metadata.bls);
  const invoice={id:"in_test",customer:"cus_0",status:"paid",currency:"brl",livemode:false,amount_paid:990,amount_remaining:0};
  const item={price,quantity:1,current_period_end:Math.floor(Date.now()/1000)+7200};
  const sub={customer:"cus_0",livemode:false,metadata:customers[0].metadata,items:{data:[item]},latest_invoice:invoice,status:"active"};
  subs.set("cus_0",[sub]);
  const payload=JSON.stringify({type:"invoice.paid",id:"evt_test",livemode:false,data:{object:invoice}});
  const sig={"stripe-signature":sdk.webhooks.generateTestHeaderString({payload,secret:cfg.webhook})};
  assert.equal((await call("webhook","",payload+" ",sig)).status,400);

  for(let i=0;i<2;i++){
    assert.equal((await call("webhook","",payload,sig)).status,200);
    assert.equal((await status("a")).until,item.current_period_end);
  }
  assert.equal((await status("a")).state,"active");
  assert.equal((await status("b")).state,"free");
  assert.equal((await call("checkout","a","{}",a)).status,409);
  sub.cancel_at_period_end=true;
  assert.equal((await status("a")).state,"ending");
  invoice.amount_paid=1;assert.equal((await status("a")).state,"review");invoice.amount_paid=990;
  charge.disputed=true;assert.equal((await status("a")).state,"review");charge.disputed=false;
  charge.amount_refunded=990;assert.equal((await status("a")).state,"review");charge.amount_refunded=0;
  sub.status="past_due";assert.equal((await status("a")).state,"pending");
  sub.status="canceled";await call("webhook","",payload,sig);assert.equal((await status("a")).state,"free");
});
