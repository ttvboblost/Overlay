import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const serverSource = await readFile(new URL("../server.js", import.meta.url), "utf8");

test("Studio state sanitizer preserves selected camera stream IDs", () => {
  assert.match(serverSource, /cameraStreamId:type===\"camera\"\?String\(layer\?\.cameraStreamId\|\|\"camera\"\)\.slice\(0,64\):\"\"/);
});
