import {normalizePermissions} from "./permissions.mjs";
import fs from "node:fs";
import path from "node:path";
import {configureVersion} from "./release-version.mjs";

const root = process.cwd();
const manifestPath = path.join(root, "android/app/src/main/AndroidManifest.xml");
if (!fs.existsSync(manifestPath)) throw new Error("AndroidManifest.xml não encontrado; execute npx cap add android primeiro.");
const gradlePath=path.join(root,"android/app/build.gradle");
const gradle=fs.readFileSync(gradlePath,"utf8");
const versioned=configureVersion(gradle,process.env);
if(versioned!==gradle)fs.writeFileSync(gradlePath,versioned);
let manifest = fs.readFileSync(manifestPath, "utf8");
manifest = normalizePermissions(manifest);
const callbackFilter = '\n            <intent-filter>\n                <action android:name="android.intent.action.VIEW" />\n                <category android:name="android.intent.category.DEFAULT" />\n                <category android:name="android.intent.category.BROWSABLE" />\n                <data android:scheme="com.boblost.studio" android:host="oauth" android:path="/callback" />\n            </intent-filter>';
if (!manifest.includes('android:scheme="com.boblost.studio"')) {
  manifest = manifest.replace(/(<activity[^>]*>)/, (opening) => opening + callbackFilter);
}
fs.writeFileSync(manifestPath, manifest);

console.log("Manifesto, deep link e versão do Bob Lost Studio configurados.");
