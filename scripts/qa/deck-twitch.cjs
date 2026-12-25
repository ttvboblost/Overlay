const assert=require("node:assert/strict");
const host="#studioModCenterPreviewHost";
exports.fixture=async page=>{
  await page.route("https://player.twitch.tv/**",r=>r.request().resourceType()!=="document"?r.fallback():r.fulfill({contentType:"text/html",body:`<!doctype html><meta charset="utf-8">
    <style>*{box-sizing:border-box}body{margin:0;background:#152237;color:white;font:600 21px/1.32 system-ui;text-align:center}
    main{height:100vh;min-height:405px;display:flex;flex-direction:column;justify-content:space-between;padding:18px}
    button{height:66px;background:#8459da;color:white;font:inherit;border:0;border-radius:9px}
    article{display:grid;place-items:center;height:100vh;background:#152237}
    div{width:min(100vw,177.77vh);aspect-ratio:16/9;border:6px solid #3cc;display:grid;place-items:center}
    </style><main><small>AVISO SIMULADO</small><section>Poderá conter: Linguagem vulgar ou obscena considerável e Representações violentas e gráficas<br><br>Este conteúdo poderá não ser adequado para ti.</section>
    <button onclick="document.body.innerHTML='<article><div>VÍDEO DE TESTE</div></article>'">Aceitar</button></main>`}));
};
exports.check=async page=>{
  const toggle=page.locator(host).getByRole("button",{name:/^(Expandir prévia|Voltar ao Deck)$/});
  const iframe=page.locator(host+" iframe");
  const player=page.frameLocator(host+" iframe");
  const deck=page.locator("#chatDeckButtons");
  const geometry=()=>deck.evaluate(el=>[el,...el.querySelectorAll("button")].map(n=>{
    const {x,y,width,height}=n.getBoundingClientRect();return [x,y,width,height,n.textContent];
  }));
  const bounds=async selector=>{
    const rect=await iframe.boundingBox();
    const inside=await player.locator(selector).evaluate(el=>{
      const r=el.getBoundingClientRect();
      return {x:r.x/innerWidth,y:r.y/innerHeight,width:r.width/innerWidth,height:r.height/innerHeight};
    });
    const button={x:rect.x+inside.x*rect.width,y:rect.y+inside.y*rect.height,width:inside.width*rect.width,height:inside.height*rect.height};
    assert.ok(rect&&button&&rect.y>=-1&&rect.x>=-1);
    assert.ok(rect.y+rect.height<=page.viewportSize().height+1&&rect.x+rect.width<=page.viewportSize().width+1);
    assert.ok(button.x>=rect.x-1&&button.y>=rect.y-1&&button.x+button.width<=rect.x+rect.width+1&&button.y+button.height<=rect.y+rect.height+1);
    assert.ok(await player.locator("body").evaluate(()=>innerWidth>=480&&innerHeight>=420&&document.documentElement.scrollHeight<=innerHeight+1));
    return button;
  };
  for(const [width,height] of [[360,800],[800,360],[320,568],[568,320],[412,915],[915,412]]){
    await page.setViewportSize({width,height});
    await page.waitForTimeout(300);
    const before=await geometry();
    await player.locator("button").waitFor();
    await bounds("button");
    await toggle.tap();
    await page.waitForTimeout(200);
    assert.equal(await toggle.innerText().then(t=>t.toLowerCase()),"voltar ao deck");
    await bounds("button");
    await bounds("section");
    await page.screenshot({path:"mobile-twitch-warning-"+width+".png"});
    const target=await bounds("button");
    await page.touchscreen.tap(target.x+target.width/2,target.y+target.height/2);
    await player.locator("article").waitFor();
    await bounds("div");
    await toggle.tap();
    await page.waitForTimeout(200);
    await bounds("div");
    assert.deepEqual(await geometry(),before);
    // Reload only the fixture between independent consent scenarios.
    await player.locator("body").evaluate(()=>location.reload());
    await player.locator("button").waitFor();
  }
  await toggle.tap();
  await page.setViewportSize({width:360,height:800});
  await page.waitForTimeout(300);
  await bounds("button");
  await toggle.tap();
  await page.waitForTimeout(200);
};
