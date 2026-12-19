// Run in a disposable copy only, after the normal Android preparation.
import fs from "node:fs";
if(process.env.RUNNER_ENVIRONMENT!=="github-hosted"||process.env.GITHUB_REF!=="refs/heads/qa/studio-sandbox-86")throw Error("Build restrito à branch isolada");
const read=p=>fs.readFileSync(p,"utf8");
function patch(path,old,value){
 const content=read(path);
 if(!content.includes(old))throw Error("Unexpected Android input "+path);
 fs.writeFileSync(path,content.replaceAll(old,value));
}
const id="com.boblost.studio.qa",host="bob-lost-studio-staging.onrender.com";
const cfg=JSON.parse(read("capacitor.config.json"));
cfg.appId=id;
cfg.appName="Bob Lost Studio QA";
cfg.webDir="qa-web";
cfg.server={androidScheme:"https",cleartext:false,allowNavigation:[host],errorPath:"index.html"};
fs.mkdirSync(cfg.webDir);
fs.copyFileSync("scripts/qa/sandbox/launcher.html","qa-web/index.html");
fs.writeFileSync("capacitor.config.json",JSON.stringify(cfg,null,2));
patch("android/app/build.gradle",'applicationId "com.boblost.studio"','applicationId "'+id+'"');
patch("android/app/src/main/AndroidManifest.xml",'android:scheme="com.boblost.studio"','android:scheme="'+id+'"');
patch("android/app/src/main/res/values/strings.xml","BOB LOST STUDIO",cfg.appName);
