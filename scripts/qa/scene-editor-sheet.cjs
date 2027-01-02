"use strict";
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright-core");
const {applySceneEdit,sceneVersions}=require("../../server/scene-edit");
const base = "http://127.0.0.1:38000";
const photo="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jSoUAAAAASUVORK5CYII=";
const state = {
  currentScene: "chat",
  scenes: [{ id: "chat", name: "Chat", orientation: "landscape" }],
  layers: [{ id: "backdrop", sceneId: "chat", name: "Fundo", type: "image",
    x:0,y:0,width:100,height:100,locked:true,visible:true,src:photo }]
};
const root=path.resolve(process.env.STUDIO_PUBLIC||"public");
function near(actual,expected,label,tol=1){assert.ok(Math.abs(actual-expected)<tol,label+": "+actual+" ≠ "+expected);}
async function stageCentered(page){
  const shift=await page.locator("#stage").evaluate(stage=>{
    const r=stage.getBoundingClientRect(),w=stage.parentElement.getBoundingClientRect();
    return {x:r.left+r.width/2-w.left-w.width/2,y:r.top+r.height/2-w.top-w.height/2};
  });
  near(shift.x,0,"centralização horizontal");
  near(shift.y,0,"centralização vertical");
}
async function saved(page){
  await page.waitForFunction(()=>document.getElementById("connection").dataset.state==="saved");
}
async function run(){
  const browser=await chromium.launch(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{channel:"chrome"});
  try{
    for(const viewport of [{width:360,height:800},{width:412,height:915},{width:320,height:568},{width:568,height:320}]){
      const page=await browser.newPage({viewport,hasTouch:true,isMobile:true,reducedMotion:"reduce"});
      try{
        const errors=[],writes=[];let stored=structuredClone(state);
        page.on("pageerror",e=>errors.push(e.message));
        await page.route("**/*",route=>{
          const url=new URL(route.request().url()),name=url.pathname.slice(1);
          if(url.origin!==base||!/^[\w.-]+$/.test(name))return route.abort();
          try{
            const body=readFileSync(name==="scene-editor.html"&&process.env.EDITOR_HTML?process.env.EDITOR_HTML:path.join(root,name));
            return route.fulfill({contentType:({".html":"text/html",".js":"text/javascript",".css":"text/css"})[path.extname(name)],body});
          }catch{return route.fulfill({status:404});}
        });
        await page.routeWebSocket(url=>url.pathname==="/ws/fixture",ws=>{
          ws.onMessage(raw=>{
            const msg=JSON.parse(raw),result=applySceneEdit(stored,msg,s=>s);
            assert.equal(msg.type,"scene-edit");assert.ok(result.state,result.error);
            stored=result.state;writes.push(msg);
            ws.send(JSON.stringify({type:"scene-edit-result",requestId:msg.requestId,ok:true,state:stored,sceneVersions:sceneVersions(stored)}));
          });
          ws.send(JSON.stringify({type:"state",state:stored,sceneVersions:sceneVersions(stored)}));
        });
        await page.goto(base+"/scene-editor.html?room=fixture");
        const stage=page.locator("#stage"),backdrop=stage.locator('[data-layer="backdrop"]');
        const layers=page.getByRole("button",{name:"Camadas",exact:true});
        const props=page.getByRole("button",{name:"Ajustes",exact:true});
        const dismiss=page.getByRole("button",{name:"Recolher painel"});
        await backdrop.waitFor();
        const fullStage=await stage.boundingBox(), initial=await backdrop.boundingBox();
        near(initial.x,fullStage.x-fullStage.width/2,"X0 preservado");
        near(initial.y,fullStage.y-fullStage.height/2,"Y0 preservado");
        await stageCentered(page);
        await layers.tap();
        await page.getByRole("button",{name:"Fundo · Imagem",exact:true}).tap();
        await props.tap();
        await stageCentered(page);
        const geometry=await page.evaluate(()=>{
          const s=document.querySelector("#stage").getBoundingClientRect(),p=document.querySelector("#drawer").getBoundingClientRect();
          return {stageBottom:s.bottom,stageRight:s.right,sheetTop:p.top,sheetLeft:p.left,ratio:s.width/s.height,
            buttons:[...document.querySelectorAll(".drawer-bar button")].map(b=>{
              const r=b.getBoundingClientRect();return document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)===b;
            }),scroll:document.querySelector("#drawerBody").scrollHeight>=document.querySelector("#drawerBody").clientHeight};
        });
        assert.ok(viewport.width>viewport.height? geometry.stageRight<=geometry.sheetLeft : geometry.stageBottom<=geometry.sheetTop,JSON.stringify({viewport,geometry}));
        near(geometry.ratio,16/9,"aspecto da cena",.035);
        assert.deepEqual(geometry.buttons,[true,true,true,true,true]);assert.equal(geometry.scroll,true);
        assert.equal(await page.getByLabel("Largura (%)",{exact:true}).inputValue(),"100");
        assert.ok(await page.getByLabel("Largura (%)",{exact:true}).isDisabled());
        assert.ok(await page.getByRole("button",{name:"Preencher a cena"}).isDisabled());
        await dismiss.tap();assert.equal(await page.locator("#drawerBody").isHidden(),true);
        await stageCentered(page); const returned=await stage.boundingBox(); near(returned.width/returned.height,fullStage.width/fullStage.height,"aspecto do palco após fechar",.025);
        await page.locator("#save").tap();assert.equal(writes.length,0,"Salvar sem edição não gera escrita");
        await page.getByRole("button",{name:"Desbloquear",exact:true}).tap();await saved(page);
        await props.tap();await page.getByRole("button",{name:"Preencher a cena"}).tap();await saved(page);
        assert.deepEqual(stored.layers.map(({x,y,width,height,locked})=>({x,y,width,height,locked})),[{x:50,y:50,width:100,height:100,locked:false}]);
        const stageBox=await stage.boundingBox(),fillBox=await backdrop.boundingBox();
        for(const key of ["x","y","width","height"])near(fillBox[key],stageBox[key],"preenchimento "+key);
        await layers.tap();
        await page.getByRole("button",{name:"Usar cena vertical"}).tap();await saved(page);await dismiss.tap();
        const portrait=await stage.boundingBox();
        near(portrait.width/portrait.height,9/16,"cena vertical",.025);
        await stageCentered(page);
        assert.equal(stored.scenes[0].orientation,"portrait");
        assert.deepEqual(errors,[]);
      }finally{await page.close();}
    }
    console.log("Scene editor sheet: 4 mobile viewports, centered 16:9/9:16, legacy geometry preserved, opt-in fill and non-overlapping drawer");
  }finally{await browser.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
