import test from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync,rmSync,mkdirSync,writeFileSync,readFileSync} from "node:fs";
import {join,dirname} from "node:path";
import {fileURLToPath} from "node:url";
import {tmpdir} from "node:os";
import {spawnSync} from "node:child_process";
test("Android export excludes local properties and rejects credential files",()=>{
 const root=mkdtempSync(join(tmpdir(),"studio-export-"));
 const script=fileURLToPath(new URL("../scripts/android/export-studio.py",import.meta.url));
 const write=(name,data="")=>{const path=join(root,name);mkdirSync(dirname(path),{recursive:true});writeFileSync(path,data);};
 const run=()=>spawnSync("python3",[script],{cwd:root,encoding:"utf8"});
 try{
  const mod="node_modules/@capacitor/core/android";
  write("android/capacitor.settings.gradle","'../"+mod+"'");
  write(mod+"/build.gradle");
  write("android/app/build.gradle",'applicationId "com.boblost.studio"\nversionCode 16\nversionName "1.0.15"\n');
  for(const name of ["gradlew","gradle/wrapper/gradle-wrapper.jar","app/src/main/assets/capacitor.config.json","app/src/main/assets/public/index.html","capacitor-cordova-android-plugins/build.gradle","Key.properties","keystore.properties",".ENV.local"]){
   write("android/"+name);
  }
  const built=run();
  assert.equal(built.status,0,built.stderr);
  const archive=readFileSync(join(root,"BobLostStudio-AndroidStudio.zip")).toString("latin1");
  assert.match(archive,/android\/gradlew/);
  assert.match(archive,/build-info\.json/);
  const info=spawnSync("python3",["-c","import json,zipfile; print(json.dumps(json.loads(zipfile.ZipFile('BobLostStudio-AndroidStudio.zip').read('build-info.json'))))"],{cwd:root,encoding:"utf8"});
  assert.equal(info.status,0,info.stderr);
  assert.equal(JSON.parse(info.stdout).versionCode,16);
  assert.equal(JSON.parse(info.stdout).versionName,"1.0.15");
  assert.doesNotMatch(archive,/Key\.properties|keystore\.properties|\.ENV\.local/);
  for(const file of ["app/release.PFX","app/release.JKS","app/credentials.PK8","gradle.properties"]){
   write("android/"+file,"BLS_STORE_PASSWORD=DO_NOT_EXPORT");
   const result=run();
   assert.notEqual(result.status,0);
   assert.doesNotMatch(result.stderr,/DO_NOT_EXPORT/);
   rmSync(join(root,"android",file));
  }
 }finally{rmSync(root,{recursive:true,force:true});}
});
