"use strict";
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright-core");

const origin = "http://127.0.0.1:38002";
const chat = "https://streamlabs.com/widgets/chat-box/v1/synthetic-fixture";
const other = "https://streamlabs.com/widgets/alert-box/v1/synthetic-fixture";
const text = "Uma mensagem sintética longa de tamanho fixo no chat de teste";
const shell = '<!doctype html><html style="color-scheme:normal;background:transparent"><style>body{margin:0;background:transparent;overflow:hidden;font:12px sans-serif}p{width:max-content;margin:0;white-space:nowrap}</style><p>' + text + '</p>';
const state = {
  currentScene: "chat",
  scenes: [{ id: "chat", name: "Chat de teste", orientation: "landscape" }],
  layers: [chat,other].map((src,i) => ({
    id: "widget" + i, sceneId: "chat", name: i === 0 ? "Chat" : "Alertas", type: "iframe", src,
    x: i === 0 ? 25 : 75, y: 50, width: 40, height: 50, visible: true
  })),
  deck: [], settings: {}
};
const mime = { ".js": "text/javascript", ".svg": "image/svg+xml", ".css": "text/css", ".html": "text/html" };
const root = path.resolve(process.env.STUDIO_PUBLIC || "public");

async function fixture(browser, output) {
  const page = await browser.newPage({ colorScheme: "dark",
    viewport: output ? { width: 1280, height: 720 } : { width: 520, height: 760 }, serviceWorkers: "block" });
  page.setDefaultTimeout(8000);
  await page.routeWebSocket(url => url.pathname === "/ws/fixture", ws => {
    ws.onMessage(() => {});
    ws.send(JSON.stringify({ type: "state", state }));
  });
  await page.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.href === chat || url.href === other) return route.fulfill({ contentType: "text/html", body: shell });
    if (url.origin !== origin) return route.abort();
    if (url.pathname === "/api/state/fixture") return route.fulfill({ json: {state} });
    if (url.pathname.includes("/api/")) {
      return route.fulfill({ json: { authenticated: true, user: { role: "user" }, assets: [], channels: [], connections: [], state } });
    }
    const renderOutput = url.pathname === "/output/fixture";
    const file = renderOutput || url.pathname === "/studio/fixture" ? "index.html" : url.pathname.slice(1);
    if (!/^[a-z0-9_.-]+$/i.test(file)) return route.abort();
    try {
      let body = readFileSync(path.join(root, file), "utf8");
      if (renderOutput) body = body.replace("</head>", "<script>window.__BOB_LOST_OUTPUT_BOOT__="+JSON.stringify(state)+"</script></head>");
      return route.fulfill({ contentType: mime[path.extname(file)] || "text/plain", body });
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

async function verify(page, selector, label) {
  const chatFrame = page.locator(selector + ' iframe[src*="/widgets/chat-box/"]');
  const otherFrame = page.locator(selector + ' iframe[src*="/widgets/alert-box/"]');
  await chatFrame.waitFor({state:"visible"});
  await otherFrame.waitFor({state:"visible"});
  await chatFrame.contentFrame().locator("p").waitFor();
  await otherFrame.contentFrame().locator("p").waitFor();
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
  assert.deepEqual(sample, [255, 102, 0, 255], label + ": underlying artwork should show through Chat Box");
  assert.deepEqual(await pixels(page, otherFrame), [255, 255, 255, 255], label + ": other widget left unchanged");
  assert.equal(await chatFrame.evaluate(el => el.style.colorScheme), "light");
  assert.equal(await otherFrame.evaluate(el => el.style.colorScheme), "");
  const dims = await chatFrame.contentFrame().locator("p").evaluate(p => ({
    viewportWidth: innerWidth, font: getComputedStyle(p).fontSize, lineWidth: Math.round(p.getBoundingClientRect().width)
  }));
  const bounds = await chatFrame.boundingBox();
  assert.equal(dims.font, "12px", label + ": widget font setting untouched");
  console.log(label + ": transparency and negative control passed", { ...dims, displayedWidth: Math.round(bounds.width) });
}

(async () => {
  const browser = await chromium.launch(process.env.CHROME_PATH
    ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" });
  try {
    const studio = await fixture(browser, false);
    await studio.goto(origin + "/studio/fixture", {waitUntil:"domcontentloaded"});
    await studio.locator("#studioHamburgerButton").click();
    await studio.locator('#studioMenuDrawer [data-page="scenes"]').click();
    await verify(studio, "#editorStage", "Editor Cenas");
    await studio.goto(origin + "/scene-editor.html?room=fixture", {waitUntil:"domcontentloaded"});
    await verify(studio, "#stage", "Editor tela cheia");
    await studio.close();
    const output = await fixture(browser, true);
    await output.goto(origin + "/output/fixture", {waitUntil:"domcontentloaded"});
    await verify(output, "#output", "Saída web");
    await output.close();
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
