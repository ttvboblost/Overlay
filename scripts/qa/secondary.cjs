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
  let editorState={currentScene:"qa",scenes:[{id:"qa",name:"Cena QA",orientation:"landscape"}],layers:[]};
  let editorRevision=1;
  await page.routeWebSocket(origin.replace(/^http/,"ws")+"/ws/room_123?type=studio&editor=scene",socket=>{
    const snapshot=()=>({state:editorState,sceneVersions:{qa:String(editorRevision)}});
    socket.send(JSON.stringify({type:"state",...snapshot()}));
    socket.onMessage(raw=>{
      const change=JSON.parse(String(raw));
      assert.equal(change.type,"scene-edit");
      assert.equal(change.baseVersion,String(editorRevision));
      assert.equal(change.sceneId,"qa");
      assert.ok(change.layers.every(layer=>layer.sceneId==="qa"));
      editorState={...editorState,scenes:[change.scene],layers:change.layers};
      editorRevision++;
      socket.send(JSON.stringify({type:"scene-edit-result",requestId:change.requestId,ok:true,...snapshot()}));
    });
  });
  for(const [name,ready] of [["support",".ticket button"],["admin-support",".ticket button"],["admin",".user"],["login","#googleLogin"],["scene-editor","#preview"]]){
    await page.goto(origin+"/"+name+".html"+(name==="scene-editor"?"?room=room_123":""));
    if(name==="login")await page.locator("#guestDashboard [data-guest-login]").first().click();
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
        // Default support entry displays existing tickets. Opening a report
        // must be an explicit, visible navigation action.
        const report=page.getByRole("button",{name:"Reportar bug",exact:true});
        const history=page.getByRole("button",{name:"Meus chamados",exact:true});
        assert.equal(await history.getAttribute("aria-pressed"),"true");
        assert.equal(await page.locator("#submit").isVisible(),false);
        await report.tap();
        assert.equal(await report.getAttribute("aria-pressed"),"true");
        assert.equal(await page.locator("#tickets").isVisible(),false);
        await page.locator("#submit").tap();
        assert.match(await page.locator("#formMessage").textContent(),/Descreva/);
        await history.tap();
        await page.locator(".ticket button").first().waitFor();
        // The Studio's dedicated Reportar Bugs shortcut uses #report.
        await page.goto("about:blank");
        await page.goto(origin+"/support.html#report");
        await page.locator("#submit").waitFor();
        assert.equal(await report.getAttribute("aria-pressed"),"true");
        assert.equal(await page.locator("#tickets").isVisible(),false);
        await page.locator("#submit").tap();
        assert.match(await page.locator("#formMessage").textContent(),/Descreva/);
        await history.tap();
        await page.locator(".ticket button").first().waitFor();
      }
    }
    if(name==="scene-editor"){
      await page.getByRole("heading",{name:"Cena QA",exact:true}).waitFor();
      await page.setViewportSize({width:915,height:412});
      await page.locator('[data-panel="add"]').click();
      await page.getByRole("button",{name:"Câmera",exact:true}).click();
      await page.waitForFunction(()=>document.querySelector("#connection")?.dataset.state==="saved");
      assert.equal(await page.locator("#stage video").count(),0,"Mounting a camera layer must not open the hardware.");
      await page.getByRole("button",{name:"Abrir prévia da câmera"}).click();
      await page.waitForFunction(()=>document.querySelector("#stage video")?.srcObject?.getVideoTracks()[0]?.readyState==="live");
      const track=await page.evaluateHandle(()=>document.querySelector("#stage video").srcObject.getVideoTracks()[0]);
      await page.locator("#closeDrawer").click();
      for(const accept of [false,true]){
        await page.locator('#quick [data-act="delete"]').click();
        await page.getByRole("dialog").getByRole("heading",{name:"Excluir fonte"}).waitFor();
        await page.getByRole("dialog").getByRole("button",{name:accept?"Excluir":"Voltar",exact:true}).click();
        if(!accept)assert.equal(await track.evaluate(t=>t.readyState),"live");
      }
      await page.locator("#stage video").waitFor({state:"detached"});
      await page.waitForFunction(()=>document.querySelector("#connection")?.dataset.state==="saved");
      assert.deepEqual(editorState.layers,[]);
      assert.equal(await track.evaluate(t=>t.readyState),"ended");
      await track.dispose();
      await page.locator("#preview").tap();
      await page.locator('#preview[aria-pressed="true"]').waitFor();
      await page.locator("#preview").tap();
    }
    for(const [width,height] of [[320,568],[568,320],[360,800],[800,360],[412,915],[915,412]]){
      await page.setViewportSize({width,height});
      if(name==="scene-editor"){
        if(!(await page.locator("#closeDrawer").isVisible()))await page.locator('[data-panel="layers"]').tap();
        await page.waitForFunction(()=>["back","save","preview","closeDrawer","connection"].every(id=>{
          const el=document.getElementById(id),r=el.getBoundingClientRect();
          return r.width>0&&r.height>0&&r.left>=-1&&r.right<=innerWidth+1&&r.top>=-1&&r.bottom<=innerHeight+1;
        }));
        await page.locator("#closeDrawer").tap();
      }
      if(name==="support"){
        await page.getByRole("button",{name:"Reportar bug",exact:true}).tap();
        await page.locator("#submit").waitFor();
        const reportOverflow=await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth);
        if(reportOverflow>1)errors.push({name:"support-report",width,overflow:reportOverflow});
        await page.getByRole("button",{name:"Meus chamados",exact:true}).tap();
        await page.locator(".ticket button").first().waitFor();
      }
      const overflow=await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth);
      if(overflow>1)errors.push({name,width,overflow});
      if(width===320||width===800)await page.screenshot({path:"mobile-"+name+"-"+width+".png"});
    }
  }
  await page.close();
  assert.deepEqual(errors,[]);
};
