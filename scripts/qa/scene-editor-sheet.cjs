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
    src: "data:image/svg+xml," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="2000" height="1100"><rect width="2000" height="1100" fill="navy"/></svg>')
  }]
};
const markup = readFileSync(process.env.EDITOR_HTML || "public/scene-editor.html", "utf8");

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
        await page.route("**/*", route => route.request().isNavigationRequest()
          ? route.fulfill({ contentType: "text/html", body: markup }) : route.abort());
        await page.routeWebSocket("**/ws/fixture?type=studio", ws => {
          ws.onMessage(raw => writes.push(JSON.parse(raw)));
          ws.send(JSON.stringify({ type: "state", state }));
        });
        await page.goto(base + "/scene-editor.html?room=" + room);
        await page.locator("#stage .selected .handle").first().waitFor();
        const fullStage = await page.locator("#stage").boundingBox();
        await page.locator("#mobileProps").tap();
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
        assert.ok(Math.abs(geometry.ratio - 20 / 11) < 0.035, JSON.stringify({ viewport, geometry }));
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
        await page.waitForFunction(() => document.getElementById("connection").textContent === "Salvando…");
        assert.equal(await page.locator("#side").evaluate(sheet => sheet.classList.contains("open")), false);
        assert.equal(writes.length, 1);
        assert.deepEqual(writes[0], { type: "update", state });
        assert.deepEqual(errors, []);
      } finally {
        await page.close();
      }
    }
    console.log("Scene editor sheet: 4 mobile viewports, geometry, hit-testing, scroll, close and apply");
  } finally {
    await browser.close();
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
