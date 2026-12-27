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
 assert.match(template,/studio-experience\.js\?v=13/);
 const app=fs.readFileSync(new URL("../public/studio-app.js",import.meta.url),"utf8");
 assert.match(studioOrNoop(),/data-bl-visual="studio"/);
 assert.match(app,/bottomNav.id="studioBottomNav"/);
 function studioOrNoop(){return renderStudioDocument(template,{consoleEnabled:true});}
});
