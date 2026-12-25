import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import vm from "node:vm";
const js=readFileSync(new URL("../public/studio-app.js",import.meta.url),"utf8");
const poll=js.slice(js.indexOf("let outputStatePollBusy"),js.indexOf('  if(mode==="output"){',js.indexOf("async function refreshOutputState")));
test("a late HTTP snapshot cannot overwrite a socket cut and future polls still work",async()=>{
 let renders=0;
 const context={mode:"output",key:"test",state:null,outputCanvas:{childElementCount:0},lastOutputSignature:"",
  renderOutput(){renders++;},preloadOutputAssets(){},fetch:async()=>({ok:true,json:async()=>({state:{layers:[],scenes:[]}})})};
 assert.ok(js.includes('if(mode==="output")outputRevision++;'));
 const api=vm.runInNewContext(poll+';({refreshOutputState,cut(){outputRevision++;}})',context);
 const pending=api.refreshOutputState();
 api.cut();await pending;
 assert.equal(renders,0);
 assert.equal(context.state,null);
 await api.refreshOutputState();
 assert.equal(renders,1);
});
