"use strict";
// Also exercises the editor-only logical viewport match against Web Source.
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright-core");
const {applySceneEdit,sceneVersions}=require("../../server/scene-edit");

const origin = "http://127.0.0.1:38002";
const chat = "https://streamlabs.com/widgets/chat-box/v1/synthetic-fixture";
const other = "https://streamlabs.com/widgets/alert-box/v1/synthetic-fixture";
const text = "Uma mensagem sintética longa de tamanho fixo no chat de teste";
const shell = '<!doctype html><html style="color-scheme:normal;background:transparent"><style>body{margin:0;background:transparent;overflow:hidden;font:12px sans-serif}p{width:max-content;margin:0;white-space:nowrap}</style><p>' + text + '</p>';
const opaqueShell=shell.replace("body{margin:0;background:transparent","body{margin:0;background:white");
const state = {
  currentScene: "chat",
  scenes: [{ id: "chat", name: "Chat de teste", orientation: "landscape" }],
  layers: [chat,other].map((src,i) => ({
    id: "widget" + i, sceneId: "chat", name: i === 0 ? "Chat" : "Alertas", type: "iframe", src,
    x: i === 0 ? 25 : 75, y: 50, width: 40, height: 50, visible: true,
    ...(i===1?{viewportWidth:640,viewportHeight:360}:{})
  })),
  deck: [], settings: {}
};
const mime = { ".js": "text/javascript", ".svg": "image/svg+xml", ".css": "text/css", ".html": "text/html" };
const root = path.resolve(process.env.STUDIO_PUBLIC || "public");

async function fixture(browser, output, viewport, mobile) {
  const page = await browser.newPage({ colorScheme: "dark",
    viewport: viewport || { width: 1280, height: 720 }, isMobile: !!mobile, hasTouch: !!mobile, serviceWorkers: "block" });
  page.setDefaultTimeout(8000);
  let current=structuredClone(state);
  await page.routeWebSocket(url => url.pathname === "/ws/fixture", ws => {
    ws.onMessage(raw => {
      const msg=JSON.parse(raw);
      if(msg.type!=="scene-edit")return;
      const result=applySceneEdit(current,msg,s=>s);
      assert.ok(result.state,result.error);
      current=result.state;
      ws.send(JSON.stringify({type:"scene-edit-result",requestId:msg.requestId,ok:true,state:current,sceneVersions:sceneVersions(current)}));
    });
    page.sendSceneState=next=>ws.send(JSON.stringify({type:"state",state:next}));
    ws.send(JSON.stringify({ type: "state", state:current, sceneVersions:sceneVersions(current) }));
  });
  await page.route("**/*", route => {
    const url = new URL(route.request().url());
    if(url.href===chat||url.href===other)return route.fulfill({contentType:"text/html",body:url.href===other?opaqueShell:shell});
    if (url.origin !== origin) return route.abort();
    if (url.pathname === "/api/state/fixture") return route.fulfill({ json: {state} });
    if (url.pathname.includes("/api/")) {
      return route.fulfill({ json: { authenticated: true, user: { role: "user" }, assets: [], channels: [], connections: [], state } });
    }
    const renderOutput = url.pathname === "/output/fixture";
    const file = renderOutput || url.pathname === "/studio/fixture" ? "index.html" : url.pathname.slice(1);
    if (!/^[a-z0-9_.-]+$/i.test(file) && !/^bl-visual\/(visual\.css|theme\.js|font\.woff2)$/.test(file)) return route.abort();
    try {
      let body = file.endsWith(".woff2")?readFileSync(path.join(root,file)):readFileSync(path.join(root, file), "utf8");
      if (renderOutput) body = body.replace("</head>", "<script>window.__BOB_LOST_OUTPUT_BOOT__="+JSON.stringify(state)+"</script></head>");
      return route.fulfill({ contentType: file.endsWith(".woff2")?"font/woff2":mime[path.extname(file)] || "text/plain", body });
    } catch { return route.fulfill({ status: 404, body: "Not found" }); }
  });
  return page;
}

async function pixels(page, iframe) {
  const data = (await iframe.screenshot({type:"png"})).toString("base64");
  return page.evaluate(async data => {
    const image = new Image();
    image.src = "data:image/png;base64," + data;
    await image.decode();
    const c = document.createElement("canvas");
    c.width = image.width;
    c.height = image.height;
    const ctx = c.getContext("2d");
    ctx.drawImage(image, 0, 0);
    return [...ctx.getImageData(Math.floor(c.width/2), Math.floor(c.height*.7), 1, 1).data];
  }, data);
}

async function verify(page, selector, label, strictColorControl = false) {
  const v2=selector==="#stage"||selector==="#output";
  const chatFrame = page.locator(selector + ' iframe[src*="/widgets/chat-box/"]');
  const otherFrame = page.locator(selector + ' iframe[src*="/widgets/alert-box/"]');
  await chatFrame.waitFor({state:"visible"});
  await otherFrame.waitFor({state:"visible"});
  await chatFrame.contentFrame().locator("p").waitFor();
  await otherFrame.contentFrame().locator("p").waitFor();
  if (selector !== "#output") {
    await page.waitForFunction(selector => document.querySelector(selector + ' iframe[src*="/widgets/chat-box/"]')?.style.transform.startsWith("scale("), selector);
  }
  await page.evaluate(selector => {
    const stage = document.querySelector(selector);
    document.documentElement.style.colorScheme = "dark";
    // Underlying orange art makes white/transparent iframe pixels distinguishable.
    // !important also overrides the deliberately transparent output stage in the fixture.
    stage.style.setProperty("background", "#ff6600", "important");
    for (const frame of stage.querySelectorAll("iframe")) {
      if (frame.parentElement === stage || frame.parentElement.id === "outputCanvas") continue;
      frame.parentElement.style.setProperty("background", "transparent", "important");
    }
  }, selector);
  const sample = await pixels(page, chatFrame);
  // Fractional mobile scaling can round an RGB channel by one in the screenshot.
  // Keep alpha exact and reject opaque white/black backgrounds by a wide margin.
  assert.equal(sample[3], 255, label + ": underlying artwork alpha");
  assert.ok([255, 102, 0].every((value, i) => Math.abs(sample[i] - value) <= 1),
    label + ": underlying artwork should show through Chat Box: " + sample);
  // In desktop's deterministic dark fixture the untouched non-chat frame stays white.
  // Also check the untouched style and viewport in mobile emulation.
  if (strictColorControl || v2) assert.deepEqual(await pixels(page, otherFrame), [255, 255, 255, 255], label + ": other widget left unchanged");
  assert.equal(await chatFrame.evaluate(el => el.style.colorScheme), "light");
  assert.equal(await otherFrame.evaluate(el => el.style.colorScheme),"light");
  const otherViewport=await otherFrame.contentFrame().locator("p").evaluate(()=>[innerWidth,innerHeight]);
  assert.deepEqual(otherViewport,[640,360],label+": explicit viewport preserved across renderers");
  if(selector==="#stage") assert.equal(await chatFrame.getAttribute("sandbox"),"allow-scripts");
  const dims = await chatFrame.contentFrame().locator("p").evaluate(p => ({
    viewportWidth: innerWidth, font: getComputedStyle(p).fontSize, lineWidth: Math.round(p.getBoundingClientRect().width)
  }));
  const bounds = await chatFrame.boundingBox();
  const portrait = state.scenes[0].orientation === "portrait";
  const expected = portrait ? 432 : 768;
  assert.equal(dims.viewportWidth, expected, label + ": iframe uses the same viewport width as the Web Source");
  assert.ok(dims.lineWidth < dims.viewportWidth, label + ": entire artificial line fits");
  assert.equal(dims.font, "12px", label + ": widget font setting untouched");
  if (selector !== "#output") {
    const visible = await chatFrame.evaluate(frame => {
      const r=frame.getBoundingClientRect(),wrap=frame.closest("[data-layer]")||frame.parentElement;
      const touched = document.elementFromPoint(r.left + r.width/2, r.top + r.height/2);
      return { target: touched === wrap || (touched !== frame && wrap.contains(touched)),
        w: r.width, h: r.height, clientWidth: wrap.clientWidth, clientHeight: wrap.clientHeight };
    });
    assert.ok(visible.target, label+": frame does not intercept editor touches");
    assert.ok(Math.abs(visible.w-visible.clientWidth)<=1 && Math.abs(visible.h-visible.clientHeight)<=1, label+": displayed frame remains inside its layer");
    const otherW = await otherFrame.contentFrame().locator("p").evaluate(() => innerWidth);
    assert.equal(otherW,640,label+": widget logical viewport");
  }
  console.log(label + ": transparency and negative control passed", { ...dims, displayedWidth: Math.round(bounds.width) });
}

(async () => {
  const browser = await chromium.launch(process.env.CHROME_PATH
    ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" });
  try {
    for (const [orientation,width,height,mobile] of [["landscape",520,760,false],["landscape",412,915,true],["landscape",915,420,true],["portrait",412,915,true]]) {
      state.scenes[0].orientation = orientation;
      const studio = await fixture(browser, false, {width,height}, mobile);
      await studio.goto(origin + "/studio/fixture", {waitUntil:"domcontentloaded"});
      const menu = studio.locator("#studioHamburgerButton");
      const scenes = studio.locator('#studioMenuDrawer [data-page="scenes"]');
      await menu[mobile ? "tap" : "click"]();
      await scenes[mobile ? "tap" : "click"]();
      await verify(studio, "#editorStage", "Editor Cenas " + orientation + " " + width + "×" + height, !mobile);
      const external=studio.locator('#editorStage iframe[src*="/widgets/alert-box/"]');
      await external.evaluate(el=>el.previewAlive=true);
      await external.locator("..").click();
      await studio.waitForFunction(()=>document.querySelector('#editorStage iframe[src*="/widgets/alert-box/"]')?.previewAlive===true);
      assert.equal(await external.evaluate(el=>el.previewAlive),true);
      // Drag a real resize handle: the document and its explicit viewport stay alive.
      const wrap=external.locator("..");
      const handle=wrap.locator(".resize-se");
      await handle.waitFor({state:"visible"});
      const before=await wrap.boundingBox(), h=await handle.boundingBox();
      await studio.mouse.move(h.x+h.width/2,h.y+h.height/2); await studio.mouse.down();
      await studio.mouse.move(h.x+h.width/2-12,h.y+h.height/2-9,{steps:4});await studio.mouse.up();
      await studio.waitForFunction(({w,h})=>{
        const frame=document.querySelector('#editorStage iframe[src*="/widgets/alert-box/"]');
        const r=frame?.parentElement.getBoundingClientRect();return frame?.previewAlive&&r.width<w-3&&r.height<h-3;
      },{w:before.width,h:before.height});
      assert.deepEqual(await external.contentFrame().locator("p").evaluate(()=>[innerWidth,innerHeight]),[640,360]);
      await studio.waitForFunction(()=>{
        const el=document.querySelector('#editorStage iframe[src*="/widgets/alert-box/"]');
        if(!el)return false;const a=el.getBoundingClientRect(),b=el.parentElement.getBoundingClientRect();
        return Math.abs(a.width-b.width)<=2&&Math.abs(a.height-b.height)<=2;
      });
      console.log("PASS compact widget selection + corner resize: same iframe and viewport");
      await studio.goto(origin + "/scene-editor.html?room=fixture", {waitUntil:"domcontentloaded"});
      await verify(studio, "#stage", "Editor tela cheia " + orientation + " " + width + "×" + height, !mobile);
      const fullWidget=studio.locator('#stage iframe[src*="/widgets/alert-box/"]');
      await fullWidget.evaluate(el=>el.fullAlive=true);
      const part=fullWidget.locator('xpath=ancestor::*[@data-layer]');
      await part.click();
      const corner=studio.locator('#selection [data-edge="se"]');
      await corner.waitFor();
      const rect=await part.boundingBox(),ch=await corner.boundingBox();
      await studio.mouse.move(ch.x+ch.width/2,ch.y+ch.height/2); await studio.mouse.down();
      await studio.mouse.move(ch.x+ch.width/2-12,ch.y+ch.height/2-9,{steps:4});await studio.mouse.up();
      await studio.waitForFunction(({w,h})=>{
        const el=document.querySelector('#stage iframe[src*="/widgets/alert-box/"]');
        const p=el?.closest("[data-layer]")?.getBoundingClientRect();return el?.fullAlive&&p.width<w-3&&p.height<h-3;
      },{w:rect.width,h:rect.height});
      assert.deepEqual(await fullWidget.contentFrame().locator("p").evaluate(()=>[innerWidth,innerHeight]),[640,360]);
      console.log("PASS fullscreen widget resize: same iframe and viewport");
      if (orientation === "portrait") {
        const widget = studio.locator('#stage iframe[src*="/widgets/chat-box/"]');
        const initial = await widget.boundingBox();
        await widget.evaluate(el => el.previewAlive = true);
        await studio.getByRole("button",{name:"Camadas",exact:true}).tap();
        await studio.waitForFunction(initialWidth => {
          const el=document.querySelector('#stage iframe[src*="/widgets/chat-box/"]');
          return el && el.getBoundingClientRect().width < initialWidth-5;
        }, initial.width);
        assert.equal(await widget.evaluate(el => el.previewAlive), true);
        await verify(studio, "#stage", "Propriedades com viewport menor");
      }
      await studio.close();
      const output = await fixture(browser, true);
      await output.goto(origin + "/output/fixture", {waitUntil:"domcontentloaded"});
      await verify(output, "#output", "Saída Web Source "+orientation, true);
      const outWidget=output.locator('#output iframe[src*="/widgets/alert-box/"]');
      const beforeOutput=await outWidget.boundingBox();await outWidget.evaluate(el=>el.outputAlive=true);
      const changed=structuredClone(state);changed.layers[1].width=25;changed.layers[1].height=30;
      output.sendSceneState(changed);
      await output.waitForFunction(w=>{
        const el=document.querySelector('#output iframe[src*="/widgets/alert-box/"]');
        return el?.outputAlive&&el.getBoundingClientRect().width<w-5;
      },beforeOutput.width);
      assert.deepEqual(await outWidget.contentFrame().locator("p").evaluate(()=>[innerWidth,innerHeight]),[640,360]);
      console.log("PASS output geometry update: same iframe and viewport");
      await output.close();
    }
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
