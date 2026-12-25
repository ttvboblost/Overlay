import {test} from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import {readFileSync} from "node:fs";
const src=readFileSync(new URL("../public/studio-clips.js",import.meta.url),"utf8");
test("Clips requires explicit reveal and clears the field on hide without a key reset",()=>{
 const field={},output={style:{setProperty(k,v,p){assert.equal(p,"important");this[k]=v;}}};
 const toggle={setAttribute(k,v){this[k]=v;},addEventListener(k,f){this[k]=f;}};
 const bind=vm.runInNewContext(src.slice(src.indexOf("function bindPrivateCommand"),src.indexOf("async function rotateIntegration"))+";bindPrivateCommand");
 bind(output,field,toggle,"test command");
 for(const visible of [false,true,false,true,false]){
   assert.equal(field.value,visible?"test command":"");
   assert.equal(output.hidden,!visible);
   assert.equal(output.style.display,visible?"flex":"none");
   assert.equal(toggle["aria-expanded"],String(visible));
   toggle.click();
 }
 assert.ok(src.includes("bindPrivateCommand(output,field,toggle,commandFor(item,result.key))"));
});
