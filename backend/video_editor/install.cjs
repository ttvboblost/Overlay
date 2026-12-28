// Keep local npm installs and Android builds independent of server tooling.
const {spawnSync} = require("node:child_process");
const {rmSync, writeFileSync} = require("node:fs");
const {join} = require("node:path");
const root = join(__dirname, "../..");
const ready = join(root, ".editor-python", "ready");
if (process.env.RENDER === "true") {
  rmSync(ready, {force:true});
  if (process.env.OPENAI_API_KEY) {
    // Never pass service credentials to a dependency installer or test process.
    const {PATH, HOME, LANG, TMPDIR} = process.env;
    const result = spawnSync("bash", ["backend/video_editor/setup.sh"], {
      cwd:root, stdio:"inherit", env:{PATH, HOME, LANG, TMPDIR}, timeout:240000
    });
    if (result.status === 0) writeFileSync(ready, "ok");
    else console.error("Editor online indisponível. Verifique Python, FFmpeg e ffprobe no build.");
  }
}

