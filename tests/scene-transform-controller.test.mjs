import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import test from "node:test";
import { runInNewContext } from "node:vm";
import controller from "../public/scene-transform-controller.js";

const {read,write,reset,format,inputValue,parse,fitViewport,bounds,move,resize,pinch,crop}=controller;
const landscape={sceneWidth:1920,sceneHeight:1080,viewportWidth:960,viewportHeight:540};
const portrait={sceneWidth:1080,sceneHeight:1920,viewportWidth:540,viewportHeight:960};
const close=(a,b,msg="")=>assert.ok(Math.abs(a-b)<1e-7,`${msg} expected ${b}, got ${a}`);

test("legacy fields stay untouched until explicitly writing a selected layer",()=>{
  const layer={id:"qr",type:"iframe",src:"https://example.com/widget",width:100,height:200,x:26.888073,y:45.41284523,locked:true,widgetConfig:{manual:true}};
  const original=structuredClone(layer);
  const t=read(layer);
  assert.equal(t.keepAspectRatio,false);
  assert.equal(t.width,100);
  assert.equal(t.height,200);
  assert.equal(t.x,original.x);
  assert.equal(t.y,original.y);
  assert.deepEqual(layer,original);
  assert.equal(read({type:"image"}).keepAspectRatio,true);
  assert.equal(read({type:"camera"}).keepAspectRatio,true);
  assert.equal(read({type:"web_source",keepAspectRatio:true}).keepAspectRatio,true);
  const next=write(layer,{...t,rotation:45,crop:{left:0.21,right:0.15,top:0,bottom:0}});
  assert.deepEqual(layer,original);
  assert.equal(next.type,"iframe");
  assert.equal(next.src,layer.src);
  assert.equal(next.locked,true);
  assert.deepEqual(next.widgetConfig,{manual:true});
  assert.equal(next.x,original.x);
  assert.equal(read(next).crop.left,.21);
});

test("bounded numeric values, defaults and reset are safe for old and malformed inputs",()=>{
  const t=read({x:-200,y:160,width:0,height:Infinity,rotation:539,scaleX:200,scaleY:-1,crop:{left:.9,right:.9,bottom:2,top:NaN}});
  assert.equal(t.x,0);
  assert.equal(t.y,100);
  assert.equal(t.width,1);
  assert.equal(t.height,20);
  assert.equal(t.rotation,179);
  assert.equal(t.scaleX,10);
  assert.equal(t.scaleY,.01);
  close(t.crop.left+t.crop.right,.98);
  close(t.crop.top+t.crop.bottom,.98);
  assert.deepEqual(reset({...t,type:"image"}),{x:50,y:50,width:1,height:20,rotation:0,crop:{left:0,right:0,top:0,bottom:0},scaleX:1,scaleY:1,keepAspectRatio:false});
  assert.equal(format(23.456),"23,5");
  assert.equal(inputValue(23.456),"23.5");
  assert.equal(inputValue(23),"23");
  assert.equal(parse("23,456"),23.456);
  assert.equal(parse("",92),92);
});

test("stage fitting uses exact letterboxing and does not change saved geometry on orientation changes",()=>{
  const t=read({x:25,y:10,width:14,height:24.1234567});
  assert.deepEqual(fitViewport(800,800),{width:800,height:450,x:0,y:175,scale:800/1920});
  assert.deepEqual(fitViewport(800,800,1080,1920),{width:450,height:800,x:175,y:0,scale:800/1920});
  assert.deepEqual(bounds(t,landscape),bounds(t,portrait));
  assert.equal(t.height,24.1234567);
});

test("physical rotation is evaluated in scene pixels and crop is applied before rotation",()=>{
  const t=read({x:50,y:50,width:20,height:20,rotation:90,scaleX:1.25,crop:{left:.2}});
  const b=bounds(t,landscape);
  close(b.left,44.375);
  close(b.right,55.625);
  close(b.top,36.6666666667);
  close(b.bottom,72.2222222222);
  const p=bounds(t,portrait);
  assert.ok((p.right-p.left)>(b.right-b.left));
});

test("move snaps to edge, center, safe zone and visible neighbors at pixel thresholds",()=>{
  const t=read({x:20,y:18,width:20,height:20});
  assert.deepEqual(move(t,-9.4,31.6,landscape).guides,{x:0,y:50});
  const safe=move(t,-4.9,-2.8,landscape);
  assert.deepEqual(safe.guides,{x:5,y:5});
  close(safe.transform.x,15);
  close(safe.transform.y,15);
  const neighbors={...landscape,layers:[{id:"moving",x:34.49,y:38.62,width:7,height:8},{id:"hide",visible:false,x:34.6,y:39,width:25.2,height:20},{id:"other",x:30,y:28,width:10,height:20}],excludeId:"moving"};
  const result=move(t,14.5,20.6,neighbors);
  assert.deepEqual(result.guides,{x:25,y:28});
  close(result.transform.x,35);
  close(result.transform.y,38);
  assert.equal(move(t,-9,0,landscape).guides.x,null);
  assert.equal(move(t,-9,0,{...landscape,viewportWidth:480}).guides.x,0);
  assert.deepEqual(move(t,-9.6,20,{...landscape,snap:false}).guides,{x:null,y:null});
});

test("free edge and corner resizing preserve opposite anchors",()=>{
  const t=read({type:"iframe",x:50,y:50,width:20,height:20});
  const free={...landscape,snap:false};
  const result=resize(t,"nw",10,-6,free).transform,b=bounds(result,free);
  close(b.right,60); close(b.bottom,60);
  close(result.width,10);close(result.height,26);
  const e=resize(t,"e",5,100,free).transform;
  close(e.width,25);close(e.height,20);close(bounds(e,free).left,40);
  const smaller=resize(t,"ne",-100,100,free).transform;
  close(smaller.width,1);close(smaller.height,1);
});

test("locked rotated corner resize keeps physical aspect and the opposite anchor",()=>{
  const t=read({type:"camera",x:50,y:50,width:23,height:35,rotation:90});
  const result=resize(t,"se",-10,12,{...landscape,snap:false}).transform;
  close(result.width/result.height,t.width/t.height);
  const b=bounds(t,landscape),n=bounds(result,landscape);
  close(n.right,b.right);
  close(n.top,b.top);
  assert.ok(result.width>t.width);
});

test("resize snaps a reachable handle to a guide without moving the opposite handle",()=>{
  const t=read({type:"iframe",x:30,y:50,width:20,height:20});
  const result=resize(t,"e",9.5,0,landscape);
  assert.deepEqual(result.guides,{x:50,y:50});
  const b=bounds(result.transform,landscape);
  close(b.right,50);
  close(b.left,20);
  const image=read({type:"image",x:30,y:40,width:20,height:20});
  const locked=resize(image,"se",9.5,9.5,landscape);
  close(locked.transform.width,locked.transform.height);
  assert.equal(locked.guides.x,50);
  close(bounds(locked.transform,landscape).right,50);
});

test("pinch scales about its touch pivot, optionally rotates, and stays proportional",()=>{
  const t=read({x:50,y:50,width:20,height:10});
  const g={dx:2,dy:-1,scale:1.5,rotation:90,pivotX:40,pivotY:50};
  const moved=pinch(t,g,{...landscape,snap:false}).transform;
  close(moved.x,57);close(moved.y,49);
  close(moved.width,30);close(moved.height,15);
  assert.equal(moved.rotation,0);
  const rotated=pinch(t,g,{...landscape,snap:false,allowRotate:true}).transform;
  close(rotated.x,42);close(rotated.y,49+15*1920/1080);
  assert.equal(rotated.rotation,90);
});

test("crop moves local edges even when rotated and preserves outer transform",()=>{
  const t=read({x:30,y:30,width:20,height:30,rotation:90});
  const left=crop(t,"left",0,20*1920/1080*.2,landscape).transform;
  close(left.crop.left,.2);
  assert.equal(left.x,t.x);assert.equal(left.width,t.width);
  const saturated=crop(left,"right",0,-1000,landscape).transform;
  close(saturated.crop.left,.2);
  close(saturated.crop.right,.78);
  const restored=crop(saturated,"right",0,1000,landscape).transform;
  close(restored.crop.right,0);
  close(restored.crop.left,.2);
});

test("same API serves native browser entry point as a global",()=>{
  const scope={};
  runInNewContext(readFileSync(new URL("../public/scene-transform-controller.js",import.meta.url),"utf8"),scope);
  assert.equal(typeof scope.BobLostSceneTransform.pinch,"function");
  assert.equal(scope.BobLostSceneTransform.inputValue(1.123),"1.1");
});
