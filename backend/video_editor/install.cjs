// Keep local npm installs and Android builds independent of server tooling.
const {spawnSync} = require("node:child_process");
const {rmSync, writeFileSync} = require("node:fs");
const {join} = require("node:path");
const root = join(__dirname, "../..");
const ready = join(root, ".editor-python", "ready");
if (process.env.RENDER === "true") {
  rmSync(ready, {force:true});
  const report = join(root, ".editor-validation.json");
  rmSync(report, {force:true});
  if (process.env.OPENAI_API_KEY) {
    // Never pass service credentials to a dependency installer or test process.
    const {PATH, HOME, LANG, TMPDIR} = process.env;
    const result = spawnSync("bash", ["backend/video_editor/setup.sh"], {
      cwd:root, stdio:"inherit", env:{PATH, HOME, LANG, TMPDIR}, timeout:240000
    });
    let verified = result.status === 0;
    const deadline = Number(process.env.BLS_EDITOR_CHECK_UNTIL || 0);
    if (verified && Date.now() < deadline) {
      const {OPENAI_API_KEY, BLS_EDITOR_MODEL} = process.env;
      const smoke = spawnSync(join(root, ".editor-python/bin/python"), ["-m", "backend.video_editor.validate_online"], {
        cwd:root, encoding:"utf8", timeout:210000,
        env:{PATH, LANG, TMPDIR, OPENAI_API_KEY, BLS_EDITOR_MODEL, PYTHONUTF8:"1"}
      });
      verified = smoke.status === 0;
      const lines = (smoke.stdout || "").split("\n").filter(line =>
        /^BLS_VALIDATION (audio_ok|whisper_ok|PASS|FAIL) [a-zA-Z0-9_. ]{1,120}$/.test(line));
      writeFileSync(report, JSON.stringify(lines.length ? lines : ["online_check_failed"]));
      if (!verified) console.error("BLS_VALIDATION online_check_failed");
    }
    if (result.status !== 0) writeFileSync(report, JSON.stringify(["setup_failed"]));
    if (verified) writeFileSync(ready, "ok");
    else console.error("Editor online indisponível. Confira a instalação e a validação.");
  }
}

