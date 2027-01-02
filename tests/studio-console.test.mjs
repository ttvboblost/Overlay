import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import layout from "../server/studio-console.js";

const template=fs.readFileSync(new URL("../public/index.html",import.meta.url),"utf8");
const {renderStudioDocument}=layout;
test("Studio layout opt-in does not attach itself to shared Web Source bytes",()=>{
 assert.doesNotMatch(template,/data-studio-skin=|\/studio-console(?:-deck)?\.css|\/studio-carbon\.css/);
 assert.equal(renderStudioDocument(template),template);
 const studio=renderStudioDocument(template,{consoleEnabled:true});
 assert.match(studio,/<html data-studio-skin="carbon"/);
 assert.match(studio,/studio-console-deck\.css\?v=8/);
 const appScript=/<script src="\/studio-app\.js\?v=\d+"><\/script>/;
 assert.match(template,appScript);
 assert.equal(studio.match(appScript)?.[0],template.match(appScript)?.[0]);
 assert.doesNotMatch(studio,/name="bls-studio-native-live"/);
 assert.match(studio,/id="openChatDeck"/);
 assert.match(studio,/id="micSettings"/);
 assert.match(studio,/studio-account-profile\.js\?v=1/);assert.match(studio,/studio-account-profile\.css\?v=1/);
 assert.doesNotMatch(template,/studio-account-profile/);
});
test("Theme and Live activation remain separate",()=>{
 const classicPilot=renderStudioDocument(template,{activeLive:true});
 assert.doesNotMatch(classicPilot,/data-studio-skin=/);
 assert.match(classicPilot,/name="bls-studio-native-live"/);
 const pilot=renderStudioDocument(template,{activeLive:true,consoleEnabled:true});
 assert.match(pilot,/name="bls-studio-native-live"/);
 assert.match(pilot,/data-studio-skin="carbon"/);
});

test("Studio keeps real menu routes with one new opt-in bottom navigation",()=>{
 const js=fs.readFileSync(new URL("../public/studio-experience.js",import.meta.url),"utf8");
 const css=fs.readFileSync(new URL("../public/studio-console.css",import.meta.url),"utf8");
 assert.doesNotMatch(js,/footerNav|carbon-console-nav|data-console-page/);
 assert.doesNotMatch(css,/carbon-console-nav|62px \+ env\(safe-area-inset-bottom/);
 assert.match(js,/ids:\["scenes","overlays","audio","deck"\]/);
 assert.match(js,/navGroups=\[/);
 assert.match(renderStudioDocument(template,{consoleEnabled:true}),/studio-console\.css\?v=5/);
 assert.match(template,/studio-experience\.js\?v=14/);
 const app=fs.readFileSync(new URL("../public/studio-app.js",import.meta.url),"utf8");
 assert.match(studioOrNoop(),/bl-ui\/shell\.js\?v=23" data-screen="studio"/);
 assert.match(app,/BLSInterface\?\.mount/);
 const shell=fs.readFileSync(new URL("../public/bl-ui/shell.js",import.meta.url),"utf8");
 assert.match(shell,/nav.id="studioBottomNav"/);
 assert.match(shell,/\["deck", "Deck"\],\s*\["live", "Live Stream"\]/);
 function studioOrNoop(){return renderStudioDocument(template,{consoleEnabled:true});}
});

test("original integrated ZIP visual assets are byte-for-byte unchanged",async()=>{
 const {createHash}=await import("node:crypto");
 const hashes={
  "theme.css":"55cc78f9ef270bbf16b9cdf2ba23937630c5365fa587fedc9afcbe79c1bd4aee",
  "layout.css":"4f88fe50413347458bc582524cb3a72ba45cda5828a7d2cd21d63c63e8c4c772",
  "icons.js":"b582c6c1a2b0e127ae1723ae632266bcdbd5872cc3c922ea6c45fd4b5219dce6",
  "font.woff2":"8f0d4877beac82c6ff9ebc3ea7192e5e711aec7dd6dce36fb82f1461544c4a46",
  "mountain.svg":"d116c8cc5544fe69e76c31e5f17135cc163ef56a0bcdc7926388a7d84d503bcd"
 };
 for(const [name,sha] of Object.entries(hashes)){
  assert.equal(createHash("sha256").update(fs.readFileSync(new URL("../public/bl-ui/"+name,import.meta.url))).digest("hex"),sha,name);
 }
 const studio=renderStudioDocument(template,{consoleEnabled:true});
 assert.match(studio,/bl-ui\/layout\.css\?v=20/);
 assert.doesNotMatch(studio,/bl-visual\/visual\.css/);
 assert.doesNotMatch(template,/bl-ui\/shell\.js|bl-ui\/layout\.css/);
});

test("Account profile identity remains protected by the existing session validator and is not PWA cached",()=>{
 const authServer=fs.readFileSync(new URL("../server.js",import.meta.url),"utf8");
 const authRoute=authServer.slice(authServer.indexOf('app.get("/api/auth/me"'),authServer.indexOf('app.post("/auth/logout"'));
 assert.match(authRoute,/Cache-Control","no-store"/);
 assert.match(authRoute,/readStudioSession/);
 assert.match(authRoute,/validate-session/);
 assert.match(authRoute,/result.valid!==true/);
 const sw=fs.readFileSync(new URL("../public/sw.js",import.meta.url),"utf8");
 assert.match(sw,/NEVER_CACHE[^\n]+api/);
 const profile=fs.readFileSync(new URL("../public/studio-account-profile.js",import.meta.url),"utf8");
 assert.match(profile,/fetch\("\/api\/auth\/me",\{credentials:"same-origin",cache:"no-store"/);
 assert.doesNotMatch(profile,/localStorage|sessionStorage|indexedDB|innerHTML|document\.cookie/);
});
