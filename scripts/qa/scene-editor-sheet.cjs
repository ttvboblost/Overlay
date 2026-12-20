"use strict";
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { chromium } = require("playwright-core");

const base = "http://127.0.0.1:38000";
const room = "fixture";
const state = {
  currentScene: "chat",
  scenes: [{ id: "chat", name: "Chat", orientation: "landscape" }],
  layers: [{
    id: "backdrop", sceneId: "chat", name: "Fundo",
    type: "image", x: 0, y: 0, width: 100, height: 100, locked: true, visible: true,
    src: "data:image/svg+xml," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="1920" height="1080"><rect width="1920" height="1080" fill="navy"/></svg>')
  }]
};
const markup = readFileSync(process.env.EDITOR_HTML || "public/scene-editor.html", "utf8");
const core = readFileSync("public/studio-core.js", "utf8");
function near(actual, expected, label) {
  assert.ok(Math.abs(actual - expected) < 1, label + ": " + actual + " ≠ " + expected);
}
async function stageCentered(page) {
  const shift = await page.locator("#stage").evaluate(stage => {
    const wrap = stage.parentElement, r = stage.getBoundingClientRect(), w = wrap.getBoundingClientRect();
    const pad = getComputedStyle(wrap), px = name => parseFloat(pad[name]) || 0;
    return { x: r.left + r.width / 2 - (w.left + (w.width + px("paddingLeft") - px("paddingRight")) / 2),
      y: r.top + r.height / 2 - (w.top + (w.height + px("paddingTop") - px("paddingBottom")) / 2) };
  });
  near(shift.x, 0, "centralização horizontal");
  near(shift.y, 0, "centralização vertical");
}

async function run() {
  const browser = await chromium.launch(process.env.CHROME_PATH
    ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" });
  try {
    for (const viewport of [
      { width: 360, height: 800 },
      { width: 412, height: 915 },
      { width: 320, height: 568 },
      { width: 568, height: 320 }
    ]) {
      const page = await browser.newPage({ viewport, hasTouch: true, isMobile: true, reducedMotion: "reduce" });
      try {
        const errors = [];
        const writes = [];
        page.on("pageerror", error => errors.push(error.message));
        await page.route("**/*", route => {
          if (route.request().isNavigationRequest()) return route.fulfill({ contentType: "text/html", body: markup });
          if (new URL(route.request().url()).pathname === "/studio-core.js") return route.fulfill({ contentType: "text/javascript", body: core });
          if (route.request().url().startsWith("data:image/")) return route.continue();
          return route.abort();
        });
        await page.routeWebSocket("**/ws/fixture?type=studio", ws => {
          ws.onMessage(raw => { writes.push(JSON.parse(raw)); ws.send(JSON.stringify({ type: "saved" })); });
          ws.send(JSON.stringify({ type: "state", state }));
        });
        await page.goto(base + "/scene-editor.html?room=" + room);
        const backdrop = page.locator('#stage [data-id="backdrop"]');
        await backdrop.waitFor();
        const fullStage = await page.locator("#stage").boundingBox();
        const initial = await backdrop.boundingBox();
        near(initial.x, fullStage.x - fullStage.width / 2, "X0 preservado");
        near(initial.y, fullStage.y - fullStage.height / 2, "Y0 preservado");
        await stageCentered(page);
        await page.locator("#mobileProps").tap();
        await stageCentered(page);
        const geometry = await page.evaluate(() => {
          const stage = document.querySelector("#stage").getBoundingClientRect();
          const sheet = document.querySelector("#side").getBoundingClientRect();
          const tabs = [...document.querySelectorAll(".tabs button")].map(button => {
            const rect = button.getBoundingClientRect();
            return document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2) === button;
          });
          const scroll = document.querySelector("#sideContent");
          return { stageBottom: stage.bottom, sheetTop: sheet.top, ratio: stage.width / stage.height,
            tabs, canScroll: scroll.scrollHeight > scroll.clientHeight };
        });
        assert.ok(geometry.stageBottom <= geometry.sheetTop, JSON.stringify({ viewport, geometry }));
        assert.ok(Math.abs(geometry.ratio - 16 / 9) < 0.035, JSON.stringify({ viewport, geometry }));
        assert.deepEqual(geometry.tabs, [true, true, true]);
        assert.equal(geometry.canScroll, true);
        await page.locator('.tabs [data-tab="layers"]').tap();
        await page.locator('[data-select="backdrop"]').tap();
        await page.locator("#pW").waitFor();
        assert.equal(await page.locator("#pW").inputValue(), "100");
        await page.locator("#closePanel").tap();
        assert.equal(await page.locator("#side").evaluate(sheet => sheet.classList.contains("open")), false);
        assert.deepEqual(await page.locator("#stage").boundingBox(), fullStage);
        assert.deepEqual(writes, []);
        await page.locator("#mobileProps").tap();
        await page.locator("#savePanel").tap();
        await page.waitForFunction(() => document.getElementById("save").textContent === "SALVO ✓");
        assert.equal(await page.locator("#side").evaluate(sheet => sheet.classList.contains("open")), false);
        assert.equal(writes.length, 1);
        assert.deepEqual(writes[0], { type: "update", state });
        await page.locator("#mobileProps").tap();
        const fill = page.locator("#fillLayer");
        assert.ok(await fill.isDisabled());
        await page.locator("#pLock").uncheck();
        assert.ok(await fill.isEnabled());
        await fill.tap();
        await page.waitForFunction(() => document.getElementById("save").textContent === "SALVO ✓");
        const filled = { ...state.layers[0], x: 50, y: 50, width: 100, height: 100, locked: false };
        assert.deepEqual(writes.at(-1), { type: "update", state: { ...state, layers: [filled] } });
        const stageBox = await page.locator("#stage").boundingBox();
        const fillBox = await backdrop.boundingBox();
        for (const key of ["x","y","width","height"]) near(fillBox[key], stageBox[key], "preenchimento " + key);
        await page.locator("#closePanel").tap();
        await page.locator("#orientation").tap();
        await page.locator("#stage.portrait").waitFor();
        const portrait = await page.locator("#stage").boundingBox();
        assert.ok(Math.abs(portrait.width / portrait.height - 9 / 16) < .025);
        await stageCentered(page);
        assert.deepEqual(errors, []);
      } finally {
        await page.close();
      }
    }
    console.log("Scene editor sheet: 4 mobile viewports, centered 16:9/9:16, legacy geometry preserved, opt-in fill, hit-testing and scroll");
  } finally {
    await browser.close();
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
