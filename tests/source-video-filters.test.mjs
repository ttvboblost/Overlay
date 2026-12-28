import {createRequire} from "node:module";
import test from "node:test";
import assert from "node:assert/strict";
const require=createRequire(import.meta.url);
const filters=require("../public/source-video-filters.js");
test("presets produce isolated copies, support disabling and stacking",()=>{
  const screen=filters.preset("youcut"),camera=filters.preset("natural");
  assert.equal(screen[0].params.hue,30);
  assert.equal(camera[0].params.hue,0);
  screen[0].params.hue=80;
  assert.equal(filters.preset("youcut")[0].params.hue,30);
  assert.equal(filters.normalize([{type:"sharpness",enabled:false}])[0].enabled,false);
});
test("bounds, allowlist, and crop constraints",()=>{
  assert.deepEqual(filters.normalize([{type:"__proto__"},{type:"other"},{type:"color",params:{hue:200,brightness:Infinity,secret:"no"}},{type:"crop",params:{left:80,right:90}}]),[
    {type:"color",enabled:true,params:{hue:180,saturation:0,contrast:0,brightness:0,gamma:0,temperature:0}},
    {type:"crop",enabled:true,params:{left:80,right:18,top:0,bottom:0}}
  ]);
  assert.equal(filters.normalize(Array(30).fill({type:"color"})).length,8);
});
test("LUT validates bounded dimensions and entire finite RGB payload",()=>{
 const lut=filters.parseCube("TITLE \"identity\"\nLUT_3D_SIZE 2\n0 0 0\n1 0 0\n0 1 0\n1 1 0\n0 0 1\n1 0 1\n0 1 1\n1 1 1");
 assert.equal(lut.values.length,24);
 assert.equal(filters.normalize([{type:"lut",lut}]).length,1);
 assert.throws(()=>filters.parseCube("LUT_3D_SIZE 99"));
 assert.throws(()=>filters.parseCube("LUT_3D_SIZE 2\nNaN 1 1"));
 assert.deepEqual(filters.normalize([{type:"lut",lut:{...lut,values:[0]}}]),[]);
});
test("Android and web use byte-identical fragment and vertex programs",async()=>{
 const {readFileSync}=await import("node:fs");
 const {vertex,fragment}=require("../public/source-video-filter-renderer.js");
 for(const [name,source] of [["vertex",vertex],["fragment",fragment]]){
   assert.equal(readFileSync(new URL("../android/app/src/main/res/raw/source_filter_"+name+".glsl",import.meta.url),"utf8"),source+"\n");
 }
});
