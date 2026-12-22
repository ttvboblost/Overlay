import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { projectSceneLayerFields as edgeFields } from '../supabase/functions/_shared/scene-layer-fields.mjs';
import { toPublicState } from '../supabase/functions/studio-sync-v2/public-state.mjs';

const require = createRequire(import.meta.url);
const { projectSceneLayerFields: renderFields } = require('../server/scene-layer-fields.js');
const geometry = require('../public/scene-output-geometry.js');
const edited = {id:'widget',type:'iframe',sceneId:'s1',x:1.25,y:35.55,width:40,height:55,
  src:'https://widgets.example/embed',rotation:-31.25,scaleX:1.25,scaleY:.75,
  crop:{left:.12,right:.05,top:0,bottom:.1},viewportWidth:480,viewportHeight:640,
  keepAspectRatio:false,opacity:0};
const control = ['rotation','scaleX','scaleY','opacity','keepAspectRatio','crop','viewportWidth','viewportHeight'];
const settingsFrom = value => Object.fromEntries(control.filter(key => key in value).map(key=>[key,value[key]]));

test('Render sanitizer to persisted load retains precise v2 geometry and excludes private fields', () => {
  const state = {currentScene:'s1',scenes:[{id:'s1'}],layers:[{...edited,credential:'not public'}]};
  const server = readFileSync(new URL('../server.js',import.meta.url),'utf8');
  const sanitize = server.slice(server.indexOf('function sanitizeState('), server.indexOf('function send(ws,payload)'));
  const safe = vm.runInNewContext(sanitize+'\nsanitizeState(input);',{input:state,URL,projectSceneLayerFields:renderFields});
  assert.deepEqual(settingsFrom(safe.layers[0]),settingsFrom(edited));
  const loaded = toPublicState(JSON.parse(JSON.stringify(safe))).layers[0];
  assert.deepEqual(settingsFrom(loaded),settingsFrom(edited));
  assert.equal(loaded.x,1.25);
  assert.equal(loaded.y,35.55);
  assert.equal('credential' in loaded,false);
});

test('Edge projections agree on bounds and do not write v2 defaults into legacy layers', () => {
  const layer = {...edited,rotation:751.5,scaleX:0,scaleY:90,opacity:2,
    crop:{left:.9,right:.4,bottom:1,accountSecret:'no'},viewportWidth:10,viewportHeight:900000,fit:'url(evil)'};
  assert.deepEqual(renderFields(layer),edgeFields(layer));
  assert.equal(edgeFields(layer).rotation,31.5);
  assert.equal(edgeFields(layer).scaleX,.01);
  assert.equal(edgeFields(layer).scaleY,10);
  assert.equal(edgeFields(layer).opacity,1);
  assert.ok(edgeFields(layer).crop.left+edgeFields(layer).crop.right<=.98);
  assert.deepEqual(Object.keys(edgeFields(layer).crop).sort(),['bottom','left','right','top']);
  assert.equal(edgeFields(layer).viewportWidth,64);
  assert.equal(edgeFields(layer).viewportHeight,4096);
  assert.equal('fit' in edgeFields(layer),false);
  assert.deepEqual(edgeFields({type:'image'}),{});
  assert.deepEqual(edgeFields({type:'camera',facingMode:'environment',fit:'cover'}),{fit:'cover',facingMode:'environment'});
});

test('retains overscan for untouched layers while v2 composition is literal', () => {
  const raw={type:'image',x:49,y:49,width:96,height:97};
  assert.equal(geometry.geometry(raw).x,50);
  assert.equal(geometry.geometry(raw).width,100);
  assert.equal(geometry.geometry({...raw,rotation:0}).width,96);
  assert.equal(geometry.geometry({...raw,keepAspectRatio:true}).y,49);
});

test('clips before local-axis scaling and rotation and sets transparent layer alpha', () => {
  const frame={style:{}};
  geometry.applyFrame(frame,edited,5);
  assert.equal(frame.style.transform,'translate(-50%,-50%) rotate(-31.25deg) scale(1.25,0.75)');
  assert.equal(frame.style.clipPath,'inset(0% 5% 10% 12%)');
  assert.equal(frame.style.overflow,'hidden');
  assert.equal(frame.style.backgroundColor,'transparent');
  assert.equal(frame.style.opacity,'0');
  assert.equal(frame.style.zIndex,'6');
});

test('G42 native bridge reads only its app-compatible size and center', () => {
  const value=geometry.compatibleNativeFacecamPlacement({...edited,type:'camera'});
  assert.deepEqual(value,{x:edited.x,y:edited.y,width:50,height:41.25});
  assert.equal(geometry.compatibleNativeFacecamPlacement(null),null);
});
