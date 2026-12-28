const {mkdtemp, rm} = require("node:fs/promises");
const {existsSync, createWriteStream} = require("node:fs");
const {tmpdir} = require("node:os");
const {join} = require("node:path");
const {pipeline} = require("node:stream/promises");
const {execFile} = require("node:child_process");
const execute = require("node:util").promisify(execFile);

module.exports = function editorRoute(session, env = process.env, run = execute) {
  const model = env.BLS_EDITOR_MODEL?.trim() || "gpt-4.1-mini";
  const ready = env.RENDER !== "true" || existsSync(join(__dirname, "../../.editor-python/ready"));
  const report = join(__dirname, "../../.editor-validation.json");
  if (env.RENDER === "true" && existsSync(report)) {
    console.info("BLS_EDITOR_RESULT", require("node:fs").readFileSync(report, "utf8").slice(0, 512));
  }
  const recent = new Map();
  let active = 0;
  return async function analyze(req, res) {
    res.set("Cache-Control", "no-store");
    const user = session(req);
    if (!user) return res.sendStatus(401);
    if (req.get("X-BLS-Consent") !== "audio-ai-v1" || req.get("Origin")) return res.sendStatus(403);
    const mode = req.query.mode;
    if (!["vertical", "horizontal"].includes(mode) || !req.is("audio/mp4")) return res.sendStatus(400);
    const bytes = Number(req.get("Content-Length"));
    const probe = req.get("X-BLS-Check") === "1";
    if (!Number.isSafeInteger(bytes) || (probe ? bytes !== 0 : bytes < 1) || bytes > 48 * 1024 * 1024) return res.sendStatus(413);
    if (!env.OPENAI_API_KEY || !ready) return res.sendStatus(503);
    const now = Date.now();
    for (const [key, entry] of recent) if (entry.until <= now) recent.delete(key);
    const quota = recent.get(user.sub) || {until: now + 3600000, count: 0};
    if (active >= 2 || quota.count >= 4) return res.sendStatus(429);
    if (probe) return res.sendStatus(204);
    quota.count++;
    recent.set(user.sub, quota);
    active++;
    let dir;
    const controller = new AbortController();
    res.once("close", () => controller.abort());
    try {
      dir = await mkdtemp(join(tmpdir(), "bls-editor-"));
      const path = join(dir, "audio.m4a");
      await pipeline(req, createWriteStream(path, {mode: 0o600}), {signal: controller.signal});
      const {stdout} = await run("python3", ["-m", "backend.video_editor.worker", path, mode], {
        cwd: join(__dirname, "../.."), timeout: 480000, signal: controller.signal,
        maxBuffer: 2097152, env: {PATH: join(__dirname, "../../.editor-python/bin") + ":" + (env.PATH || "/usr/bin:/bin"), OPENAI_API_KEY: env.OPENAI_API_KEY,
          BLS_EDITOR_MODEL: model, PYTHONUTF8: "1"}
      });
      res.json(JSON.parse(stdout));
    } catch {
      if (!res.destroyed && !res.headersSent) res.sendStatus(502);
    } finally {
      active--;
      if (dir) await rm(dir, {recursive: true, force: true}).catch(() => {});
    }
  };
};

