import test from "node:test";
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";

function python(code) {
  const r=spawnSync("python3",["-c",code],{encoding:"utf8"});
  assert.equal(r.status,0,r.stderr);
}
test("Android device report isolates current permissions and excludes raw identifiers",()=>python(String.raw`
import runpy
snapshot=runpy.run_path("scripts/android/device-check.py")["snapshot"]
source={"package":"versionCode=12\nUser 0: installed=true\nandroid.permission.CAMERA: granted=true\nUser 10: installed=true\nandroid.permission.CAMERA: granted=false\nandroid.permission.RECORD_AUDIO: granted=true\nprivate string\nUser 10:\n  unrelated summary", "battery":"level: 70\nscale: 100\ntemperature: 335", "meminfo":"TOTAL PSS:  42220", "get-current-user":"10"}
data=snapshot(lambda *args: source.get(args[1],""))
assert data["camera"]=="false" and data["microfone"]=="true" and data["versao"]=="12"
assert data["pss_kb"]=="42220" and data["bateria_decimos_c"]=="335"
assert "private" not in str(data)
assert all(value=="" for value in snapshot(lambda *args:"").values())
`));
test("Android package comparison fails on stale files or insecure runtime configuration",()=>python(`
import json,runpy,tempfile,sys
from pathlib import Path
from zipfile import ZipFile
main=runpy.run_path("scripts/android/check-packages.py")["main"]
with tempfile.TemporaryDirectory() as d:
 def make(i,content="ok",clear=False):
  with ZipFile(Path(d)/str(i),"w") as z:
   base=["android/app/src/main/assets/","assets/","base/assets/"][i]
   z.writestr(base+"capacitor.config.json",json.dumps({"appId":"com.boblost.studio","server":{"url":"https://bob-lost-studio.onrender.com/?bls_native=1","cleartext":clear}}))
   for name in ["index.html","studio-app.js","android-offline.html"]:
    z.writestr(base+"public/"+name,content)
 sys.argv=["check"]+[str(Path(d)/str(i)) for i in range(3)]
 for i in range(3): make(i)
 main()
 for content,clear in [("old",False),("ok",True)]:
  make(2,content,clear)
  try: main()
  except ValueError: continue
  raise AssertionError("accepted wrong package")
`));

test("Homologation archives require the exact isolated package, host and navigation profile",()=>python(`
import json,runpy,tempfile,sys
from pathlib import Path
from zipfile import ZipFile
main=runpy.run_path("scripts/android/check-packages.py")["main"]
prefixes=("android/app/src/main/assets/","assets/","base/assets/")
with tempfile.TemporaryDirectory() as d:
 def make(i,host="bob-lost-studio-staging.onrender.com",app="com.boblost.studio.homolog",navigation=None,mixed=False,content="fixture",retry_host="bob-lost-studio-staging.onrender.com"):
  target=Path(d)/str(i)
  with ZipFile(target,"w") as z:
   z.writestr(prefixes[i]+"capacitor.config.json",json.dumps({
    "appId":app,"server":{"url":"https://"+host+"/?bls_native=1","cleartext":False,
    "allowNavigation":[host] if navigation is None else navigation},"android":{"allowMixedContent":mixed}}))
   for name in ("index.html","studio-app.js"):
    z.writestr(prefixes[i]+"public/"+name,content)
   z.writestr(prefixes[i]+"public/android-offline.html",'<a id="retry" href="https://'+retry_host+'/?bls_native=1">Retry</a>')
 def rejected():
  try: main()
  except ValueError: return
  raise AssertionError("accepted a non-isolated or inconsistent archive")
 for i in range(3): make(i)
 files=[str(Path(d)/str(i)) for i in range(3)]
 sys.argv=["check",*files]
 rejected()
 sys.argv=["check",*files,"--profile","live-homologation"]
 main()
 for override in [{"host":"bob-lost-studio.onrender.com"},{"app":"com.boblost.studio"},
                  {"navigation":["bob-lost-studio-staging.onrender.com","bob-lost-studio.onrender.com"]},
                  {"mixed":True},{"content":"different"},{"retry_host":"bob-lost-studio.onrender.com"}]:
  make(2,**override);rejected()
`));
