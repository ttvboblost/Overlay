"use strict";
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright-core");

const origin = "http://127.0.0.1:38004";
const makeLayer = (id, name, sceneId = "main", extras = {}) => ({
  id, name, sceneId, text: name, type: "text", x: 50, y: 50,
  width: 45, height: 50, visible: true, locked: false, ...extras
});
const initial = {
  currentScene: "main",
  scenes: [{ id: "main", name: "Cena" }, { id: "other", name: "Outra cena" }],
  layers: [
    makeLayer("bottom", "Base"),
    makeLayer("other0", "Outra base", "other"),
    makeLayer("hidden", "Oculta", "main", { visible: false }),
    makeLayer("other1", "Outra em cima", "other"),
    makeLayer("target", "Texto <Cartão>"),
    makeLayer("locked", "Camada bloqueada", "main", { locked: true, x: 10, y: 20, width: 14, height: 20 }),
    makeLayer("top", "Topo", "main", { x: 85, y: 20, width: 14, height: 20 })
  ],
  deck: ["main","other"],
  settings: { unrelated: true }
};
const mime = { ".js": "text/javascript", ".svg": "image/svg+xml", ".css": "text/css", ".html": "text/html" };
const fromIds = ids => ({ ...initial, layers: ids.map(id => initial.layers.find(layer => layer.id === id)) });
const stable1 = fromIds(["bottom","other0","target","other1","hidden","locked","top"]);
const stable2 = fromIds(["target","other0","bottom","other1","hidden","locked","top"]);

async function runAt(browser, viewport, verifyOutput) {
  let saved = structuredClone(initial);
  const writes = [];
  const page = await browser.newPage({ viewport, isMobile: true, hasTouch: true, reducedMotion: "reduce", serviceWorkers: "block" });
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on("pageerror", err => errors.push(err.message));
  await page.routeWebSocket(url => url.pathname === "/ws/fixture", ws => {
    ws.onMessage(raw => {
      const message = JSON.parse(raw);
      if (message.type !== "update") return;
      saved = message.state;
      writes.push(saved);
      ws.send(JSON.stringify({ type: "saved" }));
    });
    ws.send(JSON.stringify({ type: "state", state: saved }));
  });
  await page.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === "/api/state/fixture") return route.fulfill({ json: { state: saved } });
    const isOutput = url.pathname === "/output/fixture";
    const file = isOutput ? "index.html" : url.pathname.slice(1);
    if (!/^[a-z0-9_.-]+$/i.test(file)) return route.abort();
    try {
      let body = readFileSync(file === "scene-editor.html" && process.env.EDITOR_HTML
        ? process.env.EDITOR_HTML : path.join("public", file), "utf8");
      if (isOutput) body = body.replace("</head>", "<script>window.__BOB_LOST_OUTPUT_BOOT__="+JSON.stringify(saved)+"</script></head>");
      return route.fulfill({ contentType: mime[path.extname(file)] || "text/plain", body });
    } catch { return route.fulfill({ status: 404, body: "Not found" }); }
  });
  const open = () => page.goto(origin + "/scene-editor.html?room=fixture");
  const sceneRows = () => page.locator("#sideContent .layer-name").evaluateAll(items => items.map(item => item.dataset.select));
  const row = id => page.locator('.layer-row:has([data-select="'+id+'"])');
  const orderButton = (id, direction) => row(id).locator('[data-order-step="'+direction+'"]');
  const openLayers = () => page.locator("#mobileLayers").tap();
  const tapAndSave = async (control, expected, count) => {
    await control.tap();
    await page.waitForFunction(() => document.getElementById("save").textContent === "SALVO ✓");
    assert.equal(writes.length, count);
    assert.deepEqual(saved, expected); // No settings, positions or other scenes can change.
    assert.deepEqual(await sceneRows(), expected.layers.filter(layer => layer.sceneId === "main").map(layer => layer.id).reverse());
  };
  const visibleAtCenter = () => page.locator("#stage").evaluate(stage => {
    const b = stage.getBoundingClientRect();
    return document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2)?.closest(".layer")?.dataset.id;
  });
  try {
    await open();
    await openLayers();
    await row("target").waitFor();
    assert.deepEqual(await sceneRows(), ["top","locked","target","hidden","bottom"]);
    assert.equal(await orderButton("target", -1).count(), 1, "fullscreen must have send backward control");
    assert.ok(await orderButton("top", 1).isDisabled());
    assert.ok(await orderButton("bottom", -1).isDisabled());
    assert.ok(await orderButton("locked", -1).isDisabled());
    assert.ok(await orderButton("locked", 1).isDisabled());
    assert.match(await orderButton("target", -1).getAttribute("aria-label"), /para trás: Texto <Cartão>/);
    const hit = await orderButton("target", -1).boundingBox();
    assert.ok(hit.height >= 44 && hit.width >= 44 && hit.x >= 0 && hit.x + hit.width <= viewport.width + 1);
    await row("target").locator(".layer-name").tap();
    assert.equal(await page.locator("#pName").inputValue(), "Texto <Cartão>");
    await page.locator('.tabs [data-tab="layers"]').tap();
    assert.deepEqual(writes, []);

    await tapAndSave(orderButton("target", -1), stable1, 1);
    await tapAndSave(orderButton("target", -1), stable2, 2);
    assert.ok(await orderButton("target", -1).isDisabled());
    assert.equal(await page.locator('#stage [data-id="target"]').evaluate(el => el.classList.contains("selected")), true);
    assert.equal(await visibleAtCenter(), "bottom", "a selected lower layer must not cover the real front layer");
    await row("target").locator(".layer-name").tap();
    assert.equal(await page.locator("#pName").inputValue(), "Texto <Cartão>", "occluded layer remains editable from list");
    await page.locator('.tabs [data-tab="layers"]').tap();

    await tapAndSave(page.locator("#undo"), stable1, 3);
    await tapAndSave(page.locator("#redo"), stable2, 4);
    await tapAndSave(orderButton("target", 1), stable1, 5);
    await tapAndSave(page.locator("#undo"), stable2, 6);

    await page.reload();
    await openLayers();
    await row("target").waitFor();
    assert.deepEqual(await sceneRows(), ["top","locked","hidden","bottom","target"]);
    assert.equal(writes.length, 6, "opening the saved scene doesn't write");
    if (verifyOutput) {
      await page.goto(origin + "/output/fixture");
      await page.locator("#output .layer-out").first().waitFor();
      const visualStack = await page.locator("#output .layer-out").evaluateAll(nodes =>
        nodes.map(node => [node.textContent, Number(node.style.zIndex)]));
      assert.deepEqual(visualStack, [["Texto <Cartão>",1],["Base",2],["Camada bloqueada",3],["Topo",4]]);
    }
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
}

(async () => {
  const browser = await chromium.launch(process.env.CHROME_PATH
    ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" });
  try {
    await runAt(browser, {width:320,height:568}, true);
    await runAt(browser, {width:568,height:320}, false);
    console.log("Fullscreen Camadas: 2 touch viewports; front/back, hidden and locked, interleaved scenes, undo/redo and reload; matching output order");
  } finally { await browser.close(); }
})().catch(err => { console.error(err); process.exitCode = 1; });
