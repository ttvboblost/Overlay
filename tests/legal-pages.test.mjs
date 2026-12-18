import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import registerLegalPages from "../legal-pages.js";

const publicDir = fileURLToPath(new URL("../public/", import.meta.url));
const source = readFileSync(new URL("../server.js", import.meta.url), "utf8");
const routes = new Map();
registerLegalPages({ get(paths, handler) { for (const url of paths) routes.set(url, handler); } }, publicDir);

test("public legal pages register before static middleware", () => {
  const registration = source.indexOf('require("./legal-pages")(app,PUBLIC_DIR)');
  assert.ok(registration >= 0);
  assert.ok(registration < source.indexOf("app.use(express.static(PUBLIC_DIR"));
});

for (const [route, directory, title] of [
  ["/privacy", "privacy", "Política de Privacidade"],
  ["/terms", "terms", "Termos de Serviço"]
]) {
  test(route + " serves the correct document with both URL variants", () => {
    for (const url of [route, route + "/"]) {
      const handler = routes.get(url);
      assert.equal(typeof handler, "function");
      const headers = {};
      let sentFile;
      handler({}, { set(name, value) { headers[name] = value; return this; }, sendFile(file) { sentFile = file; } });
      assert.equal(headers["Cache-Control"], "no-cache, must-revalidate");
      assert.equal(sentFile, path.join(publicDir, directory, "index.html"));
      assert.ok(readFileSync(sentFile, "utf8").includes(title));
    }
  });
}
