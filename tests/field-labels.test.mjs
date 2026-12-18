import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const page=name=>readFileSync(new URL("../public/"+name+".html", import.meta.url),"utf8");
test("camera, layer editor and gallery controls have associated visible labels",()=>{
 const html=page("index");
 for(const id of ["nativeCameraDevice","layerType","layerValue","layerScene","layerX","layerY","layerW","layerH","assetFile"]){
  assert.equal(html.split('id="'+id+'"').length,2,id);
  assert.match(html,new RegExp('<label for="'+id+'">[^<]+</label>'));
 }
});
test("admin and welcome inputs have names independent of placeholder text",()=>{
 for(const [name,id] of [["admin","email"],["welcome","room"]]){
  assert.match(page(name),new RegExp('<input id="'+id+'"[^>]*aria-label="[^"]+"'));
 }
});
