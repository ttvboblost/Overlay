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
 assert.match(studio,/studio-console-deck\.css\?v=4/);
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
