import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import {readFileSync} from "node:fs";
const code=readFileSync(new URL("../public/studio-app.js",import.meta.url),"utf8");
const source=code.slice(code.indexOf("function deleteSceneLayer("),code.indexOf("function renderEditorStage("));
for(const [name,locked,accepted,id,removed] of [
 ["selected layer only",false,true,"same",true],
 ["lock respected",true,true,"same",false],
 ["cancel preserves selection",false,false,"same",false],
 ["stale other scene",false,true,"other",false]
]){
 test(name,()=>{
  const layers=[{sceneId:"b",id:"same"},{sceneId:"a",id:"same",locked},{sceneId:"b",id:"other"}];
  const ctx={state:{currentScene:"a",layers},selectedLayerId:id,alert(){},confirm:()=>accepted,send(){ctx.writes++},renderStudio(){ctx.renders++},writes:0,renders:0};
  assert.equal(vm.runInNewContext(source+";deleteSceneLayer(selectedLayerId)",ctx),removed);
  assert.deepEqual([...ctx.state.layers],removed?[layers[0],layers[2]]:layers);
  assert.equal(ctx.writes,Number(removed));
  assert.equal(ctx.renders,Number(removed));
  assert.equal(ctx.selectedLayerId,removed?null:id);
 });
}
