"use strict";

const {createHash}=require("node:crypto");
const versionsByState=new WeakMap();
const layerTypes=new Set(["image","camera","iframe","text","countdown","screen"]);
const MAX_STATE_BYTES=5*1024*1024;

const isId=(value,max)=>typeof value==="string"&&value.length>0&&value.length<=max&&!/[\u0000-\u001f\u007f]/u.test(value);
const isObject=value=>value&&typeof value==="object"&&!Array.isArray(value);

/** Opaque concurrency tokens scoped to a scene; changes to Deck/settings/currentScene do not invalidate them. */
function sceneVersions(state){
  if(!isObject(state))return Object.create(null);
  const cached=versionsByState.get(state);
  if(cached)return cached;
  const byScene=new Map();
  for(const layer of state.layers||[]){
    if(!byScene.has(layer.sceneId))byScene.set(layer.sceneId,[]);
    byScene.get(layer.sceneId).push(layer);
  }
  const result=Object.create(null);
  for(const scene of state.scenes||[]){
    result[scene.id]=createHash("sha256").update(JSON.stringify([scene,byScene.get(scene.id)||[]])).digest("hex");
  }
  Object.freeze(result);
  versionsByState.set(state,result);
  return result;
}

/** Run inside the existing room update queue, against its latest authoritative state.
 * sanitize is the same layer allowlist used by other Studio writes. It only sees the edited scene.
 */
function applySceneEdit(current,message,sanitize,now=Date.now){
  const {sceneId,scene,layers,baseVersion}=message;
  if(!isId(sceneId,64)||typeof baseVersion!=="string"||!/^[a-f0-9]{64}$/.test(baseVersion)||
     !isObject(scene)||scene.id!==sceneId||!Array.isArray(layers)||layers.length>80)return {error:"invalid_scene_edit"};

  const previousScene=current?.scenes?.find(item=>item.id===sceneId);
  if(!previousScene)return {error:"scene_missing"};
  if(sceneVersions(current)[sceneId]!==baseVersion)return {error:"scene_conflict"};

  const outside=current.layers.filter(layer=>layer.sceneId!==sceneId);
  if(outside.length+layers.length>80)return {error:"scene_layer_limit"};
  const ids=new Set(outside.map(item=>item.id));
  if(layers.filter(layer=>layer?.type==="screen").length>1||(layers.some(layer=>layer?.type==="screen")&&layers[0]?.type!=="screen"))return {error:"invalid_screen_layer"};
  for(const layer of layers){
    if(!isObject(layer)||layer.sceneId!==sceneId||!isId(layer.id,50)||ids.has(layer.id)||!layerTypes.has(layer.type))return {error:"invalid_scene_edit"};
    ids.add(layer.id);
  }
  // The editor may update the scene name/orientation, but never its presets, Deck order, or the remote active scene.
  const basicScene={id:sceneId,name:scene.name??previousScene.name,orientation:scene.orientation??previousScene.orientation};
  const clean=sanitize({scenes:[basicScene],currentScene:sceneId,layers});
  if(clean.layers.length!==layers.length||clean.layers.some((layer,index)=>layer.id!==layers[index].id))return {error:"invalid_scene_layer"};

  const first=current.layers.findIndex(layer=>layer.sceneId===sceneId);
  const newLayers=first===-1?[...outside,...clean.layers]:[...outside.slice(0,first),...clean.layers,...outside.slice(first)];
  const newState={...current,
    scenes:current.scenes.map(item=>item.id===sceneId?{...previousScene,name:clean.scenes[0].name,orientation:clean.scenes[0].orientation}:item),
    layers:newLayers,updatedAt:now()};
  if(Buffer.byteLength(JSON.stringify(newState))>MAX_STATE_BYTES-16384)return {error:"scene_payload_limit"};
  return {state:newState};
}

module.exports={sceneVersions,applySceneEdit};
