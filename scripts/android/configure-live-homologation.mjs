// Only used by the isolated native-live CI branch, after ordinary Studio tests.
import fs from 'node:fs';
const config = JSON.parse(fs.readFileSync('capacitor.config.json', 'utf8'));
config.appId = 'com.boblost.studio.homolog';
config.appName = 'BOB LIVE TESTE';
config.server.url = 'https://bob-lost-live-qa.onrender.com/?bls_native=1';
config.server.allowNavigation = ['bob-lost-live-qa.onrender.com'];
fs.writeFileSync('capacitor.config.json', JSON.stringify(config, null, 2) + '\n');
const offlinePage = 'public/android-offline.html';
const offline = fs.readFileSync(offlinePage, 'utf8');
const originalRetry = 'https://bob-lost-studio.onrender.com/?bls_native=1';
if (offline.split(originalRetry).length !== 2) throw new Error('Unexpected Android offline retry destination');
fs.writeFileSync(offlinePage, offline.replace(originalRetry, config.server.url));
// Capacitor appName changes config only; the Android launcher resolves @string/app_name.
const stringsPath = 'android/app/src/main/res/values/strings.xml';
const strings = fs.readFileSync(stringsPath, 'utf8');
const appName = '<string name="app_name">BOB LOST STUDIO</string>';
if (strings.split(appName).length !== 2) throw new Error('Unexpected Android launcher label');
fs.writeFileSync(stringsPath, strings.replace(appName, '<string name="app_name">BOB LIVE TESTE</string>'));
const gradle = 'android/app/build.gradle';
fs.writeFileSync(gradle, fs.readFileSync(gradle, 'utf8').replace('applicationId "com.boblost.studio"', 'applicationId "com.boblost.studio.homolog"'));
const manifest = 'android/app/src/main/AndroidManifest.xml';
fs.writeFileSync(manifest, fs.readFileSync(manifest, 'utf8').replaceAll('android:scheme="com.boblost.studio"', 'android:scheme="com.boblost.studio.homolog"'));
