import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("../server.js", import.meta.url), "utf8");

test("output page logs do not include the private room URL", () => {
  const lines = source.split("\n").filter(line => line.includes('console.log("[OUTPUT] page requested"'));
  assert.equal(lines.length, 1);
  assert.match(lines[0], /console\.log\("\[OUTPUT\] page requested"\);/);
});

test("output/audio WebSocket logs include the client type, not the room key", () => {
  const lines = source.split("\n").filter(line => line.includes('console.log("[OUTPUT] websocket upgrade requested"'));
  assert.equal(lines.length, 1);
  assert.match(lines[0], /console\.log\("\[OUTPUT\] websocket upgrade requested",\s*clientType\);/);
});
