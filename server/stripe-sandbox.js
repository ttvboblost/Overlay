"use strict";
const {createHmac} = require("node:crypto");
const express = require("express");
const events = new Set(["checkout.session.completed","invoice.paid","invoice.payment_failed",
  "customer.subscription.updated","customer.subscription.deleted","charge.refunded",
  "charge.dispute.created","charge.dispute.closed"]);
const digest = (key,value) => createHmac("sha256",key).update(value).digest("hex");
const id = value => typeof value === "string" ? value : value?.id;
const invalid = status => Object.assign(new Error("billing"),{billingStatus:status});

function config(env) {
  if(env.BLS_STRIPE_SANDBOX!=="1")return null;
  const origin = new URL(env.BLS_BILLING_ORIGIN);
  if(origin.protocol!=="https:" || origin.origin!==env.BLS_BILLING_ORIGIN ||
     origin.hostname==="bob-lost-studio.onrender.com" || env.STUDIO_STAGING!=="true" ||
     !/^sk_test_[a-zA-Z0-9]+$/.test(env.STRIPE_TEST_KEY||"") ||
     !/^whsec_[a-zA-Z0-9]+$/.test(env.STRIPE_TEST_WEBHOOK||"") ||
     !/^price_[a-zA-Z0-9]+$/.test(env.STRIPE_TEST_PRICE||"") ||
     !(env.BLS_BILLING_SECRET?.length>=32))
    throw Error("Configuração de teste da Stripe incompleta ou inválida.");
  return {origin:origin.origin,secret:env.BLS_BILLING_SECRET,price:env.STRIPE_TEST_PRICE,
    key:env.STRIPE_TEST_KEY,webhook:env.STRIPE_TEST_WEBHOOK};
}

// Stripe test data is authoritative. Look up only an opaque account digest.
// Idempotency covers the search indexing delay, including across cold starts.
async function account(stripe,key) {
  const results=await stripe.customers.search({query:"metadata['bls']:'"+key+"'",limit:2});
  const c=results.data[0];
  if(results.has_more||results.data.length>1||(c&&(c.livemode!==false||c.metadata?.bls!==key)))throw invalid(409);
  return {account_key:key,customer_id:c?.id};
}

function validPrice(p,priceId) {
  return p?.id===priceId && p.livemode===false && p.active===true && p.currency==="brl" &&
    p.unit_amount===990 &&
    p.recurring?.interval==="month" && p.recurring.interval_count===1 &&
    p.recurring.usage_type==="licensed" && !p.recurring.trial_period_days;
}

// Re-read Stripe on every reconciliation, including replays. Neither a success URL
// nor the event body is proof of payment. This sandbox never authorizes real features.
async function inspect(stripe,row,cfg) {
  const customer=row.customer_id;
  const free={state:"free",until:null};
  const review={state:"review",until:null};
  if(!customer)return free;
  const list=await stripe.subscriptions.list({customer,status:"all",limit:100,expand:["data.latest_invoice"]});
  const current=list.data.filter(s=>!["canceled","incomplete_expired"].includes(s.status));
  if(list.has_more||current.length>1)return review;
  if(!current.length)return free;
  const sub=current[0],item=sub.items?.data?.[0],invoice=sub.latest_invoice;
  if(sub.livemode!==false||id(sub.customer)!==customer||sub.metadata?.bls!==row.account_key||
     sub.items.has_more||sub.items.data.length!==1||item.quantity!==1||
     !validPrice(item.price,cfg.price))return review;
  if(sub.status!=="active"||sub.pause_collection||invoice?.status!=="paid")
    return {state:"pending",until:null};
  const amount=item.price.unit_amount;
  if(invoice.livemode!==false||id(invoice.customer)!==customer||invoice.currency!=="brl"||
     invoice.amount_paid!==amount||invoice.amount_remaining!==0||
     !Number.isSafeInteger(item.current_period_end)||item.current_period_end<=Date.now()/1000)return review;
  const payments=await stripe.invoicePayments.list({invoice:invoice.id,status:"paid",limit:2});
  const pay=payments.data[0];
  if(payments.has_more||payments.data.length!==1||pay.amount_paid!==amount||
     pay.payment?.type!=="payment_intent"||!pay.payment.payment_intent)return review;
  const pi=await stripe.paymentIntents.retrieve(id(pay.payment.payment_intent),{expand:["latest_charge"]});
  const ch=pi.latest_charge;
  if(pi.livemode!==false||pi.status!=="succeeded"||id(pi.customer)!==customer||
     pi.amount_received!==amount||pi.currency!=="brl"||ch?.paid!==true||
     ch.disputed!==false||ch.refunded!==false||ch.amount_refunded!==0)return review;
  return {state:sub.cancel_at_period_end?"ending":"active",until:item.current_period_end};
}

async function reconcile(stripe,cfg,row){
  const status=await inspect(stripe,row,cfg);
  return status;
}

function hosted(value,host) {
  const u=new URL(value);
  if(u.origin!=="https://"+host||u.username||u.password)throw invalid(502);
  return u.href;
}
function mount(app,{cfg,stripe,readStudioSession,validate}) {
  const base="/api/billing";
  const run=fn=>async(req,res)=>{
    res.set("Cache-Control","no-store");
    try{await fn(req,res);}catch(e){res.status(e.billingStatus||503).json({error:"billing_unavailable"});}
  };
  // Mounted before global express.json(), so constructEvent sees the original bytes.
  app.post(base+"/webhook",express.raw({type:"application/json",limit:"256kb"}),run(async(req,res)=>{
    let event;
    try{event=stripe.webhooks.constructEvent(req.body,req.get("stripe-signature"),cfg.webhook);}
    catch{return res.sendStatus(400);}
    if(event.livemode!==false||event.account)return res.sendStatus(400);
    if(!events.has(event.type))return res.sendStatus(200);
    let obj=event.data.object;
    if(event.type.startsWith("charge.dispute."))obj=await stripe.charges.retrieve(id(obj.charge));
    const customer=id(obj.customer);
    if(!customer)return res.sendStatus(200);
    const c=await stripe.customers.retrieve(customer);
    const key=c.metadata?.bls;
    if(c.livemode===false&&/^[0-9a-f]{64}$/.test(key||"")){
      const status=await reconcile(stripe,cfg,{account_key:key,customer_id:customer});
      console.info("[sandbox]",event.type,status.state);
    }
    res.sendStatus(200);
  }));
  const auth=fn=>run(async(req,res)=>{
    if(!req.secure||req.get("host")!==new URL(cfg.origin).host)throw invalid(403);
    const user=readStudioSession(req);
    if(!user?.sub||!user.sid||(await validate(user.sid))?.valid!==true)throw invalid(401);
    const key=digest(cfg.secret,"studio:"+user.sub);
    const csrf=digest(cfg.secret,"billing:"+key+":"+user.sid);
    if(req.method==="POST"&&(req.get("origin")!==cfg.origin||req.get("x-studio-csrf")!==csrf||
       !req.is("application/json")||Object.keys(req.body||{}).length))throw invalid(403);
    await fn(req,res,key,csrf);
  });
  app.get(base+"/status",auth(async(req,res,key,csrf)=>{
    const price=await stripe.prices.retrieve(cfg.price);
    if(!validPrice(price,cfg.price))throw invalid(503);
    const row=await account(stripe,key);
    const status={...await reconcile(stripe,cfg,row),customer:Boolean(row.customer_id)};
    res.json({...status,csrf,amount:price.unit_amount,sandbox:true});
  }));
  app.get(base+"/return",auth(async(req,res)=>{
    // The session cookie determines the Studio. Discard all Stripe redirect parameters.
    res.redirect(303,"/");
  }));
  app.post(base+"/checkout",express.json({limit:"1kb"}),auth(async(req,res,key)=>{
    const price=await stripe.prices.retrieve(cfg.price);
    if(!validPrice(price,cfg.price))throw invalid(503);
    const url=await (async()=>{
      const row=await account(stripe,key);
      if(!row.customer_id){
        const c=await stripe.customers.create({metadata:{bls:key}},{idempotencyKey:"bls-customer-"+key});
        if(c.livemode!==false||c.metadata?.bls!==key)throw invalid(502);
        row.customer_id=c.id;
      }
      const status=await reconcile(stripe,cfg,row);
      if(status.state!=="free")throw invalid(409);
      const customer=row.customer_id;
      const recent=await stripe.checkout.sessions.list({customer,limit:1});
      const last=recent.data[0];
      let session;
      if(last){
        if(last.livemode!==false||id(last.customer)!==customer||last.client_reference_id!==key)throw invalid(409);
        if(last.status==="open")session=last;
        else if(last.status!=="expired" && !(last.status==="complete" && last.subscription))throw invalid(409);
        if(last.status==="complete"){
          const previous=await stripe.subscriptions.retrieve(id(last.subscription));
          if(!["canceled","incomplete_expired"].includes(previous.status))throw invalid(409);
        }
      }
      if(!session){
        if(last && Date.now()/1000-last.created<60)throw invalid(429);
        const back=cfg.origin+base+"/return";
        session=await stripe.checkout.sessions.create({mode:"subscription",customer,
          line_items:[{price:cfg.price,quantity:1}],client_reference_id:key,
          subscription_data:{metadata:{bls:key}},success_url:back,cancel_url:back,locale:"pt-BR"},
          {idempotencyKey:"bls-checkout-"+key+"-"+(last?.id||"first")});
        if(session.livemode!==false||session.status!=="open"||id(session.customer)!==customer||
           session.client_reference_id!==key)throw invalid(502);
      }
      return hosted(session.url,"checkout.stripe.com");
    })();
    res.json({url});
  }));
  app.post(base+"/portal",express.json({limit:"1kb"}),auth(async(req,res,key)=>{
    const row=await account(stripe,key);
    if(!row?.customer_id)throw invalid(409);
    const portal=await stripe.billingPortal.sessions.create({customer:row.customer_id,return_url:cfg.origin+base+"/return"});
    if(portal.livemode!==false || id(portal.customer)!==row.customer_id)throw invalid(502);
    res.json({url:hosted(portal.url,"billing.stripe.com")});
  }));
}

function install(app,deps,env=process.env){
  if(env.STUDIO_STAGING!=="true" || env.BLS_BILLING_ORIGIN!=="https://bob-lost-studio-staging.onrender.com")return false;
  if(!env.STRIPE_TEST_KEY || !env.STRIPE_TEST_WEBHOOK)return false;
  let cfg;
  try{cfg=config(env);}catch{return false;}
  if(!cfg)return false;
  const Stripe=require("stripe");
  mount(app,{cfg,stripe:new Stripe(cfg.key,{timeout:6000,maxNetworkRetries:1}),...deps});
  return true;
}
module.exports={config,install,mount,inspect};
