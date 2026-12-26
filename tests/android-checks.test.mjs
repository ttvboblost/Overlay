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

test("Android Studio export version matches APK badging",()=>python(`
import json,runpy,tempfile
from pathlib import Path
from zipfile import ZipFile
check=runpy.run_path("scripts/android/check-packages.py")["check_version"]
with tempfile.TemporaryDirectory() as d:
 p=Path(d)/"project.zip"
 with ZipFile(p,"w") as z:
  z.writestr("build-info.json",json.dumps({"applicationId":"com.boblost.studio","versionCode":16,"versionName":"1.0.15"}))
  z.writestr("android/app/build.gradle",'versionCode 16\\nversionName "1.0.15"\\n')
 check(p,"package: name='com.boblost.studio' versionCode='16' versionName='1.0.15' platformBuildVersionName='16'")
 for bad in ["package: name='com.boblost.studio' versionCode='15' versionName='1.0.14'","package: name='other' versionCode='16' versionName='1.0.15'"]:
  try: check(p,bad)
  except ValueError: continue
  raise AssertionError("accepted stale or wrong APK")
`));

test("Android Studio update verifier rejects debug signatures and downgrades",()=>python(`
import runpy
v=runpy.run_path("scripts/android/verify-update.py")
cert="Signer #1 certificate SHA-256 digest: "+v["OFFICIAL"]
parse=v["parse_apk"];pair=v["verify_pair"]
badging=lambda code,version: f"package: name='com.boblost.studio' versionCode='{code}' versionName='{version}'"
old=parse(badging(15,"1.0.14"),cert)
new=parse(badging(16,"1.0.15"),cert)
assert pair(old,new)
for bad in [lambda:parse(badging(16,"1.0.15"),"Signer #1 certificate SHA-256 digest: "+"a"*64),lambda:pair(new,old),lambda:pair(new,new),lambda:parse(badging(16,"1.0.15").replace("com.boblost.studio","other"),cert)]:
 try:bad()
 except ValueError:continue
 raise AssertionError("accepted an unsafe update")
`));
