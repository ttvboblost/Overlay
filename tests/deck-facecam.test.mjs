import test from "node:test";
import assert from "node:assert/strict";
import camera from "../server/deck-facecam.js";

test("facecam changes only the requested camera in the current scene",()=>{
  const state={currentScene:"live",layers:[
    {id:"cam",type:"camera",sceneId:"live",x:40},
    {id:"title",type:"text",sceneId:"live"},
    {id:"other",type:"camera",sceneId:"intro",visible:true},
  ]};
  const off=camera.updateDeckFacecam(state,{sceneId:"live",layerId:"cam",visible:false});
  assert.equal(off.currentScene,"live");
  assert.deepEqual(off.layers[0],{...state.layers[0],visible:false});
  assert.equal(state.layers[0].visible,undefined);
  assert.equal(off.layers[1],state.layers[1]);
  assert.equal(off.layers[2],state.layers[2]);
  assert.equal(camera.updateDeckFacecam(off,{sceneId:"live",layerId:"cam",visible:true}).layers[0].visible,true);
  for(const [sceneId,layerId,visible] of [["intro","other",true],["live","other",true],["live","title",true],["live","cam","false"]]){
    assert.equal(camera.updateDeckFacecam(state,{sceneId,layerId,visible}),null);
  }
});
