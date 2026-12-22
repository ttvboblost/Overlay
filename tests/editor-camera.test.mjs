import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const js=readFileSync(new URL("../public/scene-editor.js",import.meta.url),"utf8");
const html=readFileSync(new URL("../public/scene-editor.html",import.meta.url),"utf8");
test("Editor camera starts only from the dedicated local action and supports facing and fit",()=>{
 const occurrences=[...js.matchAll(/renderer\.startCamera\(/g)];
 assert.equal(occurrences.length,1);
 assert.match(js,/Abrir prévia da câmera/);
 assert.match(js,/"user","Frontal"/);
 assert.match(js,/"environment","Traseira"/);
 assert.match(js,/renderer\.stopCamera\(l\.id\)/);
 assert.match(js,/pagehide.*renderer\.destroy\(\)/);
});
test("Editor camera errors are announced inline without covering actions",()=>{
 assert.match(html,/id="notice" role="status" aria-live="polite"/);
 assert.match(js,/sourceMessages\.get\(selected\)\?\.message/);
 assert.doesNotMatch(html,/class="toast"/);
});
