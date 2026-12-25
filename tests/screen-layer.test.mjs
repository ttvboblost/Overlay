import test from "node:test";
import assert from "node:assert/strict";
import {createRequire} from "node:module";
import {readFileSync} from "node:fs";
import vm from "node:vm";
import {toPublicState} from "../supabase/functions/studio-sync-v2/public-state.mjs";
import {projectSceneLayerFields as edgeFields} from "../supabase/functions/_shared/scene-layer-fields.mjs";
const require=createRequire(import.meta.url);
const {projectSceneLayerFields:renderFields}=require("../server/scene-layer-fields.js");
const {sceneVersions,applySceneEdit}=require("../server/scene-edit.js");
const {nativeScreenPlacement}=require("../public/scene-output-geometry.js");
const server=readFileSync(new URL("../server.js",import.meta.url),"utf8");
const sanitize=vm.runInNewContext(server.slice(server.indexOf("function sanitizeState"),server.indexOf("function send(ws,payload)"))+"\nsanitizeState",{projectSceneLayerFields:renderFields,URL});
const screen={id:"s",sceneId:"a",type:"screen",name:"Captura de tela",x:35,y:75,width:40,height:20,scaleX:1.2,scaleY:1.5,visible:true,src:"https://invalid.example/do-not-use",rotation:45,opacity:.5,crop:{top:.2},privateToken:"not projected"};
const text={id:"t",sceneId:"a",type:"text",text:"TOP",x:50,y:50,width:100,height:100};
const state={currentScene:"a",scenes:[{id:"a",name:"A",orientation:"portrait"},{id:"b",name:"B",orientation:"landscape"}],layers:[screen,text],deck:[]};

test("native screen placement persists through Render and Edge with bounded fields; no URL, private fields, or unsupported transforms",()=>{
 for(const safe of [sanitize(state),toPublicState(state)]){
  const l=safe.layers.find(l=>l.id==="s");
  assert.equal(l.type,"screen");
  assert.equal(l.src,"");assert.equal(l.text,"");
  for(const k of ["rotation","crop","opacity","privateToken"])assert.equal(Object.hasOwn(l,k),false);
  assert.equal(l.visible,true);
  assert.deepEqual(nativeScreenPlacement(safe.layers,"a"),{x:35,y:75,width:48,height:30,visible:true});
  assert.deepEqual(nativeScreenPlacement(safe.layers,"b"),{x:50,y:50,width:100,height:100,visible:true});
 }
 assert.deepEqual(renderFields(screen,"screen"),edgeFields(screen,"screen"));
});
test("screen is a single bottom native input per scene; editor cannot reorder or duplicate it",()=>{
 const initial=sanitize(state), command={sceneId:"a",scene:initial.scenes[0],baseVersion:sceneVersions(initial).a,layers:initial.layers};
 const edited=applySceneEdit(initial,{...command,layers:[{...screen,width:60,height:50},text]},sanitize);
 assert.ok(edited.state);
 assert.equal(nativeScreenPlacement(edited.state.layers,"a").width,72);
 assert.equal(applySceneEdit(initial,{...command,layers:[text,screen]},sanitize).error,"invalid_screen_layer");
 assert.equal(applySceneEdit(initial,{...command,layers:[screen,{...screen,id:"duplicate"},text]},sanitize).error,"invalid_screen_layer");
 assert.equal(sanitize({...state,layers:[screen,{...screen,id:"duplicate"}]}).layers.length,1);
});
test("screen metadata is exported only for the Android native output and not a duplicate browser video",()=>{
 const app=readFileSync(new URL("../public/studio-app.js",import.meta.url),"utf8");
 assert.match(app,/if\(outputParams.get\("native"\)==="1"\)\{\s*window\.BobNativeScreenPlacement=visuals\.nativeScreenPlacement/);
 assert.match(app,/sceneLayers=sceneLayers\.filter\(layer=>layer\.type!=="screen"\)/);
 const engine=readFileSync(new URL("../android/app/src/main/java/com/boblost/studio/live/LiveEngine.kt",import.meta.url),"utf8");
 assert.match(engine,/addFilter\(0, filter\)/);
 assert.match(engine,/withInitialScreenPlacement\(s\)/);
 assert.match(engine,/ScreenSource\(app, mp\)/);
 const render=readFileSync(new URL("../android/app/src/main/java/com/boblost/studio/live/NativeScreenPlacement.kt",import.meta.url),"utf8");
 assert.match(render,/glBindTexture\(GLES20\.GL_TEXTURE_2D, previousTexId\)/);
 assert.doesNotMatch(render,/MediaProjectionManager|createVirtualDisplay|Bitmap/);
});
