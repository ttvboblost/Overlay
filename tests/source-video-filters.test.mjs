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
test("wire profile is bounded and matches Render and Edge projections",async()=>{
 const {packStack}= await import("../supabase/functions/_shared/source-video-filters.mjs");
 const {projectSceneLayerFields:edge}=await import("../supabase/functions/_shared/scene-layer-fields.mjs");
 const {projectSceneLayerFields:server}=require("../server/scene-layer-fields.js");
 const lut=filters.parseCube("LUT_3D_SIZE 2\n0 0 0\n1 0 0\n0 1 0\n1 1 0\n0 0 1\n1 0 1\n0 1 1\n1 1 1");
 const list=[...filters.preset("youcut"),{type:"lut",lut},{type:"lut",lut}];
 const packed=filters.packStack(list);
 assert.equal(packed.length,2);assert.equal(packed[1].lut.rgb8.length,32);
 assert.deepEqual(filters.packStack(packed),packed);
 assert.deepEqual(packStack(list),packed);
 for(const type of ["screen","camera"]) {
   const source={type,videoFilters:list};
   assert.deepEqual(server(source),edge(source));assert.deepEqual(server(source).videoFilters,packed);
 }
 assert.equal(server({type:"image",videoFilters:list}).videoFilters,undefined);
});
test("camera profile survives visibility change and stale scene updates",async()=>{
 const g=require("../server/global-camera.js");
 const {projectGlobalCamera:edge}=await import("../supabase/functions/studio-sync-v2/global-camera.mjs");
 const initial={settings:{globalCamera:{enabled:true}},layers:[]};
 const updated=g.updateGlobalCameraFilters(initial,filters.preset("vibrante"));
 const cam=updated.settings.globalCamera;
 assert.equal(cam.enabled,true);assert.equal(cam.videoFilters[0].params.saturation,20);
 assert.deepEqual(edge(cam),cam);
 assert.deepEqual(g.updateGlobalCamera(updated,false).settings.globalCamera.videoFilters,cam.videoFilters);
 assert.deepEqual(g.preserveGlobalCamera({settings:{}},updated).settings.globalCamera,cam);
 assert.equal(g.updateGlobalCameraFilters(updated,[]).settings.globalCamera.videoFilters.length,0);
});
test("neutral or disabled profiles require no GPU pass or new native capability",async()=>{
 const {activeStack:edge}=await import("../supabase/functions/_shared/source-video-filters.mjs");
 const list=[...filters.preset("natural"),{type:"sharpness",params:{amount:0}},{type:"denoise",enabled:false,params:{amount:100}},{type:"crop"},{type:"mask"}];
 assert.equal(filters.activeStack(list).length,0);
 assert.deepEqual(edge(list),filters.activeStack(list));
 assert.equal(filters.activeStack(filters.preset("gaming")).length,2);
});
test("staging and production public projection preserve independent camera and screen stacks",async()=>{
 const {toPublicState:prod}=await import("../supabase/functions/studio-sync-v2/public-state.mjs");
 const {toPublicState:staging}=await import("../supabase/functions/studio-sync-staging/public-state.mjs");
 const input={currentScene:"scene",scenes:[{id:"scene",name:"Fixture"}],layers:[
   {id:"screen",sceneId:"scene",type:"screen",videoFilters:filters.preset("youcut"),secret:"never expose"},
   {id:"camera",sceneId:"scene",type:"camera",videoFilters:filters.preset("natural")},],
   settings:{globalCamera:{enabled:true,videoFilters:filters.preset("vibrante")}},updatedAt:1};
 const a=prod(input),b=staging(input);
 assert.deepEqual(a,b);
 assert.equal(b.layers[0].type,"screen");assert.equal(b.layers[0].videoFilters[0].params.hue,30);
 assert.equal(b.settings.globalCamera.videoFilters[0].params.saturation,20);
 assert.equal(b.layers[0].secret,undefined);
});
