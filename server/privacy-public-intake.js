"use strict";

const express = require("express");
const { randomUUID } = require("node:crypto");

const ROUTE = "/privacy/request";
const CATEGORIES = new Set(["acesso", "correcao", "exclusao", "consentimento", "outro"]);
const FORM = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Solicitação sem login | Bob Lost Studio</title></head><body><main>
<h1>Solicitação de privacidade sem login</h1>
<p>Use um e-mail de contato ao qual você tenha acesso. Não informe senhas, tokens, chaves, documentos pessoais, dados de terceiros ou anexos. Apenas descreva o pedido.</p>
<p>A solicitação não confirma a identidade nem a existência de qualquer conta, não concede acesso e não altera ou exclui dados. Um operador precisa verificar a identidade e a abrangência antes de atender o pedido.</p>
<form method="post" action="${ROUTE}">
<p><label>E-mail de contato <input name="contactEmail" type="email" maxlength="254" autocomplete="email" required></label></p>
<p><label>Tipo de solicitação <select name="category" required><option value="acesso">Acesso ou cópia</option><option value="correcao">Correção</option><option value="exclusao">Exclusão</option><option value="consentimento">Consentimento</option><option value="outro">Outro</option></select></label></p>
<p><label>Descrição <textarea name="requestText" maxlength="1000" required></textarea></label></p>
<button type="submit">Enviar solicitação</button>
</form><p><a href="/privacy">Política de Privacidade</a></p></main></body></html>`;
const RECEIPT = "Solicitação recebida para análise e verificação de identidade. Nenhum dado foi alterado. Este recebimento não confirma a existência de uma conta.";
const INVALID = "Não foi possível receber a solicitação. Confira os campos e tente novamente.";
const UNAVAILABLE = "Canal temporariamente indisponível. Tente novamente mais tarde ou use o contato público da Política de Privacidade.";

function secureResponse(_req, res, next) {
  res.set({
    "Cache-Control": "no-store, private",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
    "X-Robots-Tag": "noindex",
    "Content-Security-Policy": "default-src 'none'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'"
  });
  next();
}
function loopback(address) {
  return ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(address);
}
function reviewedLocalOrigin(value) {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" && parsed.hostname === "127.0.0.1" &&
      parsed.port !== "" && value === parsed.origin ? parsed.origin : null;
  } catch { return null; }
}

// Bounded fixed-window limit for the local fixture only. Never use a forwarded
// header as identity. A distributed, trusted-proxy aware limiter is an explicit
// deployment prerequisite; no IP is written to the intake record.
function createLimiter({ now, windowMs, perClient, globalLimit, maxClients }) {
  let start = now(), total = 0;
  const clients = new Map();
  return address => {
    const time = now();
    if (!Number.isFinite(time)) return false;
    if (time >= start + windowMs) {
      start = time; total = 0; clients.clear();
    }
    if (total >= globalLimit) return false;
    if (!clients.has(address) && clients.size >= maxClients) return false;
    const count = clients.get(address) || 0;
    if (count >= perClient) return false;
    clients.set(address, count + 1); total++;
    return true;
  };
}

function validateFields(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const keys = Object.keys(body);
  if (keys.length !== 3 || ["contactEmail", "category", "requestText"].some(key =>
    !Object.hasOwn(body, key) || typeof body[key] !== "string")) return null;
  const contactEmail = body.contactEmail.trim(), category = body.category;
  const requestText = body.requestText.trim();
  if (!contactEmail || contactEmail.length > 254 || !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(contactEmail) ||
      /[\x00-\x1f\x7f]/.test(contactEmail) || !CATEGORIES.has(category) ||
      !requestText || requestText.length > 1000 || Buffer.byteLength(requestText, "utf8") > 4000 ||
      /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(requestText)) return null;
  return { contactEmail, category, requestText };
}

/**
 * Standalone loopback-only QA registration. Importing this file is inert.
 * No database, provider, authenticated session, account, email sender, or
 * operation executor is present. A caller must explicitly inject a fixture
 * sink; the production app must NOT register this prototype.
 */
function registerPublicPrivacyIntake(app, {
  enabled = false, fixtureOnly = false, origin, sink, now = Date.now,
  windowMs = 60_000, perClient = 3, globalLimit = 30, maxClients = 128
} = {}) {
  if (enabled !== true) return false;
  const allowedOrigin = reviewedLocalOrigin(origin);
  if (fixtureOnly !== true || !allowedOrigin || typeof sink !== "function" || typeof now !== "function" ||
      ![windowMs, perClient, globalLimit, maxClients].every(value => Number.isSafeInteger(value) && value > 0)) {
    throw new Error("Public privacy intake requires an explicit loopback fixture and synthetic sink");
  }
  const host = new URL(allowedOrigin).host;
  const limited = createLimiter({ now, windowMs, perClient, globalLimit, maxClients });
  const localOnly = (req, res, next) => {
    if (!loopback(req.socket.remoteAddress) || req.get("host") !== host) return res.sendStatus(404);
    next();
  };
  const acceptPost = (req, res, next) => {
    const fetchSite = req.get("sec-fetch-site");
    if (req.get("origin") !== allowedOrigin || (fetchSite && fetchSite !== "same-origin")) {
      return res.status(403).type("text").send(INVALID);
    }
    if (!limited(req.socket.remoteAddress)) {
      res.set("Retry-After", String(Math.ceil(windowMs / 1000)));
      return res.status(429).type("text").send(INVALID);
    }
    if (req.originalUrl.includes("?")) return res.status(400).type("text").send(INVALID);
    if (!req.is("application/x-www-form-urlencoded")) return res.status(415).type("text").send(INVALID);
    next();
  };
  app.get(ROUTE, secureResponse, localOnly, (req, res) => {
    if (req.originalUrl.includes("?")) return res.status(400).type("text").send(INVALID);
    return res.type("html").send(FORM);
  });
  app.post(ROUTE, secureResponse, localOnly, acceptPost,
    express.urlencoded({ extended: false, limit: "16kb", parameterLimit: 3, inflate: false }),
    async (req, res) => {
      const fields = validateFields(req.body);
      if (!fields) return res.status(400).type("text").send(INVALID);
      try {
        // Only a verified receipt from the injected fixture is success. The
        // contact address is NOT an account identifier or identity evidence.
        const received = await sink(Object.freeze({
          requestId: randomUUID(), receivedAt: new Date(now()).toISOString(),
          verificationStatus: "unverified", ...fields
        }));
        if (received !== true) throw new Error("Intake not acknowledged");
        return res.status(202).type("text").send(RECEIPT);
      } catch {
        return res.status(503).type("text").send(UNAVAILABLE);
      }
    },
    (err, _req, res, next) => {
      if (res.headersSent) return next(err);
      const status = err.status === 413 ? 413 : err.status === 415 ? 415 : 400;
      return res.status(status).type("text").send(INVALID);
    });
  return true;
}

module.exports = { registerPublicPrivacyIntake };
