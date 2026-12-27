"use strict";
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright-core");
const { applySceneEdit, sceneVersions } = require("../../server/scene-edit");

const origin = "http://127.0.0.1:38001";
const initial = {
  currentScene: "scene",
  scenes: [{ id: "scene", name: "Cena de teste", orientation: "landscape" }],
  layers: [{ id: "layer", sceneId: "scene", type: "text", text: "Camada de teste",
    x: 50, y: 50, width: 36, height: 45, visible: true, locked: false }],
  deck: [], settings: {}
};
const mime = { ".js": "text/javascript", ".svg": "image/svg+xml", ".css": "text/css", ".html": "text/html" };
const publicDir = path.resolve(process.env.STUDIO_PUBLIC || "public");
const directions = [
  ["e", 10, 6], ["w", -10, 6], ["n", 6, -10], ["s", 6, 10],
  ["se", 10, 10], ["nw", -10, -10], ["ne", 10, -10], ["sw", -10, 10]
];
const tolerance = 1.1;
function same(actual, expected, message, margin = tolerance) {
  assert.ok(Math.abs(actual - expected) <= margin, message + ": " + actual + " ≠ " + expected);
}
function assertWidthAndHeight(bounds, from, dx, dy, label) {
  if (!dx) same(bounds.x, from.x, label + " esquerda");
  if (!dy) same(bounds.y, from.y, label + " topo");
  if (dx > 0) same(bounds.x, from.x, label + " borda esquerda fixa");
  if (dx < 0) same(bounds.x + bounds.width, from.x + from.width, label + " borda direita fixa");
  if (dy > 0) same(bounds.y, from.y, label + " topo fixo");
  if (dy < 0) same(bounds.y + bounds.height, from.y + from.height, label + " base fixa");
}
async function browserFixture(browser, fullscreen, mobile) {
  const viewport = mobile ? { width: 412, height: 915 } : { width: 1120, height: 840 };
  const page = await browser.newPage({ viewport, isMobile: !!mobile, hasTouch: !!mobile, serviceWorkers: "block" });
  page.setDefaultTimeout(8000);
  let last = structuredClone(initial), writes = [], waiter;
  let connection;
  await page.routeWebSocket(url => url.pathname === "/ws/fixture", ws => {
    connection = ws;
    ws.onMessage(raw => {
      const msg = JSON.parse(raw);
      if (fullscreen) {
        if(msg.type!=="scene-edit")return;
        const result=applySceneEdit(last,msg,s=>s);
        assert.ok(result.state,result.error);
        last=result.state;
        writes.push(last);
        ws.send(JSON.stringify({type:"scene-edit-result",requestId:msg.requestId,ok:true,state:last,sceneVersions:sceneVersions(last)}));
        waiter?.();
        return;
      }
      if (msg.type !== "update") return;
      last = structuredClone(msg.state);
      writes.push(last);
      ws.send(JSON.stringify({ type: "saved" }));
      waiter?.();
    });
    ws.send(JSON.stringify({ type: "state", state: last, ...(fullscreen ? {sceneVersions:sceneVersions(last)}:{}) }));
  });
  await page.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === "/api/state/fixture") return route.fulfill({ json: { state: last } });
    if (url.pathname.includes("/api/")) return route.fulfill({ json: { authenticated: true, user: { role: "user" }, assets: [], channels: [], connections: [], state: last } });
    const file = url.pathname === "/studio/fixture" ? "index.html" : url.pathname.slice(1);
    if (!/^[a-z0-9_.-]+$/i.test(file) && !/^bl-visual\/(visual\.css|theme\.js|font\.woff2)$/.test(file)) return route.abort();
    try {
      return route.fulfill({ contentType: file.endsWith(".woff2")?"font/woff2":mime[path.extname(file)] || "text/plain", body: readFileSync(path.join(publicDir, file)) });
    } catch {
      return route.fulfill({ status: 404, body: "Not found" });
    }
  });
  await page.goto(origin + (fullscreen ? "/scene-editor.html?room=fixture" : "/studio/fixture"), { waitUntil: "domcontentloaded" });
  if (!fullscreen) {
    await page.locator("#studioHamburgerButton").click();
    await page.locator('#studioMenuDrawer [data-page="scenes"]').click();
  }
  const stage = page.locator(fullscreen ? "#stage" : "#editorStage");
  const item = stage.locator(fullscreen ? "[data-layer]" : ".editor-layer").first();
  await item.waitFor();
  async function select() {
    await item.click();
    await (fullscreen ? page.locator("#selection .h") : item.locator(".resize-handle")).first().waitFor();
  }
  await select();
  return {
    page, stage, item, select,
    async reset(value = initial) {
      last = structuredClone(value);
      writes = [];
      connection.send(JSON.stringify({ type: "state", state: last, ...(fullscreen ? {sceneVersions:sceneVersions(last)}:{}) }));
      await page.waitForFunction(({ w, h, x, y, fullscreen }) => {
        const el = document.querySelector(fullscreen ? "#stage [data-layer]" : "#editorStage .editor-layer");
        return el && parseFloat(el.style.width) === w && parseFloat(el.style.height) === h &&
          parseFloat(el.style.left) === x && parseFloat(el.style.top) === y;
      }, { w: last.layers[0].width, h: last.layers[0].height, x: last.layers[0].x, y: last.layers[0].y, fullscreen });
    },
    async waitForWrite() {
      if (writes.length) return writes.at(-1);
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("A alteração não foi enviada")), 4000);
        waiter = () => { clearTimeout(timer); waiter = undefined; resolve(); };
      });
      return writes.at(-1);
    },
    writes: () => writes
  };
}
async function drag(page, stage, item, handle, percentX, percentY, observe, finish = "up") {
  const target=(await stage.getAttribute("id"))==="stage" ? stage.locator('#selection [data-edge="'+handle+'"]') : item.locator(".resize-" + handle);
  const box = await target.boundingBox(), canvas = await stage.boundingBox();
  assert.ok(box && canvas, "alça e canvas visíveis para " + handle);
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  await page.keyboard.down("Alt");
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + canvas.width * percentX / 100, y + canvas.height * percentY / 100, { steps: 4 });
  await page.evaluate(() => new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  const during = await item.boundingBox();
  try { observe(during, canvas); }
  finally {
    if (finish === "cancel") {
      await target.dispatchEvent("pointercancel", { pointerId: 1, bubbles: true });
    }
    await page.mouse.up();
    await page.keyboard.up("Alt");
  }
  return { during, canvas };
}
async function run() {
  const browser = await chromium.launch(process.env.CHROME_PATH
    ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" });
  try {
    for (const fullscreen of [false, true]) {
    const fixture = await browserFixture(browser, fullscreen);
    const { page, stage, item } = fixture;
    for (const [handle, px, py] of directions) {
      await fixture.reset();
      const before = await item.boundingBox();
      const dx = handle.includes("e") ? 1 : handle.includes("w") ? -1 : 0;
      const dy = handle.includes("s") ? 1 : handle.includes("n") ? -1 : 0;
      const { during, canvas } = await drag(page, stage, item, handle, px, py, (bounds, box) => {
        assertWidthAndHeight(bounds, before, dx, dy, handle + " durante o gesto");
        same(bounds.width, before.width + dx * box.width * px / 100, handle + " largura");
        same(bounds.height, before.height + dy * box.height * py / 100, handle + " altura");
      });
      const saved = (await fixture.waitForWrite()).layers[0];
      same(saved.x, 50 + (dx ? px / 2 : 0), handle + " X salvo", .25);
      same(saved.y, 50 + (dy ? py / 2 : 0), handle + " Y salvo", .25);
      same(saved.width, 36 + dx * px, handle + " largura salva", .25);
      same(saved.height, 45 + dy * py, handle + " altura salva", .25);
      const after = await item.boundingBox();
      for (const key of ["x", "y", "width", "height"]) same(after[key], during[key], handle + " sem salto ao soltar " + key);
      assertWidthAndHeight(after, before, dx, dy, handle + " após soltar");
      assert.ok(canvas.width > 0);
    }
    await fixture.reset();
    if (fullscreen) {
      await page.getByRole("button",{name:"Ajustes",exact:true}).click();
      await page.getByLabel("Manter proporção",{exact:true}).check();
      await page.getByRole("button",{name:"Recolher painel"}).click();
      await page.waitForFunction(()=>document.getElementById("connection").dataset.state==="saved");
      await fixture.reset({ ...initial, layers:[{...initial.layers[0],keepAspectRatio:true}] });
    } else {
      await page.locator("#resizeMode").click();
      assert.match(await page.locator("#resizeMode").textContent(), /fixa/);
    }
    const lockedBefore = await item.boundingBox();
    await drag(page, stage, item, "se", 15, 5, bounds => {
      assertWidthAndHeight(bounds, lockedBefore, 1, 1, "proporção fixa");
      same(bounds.width / bounds.height, lockedBefore.width / lockedBefore.height, "proporção preservada", .05);
    });
    const saved = (await fixture.waitForWrite()).layers[0];
    await page.waitForFunction(fullscreen=>!fullscreen||document.getElementById("connection").dataset.state==="saved",fullscreen);
    same(saved.width / saved.height, 36 / 45, "proporção salva", .001);
    await page.locator(fullscreen ? "#save" : "#saveEditorNow").click();
    await page.waitForFunction(fullscreen => fullscreen ? document.getElementById("connection").dataset.state==="saved" : document.getElementById("saveEditorNow").textContent==="Salvo ✓", fullscreen);
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForFunction(({x,y,w,h,fullscreen})=>{
      const layer=document.querySelector(fullscreen ? "#stage [data-layer]" : "#editorStage .editor-layer");
      return layer&&Math.abs(parseFloat(layer.style.left)-x)<.01&&Math.abs(parseFloat(layer.style.top)-y)<.01&&
        Math.abs(parseFloat(layer.style.width)-w)<.01&&Math.abs(parseFloat(layer.style.height)-h)<.01;
    }, { x:saved.x, y:saved.y, w:saved.width, h:saved.height, fullscreen });
    if (!fullscreen) {
      await page.setViewportSize({ width: 568, height: 320 });
      await page.locator("#studioHamburgerButton").click();
      await page.locator('#studioMenuDrawer [data-page="scenes"]').click();
      await stage.waitFor();
      const fit = await stage.evaluate(el => {
        const r = el.getBoundingClientRect(), body = el.closest("#previewPanel").getBoundingClientRect();
        return { h: r.height, ratio: r.width / r.height, centerShift: r.left + r.width / 2 - body.left - body.width / 2 };
      });
      assert.ok(fit.h <= 161, "prévia curta não deve ficar maior que o viewport de paisagem");
      same(fit.ratio, 16/9, "proporção da prévia curta", .015);
      same(fit.centerShift, 0, "centro horizontal da prévia curta");
    }
    console.log((fullscreen ? "Fullscreen" : "Studio Scenes") + " editor: 8 handles, fixed ratio, persisted X/Y/width/height and reload");
    await page.close();
    }
    const mobile = await browserFixture(browser, true, true);
    const handle = await mobile.stage.locator('#selection [data-edge="e"]').boundingBox();
    const before = await mobile.item.boundingBox();
    const frame = await mobile.stage.boundingBox();
    const client = await mobile.page.context().newCDPSession(mobile.page);
    const x = Math.round(handle.x + handle.width / 2), y = Math.round(handle.y + handle.height / 2);
    await client.send("Input.dispatchTouchEvent", { type:"touchStart", touchPoints:[{ x, y }] });
    await client.send("Input.dispatchTouchEvent", { type:"touchMove", touchPoints:[{ x:Math.round(x+frame.width/10), y }] });
    await mobile.page.evaluate(() => new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    const touched = await mobile.item.boundingBox();
    await client.send("Input.dispatchTouchEvent", { type:"touchEnd", touchPoints:[] });
    assertWidthAndHeight(touched, before, 1, 0, "toque em Android emulado");
    assert.ok(touched.width > before.width + 10);
    const touchSaved = (await mobile.waitForWrite()).layers[0];
    same(touchSaved.x, 55, "X salvo com toque", .3);
    await mobile.page.close();
    console.log("Fullscreen editor: real browser touch input, west edge fixed, updated center saved");
  } finally {
    await browser.close();
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
