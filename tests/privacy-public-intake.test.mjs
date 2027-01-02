import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";
import express from "express";
import { registerPublicPrivacyIntake } from "../server/privacy-public-intake.js";

async function fixture(t, options = {}) {
  const app = express(), records = [];
  // Trap any accidental auth lookup, account association or provider action.
  app.use((req, _res, next) => {
    Object.defineProperty(req, "user", { get() { assert.fail("must not read account"); } });
    Object.defineProperty(req, "session", { get() { assert.fail("must not read session"); } });
    next();
  });
  const server = app.listen(0, "127.0.0.1");
  t.after(() => { server.closeAllConnections(); server.close(); });
  await once(server, "listening");
  const origin = "http://127.0.0.1:" + server.address().port;
  let clock = 1760000000000;
  const enabled = registerPublicPrivacyIntake(app, {
    enabled: true, fixtureOnly: true, origin, now: () => clock,
    sink: async record => { records.push(record); return true; },
    perClient: 10, ...options
  });
  assert.equal(enabled, options.enabled === false ? false : true);
  const post = (data, headers = {}, suffix = "") => fetch(origin + "/privacy/request" + suffix, {
    method: "POST", body: typeof data === "string" ? data : new URLSearchParams(data),
    headers: { "Content-Type": "application/x-www-form-urlencoded", Origin: origin,
      "Sec-Fetch-Site": "same-origin", ...headers }
  });
  return { origin, post, records, advance(ms) { clock += ms; } };
}
const payload = { contactEmail: "fixture-contact@example.invalid", category: "exclusao", requestText: "Solicitação fictícia de privacidade." };

test("prototype is inert by default and cannot be enabled for public origin", () => {
  assert.equal(registerPublicPrivacyIntake(null), false);
  assert.throws(() => registerPublicPrivacyIntake(express(), {
    enabled: true, fixtureOnly: true, origin: "https://bob-lost-studio.onrender.com", sink: async () => true
  }), /explicit loopback fixture/);
  assert.throws(() => registerPublicPrivacyIntake(express(), {
    enabled: true, fixtureOnly: false, origin: "http://127.0.0.1:9977", sink: async () => true
  }), /explicit loopback fixture/);
  assert.throws(() => registerPublicPrivacyIntake(express(), {
    enabled: true, fixtureOnly: true, origin: "http://127.0.0.1:9977"
  }), /explicit loopback fixture/);
});
test("disabled fixture exposes neither form nor sink", async t => {
  const f = await fixture(t, { enabled: false });
  assert.equal((await fetch(f.origin + "/privacy/request")).status, 404);
  assert.equal((await f.post(payload)).status, 404);
  assert.deepEqual(f.records, []);
});
test("signed-out form is no-store and only requests contact, type and bounded text", async t => {
  const f = await fixture(t);
  const response = await fetch(f.origin + "/privacy/request");
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("set-cookie"), null);
  assert.match(response.headers.get("cache-control"), /no-store/);
  assert.match(response.headers.get("content-security-policy"), /form-action 'self'/);
  const html = await response.text();
  assert.match(html, /method="post" action="\/privacy\/request"/);
  assert.match(html, /name="contactEmail".*maxlength="254"/);
  assert.match(html, /name="category"/);
  assert.match(html, /name="requestText" maxlength="1000"/);
  assert.doesNotMatch(html, /type="file"|type="password"|name="account|<script/);
});
test("unverified signed-out receipt cannot reveal which account exists or execute deletion", async t => {
  const f = await fixture(t);
  const a = await f.post(payload, { Cookie: "irrelevant=test-cookie" });
  const b = await f.post({ ...payload, contactEmail: "someone-else@example.invalid" });
  assert.equal(a.status, 202);
  assert.equal(b.status, 202);
  assert.equal(a.headers.get("set-cookie"), null);
  assert.match(a.headers.get("cache-control"), /no-store/);
  const message = await a.text();
  assert.equal(message, await b.text());
  assert.match(message, /Nenhum dado foi alterado/);
  assert.doesNotMatch(message, /example\.invalid/);
  assert.equal(f.records.length, 2);
  for (const record of f.records) {
    assert.equal(record.verificationStatus, "unverified");
    assert.equal(record.category, "exclusao"); // category only, NOT an executed action
    assert.equal(record.requestText, payload.requestText);
    assert.match(record.requestId, /^[a-f0-9-]{36}$/);
    assert.deepEqual(Object.keys(record).sort(), ["requestId", "receivedAt", "verificationStatus", "contactEmail", "category", "requestText"].sort());
  }
  assert.notEqual(f.records[0].requestId, f.records[1].requestId);
});
test("untrusted origin, fetch site and query are rejected without intake", async t => {
  const f = await fixture(t);
  assert.equal((await f.post(payload, { Origin: "https://foreign.invalid" })).status, 403);
  assert.equal((await f.post(payload, { Origin: "null" })).status, 403);
  assert.equal((await f.post(payload, { "Sec-Fetch-Site": "cross-site" })).status, 403);
  assert.equal((await f.post(payload, {}, "?account=other")).status, 400);
  assert.equal((await fetch(f.origin + "/privacy/request?account=other")).status, 400);
  const absent = await fetch(f.origin + "/privacy/request", {
    method: "POST", body: new URLSearchParams(payload)
  });
  assert.equal(absent.status, 403);
  assert.deepEqual(f.records, []);
});
test("malformed, duplicate, extra, oversized, multipart and JSON fields never reach the sink", async t => {
  const f = await fixture(t);
  for (const data of [
    { ...payload, contactEmail: "invalid" }, { ...payload, category: "admin" },
    { ...payload, requestText: "" }, { ...payload, requestText: "x".repeat(1001) },
    { ...payload, requestText: "bad\u0000control" }
  ]) assert.equal((await f.post(data)).status, 400);
  assert.equal((await f.post("contactEmail=a%40example.invalid&contactEmail=b%40example.invalid&category=acesso")).status, 400);
  assert.equal((await f.post({ ...payload, accountEmail: "other@example.invalid" })).status, 413);
  assert.equal((await f.post("contactEmail=fixture%40example.invalid&category=acesso&requestText=" + "x".repeat(17000))).status, 413);
  assert.equal((await f.post(JSON.stringify(payload), { "Content-Type": "application/json" })).status, 415);
  assert.equal((await f.post("attachment bytes", { "Content-Type": "multipart/form-data; boundary=fixture" })).status, 415);
  assert.deepEqual(f.records, []);
});
test("local rate limit cannot be bypassed with forged forwarded addresses and resets at window", async t => {
  const f = await fixture(t, { perClient: 2, windowMs: 10_000 });
  assert.equal((await f.post(payload, { "X-Forwarded-For": "198.51.100.1" })).status, 202);
  assert.equal((await f.post(payload, { "X-Forwarded-For": "198.51.100.2" })).status, 202);
  const blocked = await f.post(payload, { "X-Forwarded-For": "198.51.100.3" });
  assert.equal(blocked.status, 429);
  assert.equal(blocked.headers.get("retry-after"), "10");
  assert.equal(f.records.length, 2);
  f.advance(10_000);
  assert.equal((await f.post(payload)).status, 202);
  assert.equal(f.records.length, 3);
});
test("global limit and no false receipt when local sink fails", async t => {
  let sinkCalls = 0;
  const f = await fixture(t, {
    globalLimit: 2, sink: async () => {
      sinkCalls++;
      if (sinkCalls === 1) throw new Error("PRIVATE-FIXTURE-error");
      return false;
    }
  });
  for (let i = 0; i < 2; i++) {
    const response = await f.post(payload);
    assert.equal(response.status, 503);
    const message = await response.text();
    assert.doesNotMatch(message, /PRIVATE-FIXTURE|example\.invalid|recebida para análise/);
  }
  assert.equal((await f.post(payload)).status, 429);
  assert.equal(sinkCalls, 2);
});
