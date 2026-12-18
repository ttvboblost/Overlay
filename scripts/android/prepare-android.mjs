import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import {configureVersion} from "./release-version.mjs";

const root = process.cwd();
const manifestPath = path.join(root, "android/app/src/main/AndroidManifest.xml");
if (!fs.existsSync(manifestPath)) throw new Error("AndroidManifest.xml não encontrado; execute npx cap add android primeiro.");
const gradlePath=path.join(root,"android/app/build.gradle");
const gradle=fs.readFileSync(gradlePath,"utf8");
const versioned=configureVersion(gradle,process.env);
if(versioned!==gradle)fs.writeFileSync(gradlePath,versioned);
let manifest = fs.readFileSync(manifestPath, "utf8");
const permissions = [
  '    <uses-permission android:name="android.permission.INTERNET" />',
  '    <uses-permission android:name="android.permission.ACCESS_NETWORK_STATE" />',
  '    <uses-permission android:name="android.permission.CAMERA" />',
  '    <uses-permission android:name="android.permission.RECORD_AUDIO" />',
  '    <uses-permission android:name="android.permission.READ_MEDIA_IMAGES" />',
  '    <uses-permission android:name="android.permission.READ_MEDIA_VIDEO" />',
  '    <uses-permission android:name="android.permission.READ_MEDIA_AUDIO" />',
  '    <uses-permission android:name="android.permission.READ_MEDIA_VISUAL_USER_SELECTED" />',
  '    <uses-permission android:name="android.permission.READ_EXTERNAL_STORAGE" android:maxSdkVersion="32" />'
];
for (const permission of permissions) {
  const name = permission.match(/android:name="([^"]+)"/)[1];
  if (!manifest.includes(name)) manifest = manifest.replace("<application", permission + "\n    <application");
}
const callbackFilter = '\n            <intent-filter>\n                <action android:name="android.intent.action.VIEW" />\n                <category android:name="android.intent.category.DEFAULT" />\n                <category android:name="android.intent.category.BROWSABLE" />\n                <data android:scheme="com.boblost.studio" android:host="oauth" android:path="/callback" />\n            </intent-filter>';
if (!manifest.includes('android:scheme="com.boblost.studio"')) {
  manifest = manifest.replace(/(<activity[^>]*>)/, (opening) => opening + callbackFilter);
}
fs.writeFileSync(manifestPath, manifest);

const iconPath = path.join(root, "public/icon.svg");
if (!fs.existsSync(iconPath)) throw new Error("Ícone público public/icon.svg não encontrado.");
const icon = await sharp(fs.readFileSync(iconPath)).resize(512, 512, { fit: "contain", background: "#090d16" }).png().toBuffer();
const drawableDir = path.join(root, "android/app/src/main/res/drawable-nodpi");
fs.mkdirSync(drawableDir, { recursive: true });
fs.writeFileSync(path.join(drawableDir, "bls_launcher_icon.png"), icon);
console.log("Manifesto, deep link, identidade e ícone Bob Lost Studio configurados.");
