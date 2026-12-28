// Test build only. Run in a disposable checkout; do not use for a production build.
import {readFileSync, writeFileSync, mkdirSync, copyFileSync} from "node:fs";
function replace(file, target, replacement) {
  const source=readFileSync(file,"utf8");
  if(source.split(target).length!==2)throw Error("Estrutura inesperada: "+file);
  writeFileSync(file,source.replace(target,replacement));
}
const cfgPath="capacitor.config.json";
const cfg=JSON.parse(readFileSync(cfgPath,"utf8"));
if(cfg.appId!=="com.boblost.studio")throw Error("Identidade inesperada.");
cfg.appId="com.boblost.studio.recordingqa";
cfg.appName="Studio · Teste de gravação";
cfg.webDir="recording-qa-web";
delete cfg.server;
writeFileSync(cfgPath,JSON.stringify(cfg));
const app="android/app/src/main";
replace("android/app/build.gradle",'applicationId "com.boblost.studio"','applicationId "com.boblost.studio.recordingqa"');
const manifest=app+"/AndroidManifest.xml";
replace(manifest,'<manifest xmlns:android="http://schemas.android.com/apk/res/android">',
  '<manifest xmlns:android="http://schemas.android.com/apk/res/android" xmlns:tools="http://schemas.android.com/tools">');
replace(manifest,'<uses-permission android:name="android.permission.INTERNET" />',
  '<uses-permission android:name="android.permission.INTERNET" tools:node="remove" />');
replace(manifest,'android:scheme="com.boblost.studio"','android:scheme="com.boblost.studio.recordingqa"');
// This native, full-screen source exists ONLY in the isolated recordingqa APK.
replace(manifest,"    </application>",
  '        <activity android:name="com.boblost.studio.QaGreenActivity" android:exported="false" android:theme="@android:style/Theme.Material.NoActionBar.Fullscreen" />\n    </application>');
writeFileSync(app+"/java/com/boblost/studio/QaGreenActivity.java", `package com.boblost.studio;
public final class QaGreenActivity extends android.app.Activity {
  @Override protected void onCreate(android.os.Bundle state) {
    super.onCreate(state);
    int green=android.graphics.Color.rgb(0,239,0);
    getWindow().setBackgroundDrawable(new android.graphics.drawable.ColorDrawable(green));
    getWindow().addFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
    android.widget.FrameLayout view=new android.widget.FrameLayout(this);
    view.setBackgroundColor(green);
    setContentView(view);
  }
  @Override protected void onResume() {
    super.onResume();
    android.util.Log.i("BLSRecorderQA","Native green source activity resumed");
  }
}`);
replace(app+"/java/com/boblost/studio/MainActivity.java","        registerPlugin(StudioGoogleSignInPlugin.class);","");
// Serve the fixture at the real pinned URL, via WebView's request interception.
// loadDataWithBaseURL with a null history URL can report about:blank to getUrl(),
// which is intentionally rejected by the production native placement reader.
replace(app+"/java/com/boblost/studio/live/OverlayLayer.kt",
  "        private val ref = WeakReference(owner)",
  `        private val ref = WeakReference(owner)
        override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): android.webkit.WebResourceResponse? {
            if (request.isForMainFrame && request.url.toString() in setOf("https://bob-lost-studio.onrender.com/output/recording-qa?native=1","https://bob-lost-studio.onrender.com/output/recording-qa?native=1&filters=1")) {
                val scene = view.context.assets.open("recording-qa-overlay.html")
                return android.webkit.WebResourceResponse("text/html", "UTF-8", scene)
            }
            return super.shouldInterceptRequest(view, request)
        }`);
replace(app+"/java/com/boblost/studio/live/OverlayLayer.kt",
  "        // Legacy web bundles have no screen layer at all;",
  `        android.util.Log.i("BLSRecorderQA", "Pinned screen fixture URL verified")
        // Legacy web bundles have no screen layer at all;`);
replace(app+"/java/com/boblost/studio/live/OverlayLayer.kt",
  "            onPlacement(placement)\n        }\n    }\n\n    /** Request a compact profile only on a new output revision, never each poll. */",
  `            android.util.Log.i("BLSRecorderQA", "Screen fixture geometry: " + placement)
            onPlacement(placement)
        }
    }

    /** Request a compact profile only on a new output revision, never each poll. */`);
const engine=app+"/java/com/boblost/studio/live/LiveEngine.kt";
replace(engine, "        for ((p, codec) in attempts) {", `        for ((p, codec) in attempts) {
            android.util.Log.i("BLSRecorderQA", "Trying " + p.label + " via " + codec)
`);
replace(engine, 'override fun onError(e: Exception?) {\n                            main.post { if (generation == gen) fail("Falha ao gravar no armazenamento.") }',
  `override fun onError(e: Exception?) {
                            android.util.Log.e("BLSRecorderQA", "Local MP4 write failed", e)
                            main.post { if (generation == gen) fail("Falha ao gravar no armazenamento.") }`);
const engineText=readFileSync(engine,"utf8");
const phase=engineText.match(/(\s*private fun setState\([^\n]+\) \{)/);
if(!phase) throw Error("No state method for synthetic recorder diagnostics");
replace(engine,phase[1],phase[1]+
  '\n        android.util.Log.i("BLSRecorderQA", "Recorder state: " + '+(phase[1].match(/setState\((\w+)/)?.[1]||"state")+
  ' + " — " + '+(phase[1].match(/,\s*(\w+):\s*String/)?.[1]||'""')+')');
replace(engine,'private fun setState(s: State, message: String?) {',
  `private fun setState(s: State, message: String?) {
        val qaMillis = SystemClock.elapsedRealtime()
        if (s == State.RECORDING || s == State.STOPPING) {
            app.getSharedPreferences("isolated-recording-qa", 0).edit()
                .putLong(s.name, qaMillis).apply()
        }`);
const strings=app+"/res/values/strings.xml";
const names=readFileSync(strings,"utf8").replace(/(<string name="(?:app_name|title_activity_main)">)[^<]+(<\/string>)/g,
  "$1Studio · Teste de gravação$2");
if(!names.includes("Teste de gravação")) throw Error("Nome de teste não aplicado.");
writeFileSync(strings,names);
mkdirSync("recording-qa-web",{recursive:true});
mkdirSync(app+"/assets",{recursive:true});
const fixtures="scripts/qa/recording-device/";
copyFileSync(fixtures+"index.html","recording-qa-web/index.html");
copyFileSync(fixtures+"overlay.html",app+"/assets/recording-qa-overlay.html");
