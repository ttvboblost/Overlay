import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import {readFileSync} from "node:fs";
const html=readFileSync(new URL("../public/scene-editor.html",import.meta.url),"utf8");
const src=readFileSync(new URL("../public/scene-editor.js",import.meta.url),"utf8");
const block=(start,end)=>src.slice(src.indexOf(start),src.indexOf(end,src.indexOf(start)));
test("Dedicated editor loads the new transform, source and save modules, not the old workspace",()=>{
 for(const name of ["scene-transform-controller","scene-editor-sources","scene-editor-sync","scene-editor"]){
  assert.match(html,new RegExp('/'+name+'\\.js\\?v=\\d+'));
 }
 assert.doesNotMatch(html,/mobile-tabs|footer-actions|<script>/);
 assert.ok(html.indexOf('id="notice"')<html.indexOf('id="quick"'));
});
for(const reason of ["locked","cancel","different scene","moved during confirmation","accepted"]){
 test("Removing a source is scoped to the same editable scene: "+reason,async()=>{
  const target={id:"same",sceneId:"a",locked:reason==="locked"};
  const other={id:"same",sceneId:"b"};
  const live=[other,...(reason==="different scene"?[]:[target])];
  const events=[];
  const context={sceneId:"a",selected:"same",dialog:async()=>{if(reason==="moved during confirmation")context.sceneId="b";return reason!=="cancel";},
   layers:()=>live.filter(l=>l.sceneId===context.sceneId),basis:()=>({layers:[...context.layers()]}),commit:next=>events.push(next)};
  const remove=vm.runInNewContext(block("async function remove(id)","function action(act)")+";remove",context);
  await remove("same");
  assert.equal(events.length,reason==="accepted"?1:0);
  assert.ok(live.includes(other));
  if(reason==="accepted")assert.equal(events[0].layers.length,0);
 });
}
test("Late gallery imports cannot be committed to a different scene",()=>{
 const gallery=block("function gallery(replaceId)","async function dialog");
 assert.ok(gallery.indexOf("sceneId!==expected")<gallery.indexOf("addLayers(list,expected)"));
 assert.match(gallery,/finally\{galleryPending=false;input\.remove\(\);\}/);
 assert.match(gallery,/input\.addEventListener\("cancel",\(\)=>\{galleryPending=false;input\.remove\(\);\}/);
});
