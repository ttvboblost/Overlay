import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import {readFileSync} from "node:fs";
const src=readFileSync(new URL("../public/scene-editor.html",import.meta.url),"utf8");
const block=(start,end)=>src.slice(src.indexOf(start),src.indexOf(end,src.indexOf(start)));
for(const reason of ["locked","cancel","different scene","accepted"]){
 test("fullscreen layer deletion: "+reason,()=>{
  const target={id:"same",sceneId:"a",locked:reason==="locked"};
  const other={id:"same",sceneId:"b"};
  const state={currentScene:"a",layers:reason==="different scene"?[other]:[target,other]};
  const events=[];
  const context={state,activeScene:()=>true,selected:"same",toast(){},confirm:()=>reason!=="cancel",
    checkpoint:()=>events.push("checkpoint"),changed:()=>events.push("changed"),layers:()=>state.layers.filter(l=>l.sceneId===state.currentScene)};
  const remove=vm.runInNewContext(block("function removeLayer(id)",'$("back").onclick')+";removeLayer",context);
  assert.equal(remove("same"),reason==="accepted");
  assert.ok(state.layers.includes(other));
  assert.equal(state.layers.includes(target),reason==="locked"||reason==="cancel");
  assert.deepEqual(events,reason==="accepted"?["checkpoint","changed"]:[]);
 });
}
test("late gallery selection does not cross scene boundaries",async()=>{
 let choose;
 const state={currentScene:"a",layers:[]};
 const ctx={state,activeScene:()=>true,chooseGalleryFile:fn=>choose=fn,toast(){},imageToDataUrl:async()=>{state.currentScene="b";return "image";}};
 const add=vm.runInNewContext(block("function addSource(type)","function removeLayer(id)")+";addSource",ctx);
 add("image");
 await choose([{name:"item"}]);
 assert.deepEqual(state.layers,[]);
});
