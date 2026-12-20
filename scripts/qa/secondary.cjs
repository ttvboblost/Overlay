"use strict";
const assert=require("node:assert/strict");
module.exports=async function secondary(browser,origin){
  const page=await browser.newPage({viewport:{width:320,height:568},hasTouch:true,isMobile:true});
  page.setDefaultTimeout(8000);
  const errors=[];
  page.on("pageerror",e=>errors.push(e.message));
  await page.route("https://**/*",r=>r.abort());
  const email="x".repeat(54)+"@example.invalid";
  const tickets=["A","B"].map(id=>({id,area:"Cenas",subject:id.repeat(120),description:id.repeat(200),
    user_email:email,status:"received",created_at:"2026-01-01",updated_at:"2026-01-01"}));
  await page.route("**/api/auth/me",r=>r.fulfill({status:401,json:{}}));
  await page.route("**/api/support",r=>r.fulfill({json:{tickets}}));
  await page.route("**/api/admin/users",r=>r.fulfill({json:{users:[{role:"user",email,is_active:true}]}}));
  for(const [name,ready] of [["support",".ticket button"],["admin-support",".ticket button"],["admin",".user"],["login","#googleLogin"],["scene-editor","#preview"]]){
    await page.goto(origin+"/"+name+".html"+(name==="scene-editor"?"?room=room_123":""));
    await page.locator(ready).first().waitFor();
    if(name.includes("support")){
      const selected=await page.evaluate(async tickets=>{
        const original=window.fetch;
        let release;
        const first=new Promise(resolve=>{release=resolve;});
        window.fetch=async(_,opts)=>{
          const id=JSON.parse(opts.body).ticketId;
          if(id==="A")await first;
          return Response.json({ticket:tickets.find(t=>t.id===id),messages:[],attachments:[]});
        };
        try{
          const a=openTicket("A");
          await openTicket("B");
          release();
          await a;
          return document.querySelector("#detail strong,#ticketDetail strong")?.textContent?.[0];
        }finally{window.fetch=original;}
      },tickets);
      assert.equal(selected,"B",name);
      await page.getByRole("textbox",{name:"Resposta ao chamado"}).fill("Teste local");
      if(name==="admin-support")await page.getByLabel("Status do chamado").selectOption("in_review");
      if(name==="support"){
        await page.locator("#submit").tap();
        assert.match(await page.locator("#formMessage").textContent(),/Descreva/);
      }
    }
    if(name==="scene-editor"){
      await page.waitForFunction(()=>document.getElementById("connection").textContent==="Conectado");
      await page.setViewportSize({width:915,height:412});
      await page.locator('[data-tab="sources"]').click();
      await page.locator('[data-source="camera"]').click();
      await page.locator('#confirmAdd').click();
      await page.waitForFunction(()=>document.querySelector("#stage video")?.srcObject?.getVideoTracks()[0]?.readyState==="live");
      const track=await page.evaluateHandle(()=>document.querySelector("#stage video").srcObject.getVideoTracks()[0]);
      await page.locator('[data-tab="layers"]').click();
      for(const accept of [false,true]){
        const prompt=page.waitForEvent("dialog").then(async dialog=>{
          const message=dialog.message();
          if(accept && message==="Excluir este item da cena?")await dialog.accept();
          else await dialog.dismiss();
          assert.equal(message,"Excluir este item da cena?");
        });
        await Promise.all([prompt,page.locator('[data-del]').click()]);
        if(!accept)assert.equal(await track.evaluate(t=>t.readyState),"live");
      }
      assert.equal(await track.evaluate(t=>t.readyState),"ended");
      await track.dispose();
      await page.locator("#preview").tap();
      await page.locator('#preview[aria-pressed="true"]').waitFor();
      await page.locator("#preview").tap();
    }
    for(const [width,height] of [[320,568],[568,320],[360,800],[800,360],[412,915],[915,412]]){
      await page.setViewportSize({width,height});
      if(name==="scene-editor"){
        if(width<=760)await page.locator("#mobileLayers").evaluate(el=>el.click());
        await page.waitForFunction(()=>["back","save","preview","closePanel","savePanel"].every(id=>{
          const el=document.getElementById(id),r=el.getBoundingClientRect();
          return r.width>0&&r.height>0&&r.left>=-1&&r.right<=innerWidth+1&&r.top>=-1&&r.bottom<=innerHeight+1;
        }));
        assert.ok(await page.locator(".bottom-tools button").evaluateAll(items=>items.every(b=>b.scrollWidth<=b.clientWidth+1)));
      }
      const overflow=await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth);
      if(overflow>1)errors.push({name,width,overflow});
      if(width===320||width===800)await page.screenshot({path:"mobile-"+name+"-"+width+".png"});
    }
  }
  await page.close();
  assert.deepEqual(errors,[]);
};
