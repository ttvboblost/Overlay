// @ts-check
;(function (root, make) {
  "use strict";
  const api = make();
  if (typeof module === "object" && module.exports) module.exports = api;
  else /** @type {typeof globalThis & {BobLostSceneTransform?: typeof api}} */ (root).BobLostSceneTransform = api;
})(globalThis, () => {
  "use strict";

  /** @typedef {{left:number,right:number,top:number,bottom:number}} Crop */
  /** Scene X/Y are center positions in percent; width and height are percentages of their own scene axis. */
  /** @typedef {{x:number,y:number,width:number,height:number,rotation:number,crop:Crop,scaleX:number,scaleY:number,keepAspectRatio:boolean}} Transform */
  /** @typedef {{left:number,right:number,top:number,bottom:number}} Bounds */
  /** @typedef {{x:number|null,y:number|null}} Guides */
  /** @typedef {{transform:Transform,guides:Guides}} Result */
  /** @typedef {{id?:string,type?:string,x?:unknown,y?:unknown,width?:unknown,height?:unknown,rotation?:unknown,crop?:Partial<Crop>|null,scaleX?:unknown,scaleY?:unknown,keepAspectRatio?:unknown,visible?:boolean}} Layer */
  /** @typedef {{sceneWidth?:number,sceneHeight?:number,viewportWidth?:number,viewportHeight?:number,layers?:Layer[],excludeId?:string,snap?:boolean,thresholdPx?:number,safeZone?:number,lockAspectRatio?:boolean,allowRotate?:boolean}} Options */
  /** @typedef {{scale:number,rotation?:number,dx?:number,dy?:number,pivotX?:number,pivotY?:number}} Gesture */

  const radians = Math.PI / 180;
  const minVisible = 0.02;
  const blankGuides = () => ({x:null,y:null});
  const blankCrop = () => ({left:0,right:0,top:0,bottom:0});

  /** @param {unknown} n @param {number} fallback */
  function finite(n, fallback) {
    if (typeof n !== "number" && (typeof n !== "string" || !n.trim())) return fallback;
    const parsed = Number(n);
    return Number.isFinite(parsed) ? parsed : fallback;
  }

  /** @param {number} n @param {number} min @param {number} max */
  const clamp = (n,min,max) => Math.max(min,Math.min(max,n));
  /** @param {number} n */
  const angle = n => ((n % 360 + 540) % 360) - 180;
  /** @param {number} n @param {number} d */
  const positive = (n,d) => Math.max(1,finite(n,d));

  /** @param {Partial<Crop>|null|undefined} c @returns {Crop} */
  function cleanCrop(c) {
    const left = clamp(finite(c?.left,0),0,1-minVisible);
    const top = clamp(finite(c?.top,0),0,1-minVisible);
    return {
      left,
      right:clamp(finite(c?.right,0),0,Math.max(0,1-minVisible-left)),
      top,
      bottom:clamp(finite(c?.bottom,0),0,Math.max(0,1-minVisible-top)),
    };
  }

  /** @param {Layer} [layer] @returns {Transform} */
  function read(layer={}) {
    return {
      x:clamp(finite(layer.x,50),0,100), y:clamp(finite(layer.y,50),0,100),
      width:clamp(finite(layer.width,30),1,100), height:clamp(finite(layer.height,20),1,200),
      rotation:angle(finite(layer.rotation,0)), crop:cleanCrop(layer.crop),
      scaleX:clamp(finite(layer.scaleX,1),0.01,10), scaleY:clamp(finite(layer.scaleY,1),0.01,10),
      keepAspectRatio:typeof layer.keepAspectRatio === "boolean" ? layer.keepAspectRatio : (layer.type === "camera" || layer.type === "image"),
    };
  }

  /** @template {Layer} L @param {L} layer @param {Transform} transform @returns {L & Transform} */
  function write(layer,transform) {
    return Object.assign({},layer,read(transform));
  }

  /** @param {Layer} layer @returns {Transform} */
  function reset(layer) {
    const t = read(layer);
    return {...t,x:50,y:50,rotation:0,scaleX:1,scaleY:1,crop:blankCrop()};
  }

  /** @param {unknown} n @returns {string} */
  function inputValue(n) { return Number(finite(n,0).toFixed(1)).toString(); }

  const displayNumber = new Intl.NumberFormat("pt-BR",{maximumFractionDigits:1,useGrouping:false});
  /** @param {unknown} n @returns {string} */
  function format(n) { return displayNumber.format(finite(n,0)); }

  /** @param {unknown} value @param {number} [fallback] @returns {number} */
  function parse(value,fallback=0) {
    return finite(typeof value === "string" ? value.replace(",",".") : value,fallback);
  }

  /** @param {number} width @param {number} height @param {number} [sceneWidth] @param {number} [sceneHeight] */
  function fitViewport(width,height,sceneWidth=1920,sceneHeight=1080) {
    const sw = positive(sceneWidth,1920), sh = positive(sceneHeight,1080);
    const w = Math.max(0,finite(width,0)), h = Math.max(0,finite(height,0));
    const scale = Math.min(w/sw,h/sh);
    return {width:sw*scale,height:sh*scale,x:(w-sw*scale)/2,y:(h-sh*scale)/2,scale};
  }

  /** @param {Options} options */
  function scene(options) { return {w:positive(options.sceneWidth,1920),h:positive(options.sceneHeight,1080)}; }

  /** @param {number} x @param {number} y @param {number} theta */
  function rotate(x,y,theta) {
    const sin=Math.sin(theta),cos=Math.cos(theta);
    return {x:x*cos-y*sin,y:x*sin+y*cos};
  }

  /** @param {Transform} t @param {Options} [options] @returns {Bounds} */
  function bounds(t,options={}) {
    const {w,h}=scene(options);
    const dw=t.width/100*w*t.scaleX, dh=t.height/100*h*t.scaleY, theta=t.rotation*radians;
    const x1=dw*(t.crop.left-0.5), x2=dw*(0.5-t.crop.right);
    const y1=dh*(t.crop.top-0.5), y2=dh*(0.5-t.crop.bottom);
    const corners=[[x1,y1],[x2,y1],[x2,y2],[x1,y2]].map(([x,y])=>rotate(x,y,theta));
    const xs=corners.map(p=>p.x/w*100+t.x), ys=corners.map(p=>p.y/h*100+t.y);
    return {left:Math.min(...xs),right:Math.max(...xs),top:Math.min(...ys),bottom:Math.max(...ys)};
  }

  /** @param {Bounds} b */
  function axes(b) {
    return {x:[b.left,(b.left+b.right)/2,b.right],y:[b.top,(b.top+b.bottom)/2,b.bottom]};
  }

  /** @param {Options} o */
  function targets(o) {
    const safe=clamp(finite(o.safeZone,5),0,45);
    const x=[0,50,100,safe,100-safe], y=x.slice();
    for (const layer of o.layers || []) {
      if (layer.visible === false || (o.excludeId !== undefined && layer.id === o.excludeId)) continue;
      const a=axes(bounds(read(layer),o));
      x.push(...a.x.filter(v=>v>=0 && v<=100));
      y.push(...a.y.filter(v=>v>=0 && v<=100));
    }
    return {x,y};
  }

  /** @param {Options} o */
  function threshold(o) {
    const {w,h}=scene(o), px=clamp(finite(o.thresholdPx,7),0,32);
    return {x:px/positive(o.viewportWidth,w)*100,y:px/positive(o.viewportHeight,h)*100};
  }

  /** @param {number[]} current @param {number[]} target @param {number} tolerance */
  function nearest(current,target,tolerance) {
    let dist=Infinity, delta=0, guide=/** @type {number|null} */ (null);
    for (const g of target) for (const c of current) {
      const d=g-c;
      if (Math.abs(d)<=tolerance && Math.abs(d)<dist) {
        dist=Math.abs(d);delta=d;guide=g;
      }
    }
    return {delta,guide};
  }

  /** @param {Transform} t @param {Options} o @returns {Result} */
  function snapTranslation(t,o) {
    const transform={...t,x:clamp(t.x,0,100),y:clamp(t.y,0,100)};
    if (o.snap === false) return {transform,guides:blankGuides()};
    const source=axes(bounds(transform,o)), dest=targets(o), limit=threshold(o);
    const x=nearest(source.x,dest.x,limit.x), y=nearest(source.y,dest.y,limit.y);
    const canX=transform.x+x.delta>=0&&transform.x+x.delta<=100;
    const canY=transform.y+y.delta>=0&&transform.y+y.delta<=100;
    if (canX) transform.x+=x.delta;
    if (canY) transform.y+=y.delta;
    return {transform,guides:{x:canX?x.guide:null,y:canY?y.guide:null}};
  }

  /** @param {Transform} t @param {number} dx @param {number} dy @param {Options} [options] @returns {Result} */
  function move(t,dx,dy,options={}) {
    return snapTranslation({...t,x:t.x+finite(dx,0),y:t.y+finite(dy,0)},options);
  }

  /** @param {string} value */
  function vector(value) {
    const long={top:"n",right:"e",bottom:"s",left:"w","top-right":"ne","bottom-right":"se","bottom-left":"sw","top-left":"nw"};
    const edge = /** @type {Record<string,string>} */ (long)[value] || value;
    if (!/^(n|ne|e|se|s|sw|w|nw)$/.test(edge)) return {x:0,y:0};
    return {x:edge.includes("e")?1:edge.includes("w")?-1:0,y:edge.includes("s")?1:edge.includes("n")?-1:0};
  }

  /** @param {Transform} t @param {{x:number,y:number}} side @param {Options} o */
  function handlePoint(t,side,o) {
    const {w,h}=scene(o);
    const p=rotate(side.x*t.width/200*w*t.scaleX,side.y*t.height/200*h*t.scaleY,t.rotation*radians);
    return {x:t.x+p.x/w*100,y:t.y+p.y/h*100};
  }

  /** @param {Transform} t @param {{x:number,y:number}} side @param {number} dx @param {number} dy @param {Options} o @returns {Transform} */
  function resizeRaw(t,side,dx,dy,o) {
    const {w,h}=scene(o), theta=t.rotation*radians;
    const local=rotate(dx/100*w,dy/100*h,-theta);
    const fullW=t.width/100*w*t.scaleX, fullH=t.height/100*h*t.scaleY;
    let width=t.width, height=t.height;
    if (o.lockAspectRatio ?? t.keepAspectRatio) {
      const vx=side.x*fullW,vy=side.y*fullH;
      const v2=vx*vx+vy*vy;
      const factor=clamp(1+(local.x*vx+local.y*vy)/v2,Math.max(1/t.width,1/t.height),Math.min(100/t.width,200/t.height));
      width*=factor;height*=factor;
    } else {
      width=clamp(t.width+side.x*local.x/(w*t.scaleX)*100,1,100);
      height=clamp(t.height+side.y*local.y/(h*t.scaleY)*100,1,200);
    }
    const offset=rotate(side.x*(width-t.width)/200*w*t.scaleX,side.y*(height-t.height)/200*h*t.scaleY,theta);
    return {...t,width,height,x:clamp(t.x+offset.x/w*100,0,100),y:clamp(t.y+offset.y/h*100,0,100)};
  }

  /** @param {Transform} t @param {string} edge @param {number} dx @param {number} dy @param {Options} [o] @returns {Result} */
  function resize(t,edge,dx,dy,o={}) {
    const side=vector(edge);
    if (!side.x&&!side.y) return {transform:{...t},guides:blankGuides()};
    dx=finite(dx,0);dy=finite(dy,0);
    const base=resizeRaw(t,side,dx,dy,o);
    if (o.snap===false) return {transform:base,guides:blankGuides()};
    const handle=handlePoint(base,side,o);
    const dest=targets(o), limit=threshold(o);
    const x=nearest([handle.x],dest.x,limit.x),y=nearest([handle.y],dest.y,limit.y);
    if (x.guide===null&&y.guide===null) return {transform:base,guides:blankGuides()};
    // For constrained handles the proposed point may be unreachable. Project
    // the correction onto the actual line of motion rather than miss the guide.
    const locked=o.lockAspectRatio ?? t.keepAspectRatio;
    if (locked || !side.x || !side.y) {
      const prev=handlePoint(t,side,o), {w,h}=scene(o);
      const theta=t.rotation*radians;
      const v=(locked||side.x) ? side.x*t.width/100*w*t.scaleX : 0;
      const z=(locked||side.y) ? side.y*t.height/100*h*t.scaleY : 0;
      const dir=rotate(v,z,theta), vx=dir.x/w*100,vy=dir.y/h*100;
      const ratioX=x.guide===null||Math.abs(vx)<1e-8?Infinity:x.delta/vx;
      const ratioY=y.guide===null||Math.abs(vy)<1e-8?Infinity:y.delta/vy;
      let ratio=Math.abs(ratioX)<=Math.abs(ratioY)?ratioX:ratioY;
      if (!Number.isFinite(ratio)||Math.hypot(ratio*vx/Math.max(limit.x,1e-8),ratio*vy/Math.max(limit.y,1e-8))>1.5) ratio=0;
      const result=resizeRaw(t,side,handle.x-prev.x+ratio*vx,handle.y-prev.y+ratio*vy,o);
      const actual=handlePoint(result,side,o);
      return {transform:result,guides:{x:x.guide!==null&&Math.abs(actual.x-x.guide)<1e-5?x.guide:null,y:y.guide!==null&&Math.abs(actual.y-y.guide)<1e-5?y.guide:null}};
    }
    const result=resizeRaw(t,side,dx+x.delta,dy+y.delta,o);
    const actual=handlePoint(result,side,o);
    return {transform:result,guides:{x:x.guide!==null&&Math.abs(actual.x-x.guide)<1e-5?x.guide:null,y:y.guide!==null&&Math.abs(actual.y-y.guide)<1e-5?y.guide:null}};
  }

  /** @param {Transform} t @param {Gesture} g @param {Options} [o] @returns {Result} */
  function pinch(t,g,o={}) {
    const {w,h}=scene(o);
    const factor=clamp(finite(g.scale,1),Math.max(1/t.width,1/t.height),Math.min(100/t.width,200/t.height));
    const turn=o.allowRotate===true?finite(g.rotation,0):0;
    const px=finite(g.pivotX,t.x),py=finite(g.pivotY,t.y);
    const offset=rotate((t.x-px)*w/100*factor,(t.y-py)*h/100*factor,turn*radians);
    return snapTranslation({...t,width:t.width*factor,height:t.height*factor,rotation:angle(t.rotation+turn),x:px+offset.x/w*100+finite(g.dx,0),y:py+offset.y/h*100+finite(g.dy,0)},o);
  }

  /** @param {Transform} t @param {string} edge @param {number} dx @param {number} dy @param {Options} [o] @returns {Result} */
  function crop(t,edge,dx,dy,o={}) {
    const side=vector(edge), {w,h}=scene(o);
    const local=rotate(finite(dx,0)/100*w,finite(dy,0)/100*h,-t.rotation*radians);
    const cut={...t.crop}, fx=local.x/(t.width/100*w*t.scaleX), fy=local.y/(t.height/100*h*t.scaleY);
    if (side.x<0) cut.left=clamp(cut.left+fx,0,Math.max(0,1-minVisible-cut.right));
    if (side.x>0) cut.right=clamp(cut.right-fx,0,Math.max(0,1-minVisible-cut.left));
    if (side.y<0) cut.top=clamp(cut.top+fy,0,Math.max(0,1-minVisible-cut.bottom));
    if (side.y>0) cut.bottom=clamp(cut.bottom-fy,0,Math.max(0,1-minVisible-cut.top));
    return {transform:{...t,crop:cut},guides:blankGuides()};
  }

  return {read,write,reset,format,inputValue,parse,fitViewport,bounds,move,resize,pinch,crop};
});
