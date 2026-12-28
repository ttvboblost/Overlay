(function(root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.BobSourceVideoFilters = factory();
})(globalThis, function() {
  "use strict";
  const MAX_FILTERS = 8;
  const rules = Object.freeze({
    color: Object.freeze({hue:[-180,180,0], saturation:[-100,100,0], contrast:[-100,100,0], brightness:[-100,100,0], gamma:[-100,100,0], temperature:[-100,100,0]}),
    sharpness: Object.freeze({amount:[0,100,0]}),
    denoise: Object.freeze({amount:[0,100,0]}),
    chroma: Object.freeze({red:[0,255,0],green:[0,255,255],blue:[0,255,0],similarity:[0,100,20],smoothness:[0,100,10]}),
    colorKey: Object.freeze({red:[0,255,0],green:[0,255,255],blue:[0,255,0],similarity:[0,100,20],smoothness:[0,100,10]}),
    crop: Object.freeze({left:[0,98,0],right:[0,98,0],top:[0,98,0],bottom:[0,98,0]}),
    mask: Object.freeze({radius:[0,100,0], feather:[0,100,0]}),
    lut: Object.freeze({strength:[0,100,100]})
  });
  const catalog = Object.freeze({
    color:"Correção de cor",sharpness:"Nitidez",denoise:"Redução de ruído visual",
    chroma:"Chroma Key",colorKey:"Chave de cor",crop:"Recorte",mask:"Máscara arredondada",lut:"LUT (.cube)"
  });
  const presets = Object.freeze({
    natural:{color:{}},
    vibrante:{color:{saturation:20,contrast:12}},
    cinematico:{color:{saturation:-10,contrast:18,temperature:-8}},
    gaming:{color:{saturation:25,contrast:15},sharpness:{amount:12}},
    youcut:{color:{hue:30,contrast:30,saturation:30}}
  });
  const finite = (n,min,max,fallback) => typeof n==="number" && Number.isFinite(n) ? Math.max(min,Math.min(max,n)) : fallback;
  const own = (obj,k) => Object.prototype.hasOwnProperty.call(obj,k);

  // A bounded 3D LUT, no URLs or external imports. Standard .cube files
  // may use DOMAIN_MIN/MAX; keep the sampled domain alongside the cube.
  function parseCube(text) {
    if (typeof text!=="string" || text.length>2_000_000) throw Error("LUT muito grande");
    let size=0,min=[0,0,0],max=[1,1,1],values=[];
    for(const raw of text.split(/\r?\n/)) {
      const line=raw.replace(/#.*$/,"").trim(); if(!line)continue;
      if(/^TITLE\s+"/.test(line))continue;
      let a=line.split(/\s+/);
      if(a[0]==="LUT_3D_SIZE") {
        if(size || a.length!==2 || !/^\d+$/.test(a[1]) || +a[1]<2 || +a[1]>33) throw Error("Tamanho de LUT inválido");
        size=+a[1]; continue;
      }
      if(a[0]==="DOMAIN_MIN" || a[0]==="DOMAIN_MAX") {
        const d=a.slice(1).map(Number);
        if(a.length!==4 || d.some(n=>!Number.isFinite(n)||Math.abs(n)>16))throw Error("Domínio de LUT inválido");
        if(a[0]==="DOMAIN_MIN")min=d;else max=d;
        continue;
      }
      if(!size||a.length!==3||values.length>=size**3*3)throw Error("Formato .cube inválido");
      const d=a.map(Number);if(d.some(n=>!Number.isFinite(n)||n<0||n>1))throw Error("LUT deve conter RGB entre 0 e 1");
      values.push(...d);
    }
    if(!size||values.length!==size**3*3||min.some((n,i)=>n>=max[i]))throw Error("LUT incompleto");
    return {size,min,max,values};
  }
  function sanitizeLut(lut) {
    if(!lut || !Number.isInteger(lut.size) || lut.size<2 || lut.size>33) return null;
    let values=lut.values;
    if(typeof lut.rgb8==="string"){
      const count=lut.size**3*3;
      if(lut.size>17 || lut.rgb8.length!==Math.ceil(count/3)*4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(lut.rgb8))return null;
      try { const bytes=atob(lut.rgb8); if(bytes.length!==count)return null;values=Array.from(bytes,c=>c.charCodeAt(0)/255); }
      catch{return null;}
    }
    if(!Array.isArray(values)||values.length!==lut.size**3*3)return null;
    let validDomain=a=>Array.isArray(a)&&a.length===3&&a.every(n=>typeof n==="number"&&Number.isFinite(n)&&Math.abs(n)<=16);
    if(!validDomain(lut.min)||!validDomain(lut.max)||lut.min.some((n,i)=>n>=lut.max[i]) ||
       values.some(n=>typeof n!=="number"||!Number.isFinite(n)||n<0||n>1))return null;
    return {size:lut.size,min:[...lut.min],max:[...lut.max],values:[...values]};
  }
  function normalize(stack) {
    if(!Array.isArray(stack))return [];
    const result=[];
    for(const f of stack.slice(0,MAX_FILTERS)){
      if(!f||!own(rules,f.type))continue;
      const p=Object.fromEntries(Object.entries(rules[f.type]).map(([k,[min,max,def]])=>[k,finite(f.params?.[k],min,max,def)]));
      if(f.type==="crop") {
        p.right=Math.min(p.right,98-p.left);p.bottom=Math.min(p.bottom,98-p.top);
      }
      const entry={type:f.type,enabled:f.enabled!==false,params:p};
      if(f.type==="lut"){const lut=sanitizeLut(f.lut);if(!lut)continue;entry.lut=lut;}
      result.push(entry);
    }
    return result;
  }
  function packLut(lut){
    // A bounded 17³ 8-bit wire representation avoids multi-megabyte scene
    // payloads. GPU textures use the same interpolation/quantization.
    const n=Math.min(lut.size,17),old=lut.size;
    let bytes="";
    if(n===old){
      for(const value of lut.values)bytes+=String.fromCharCode(Math.round(value*255));
      return {size:n,min:lut.min,max:lut.max,rgb8:btoa(bytes)};
    }
    const sample=(r,g,b,c)=>{
      const idx=(a,d,e)=>lut.values[3*(a+d*old+e*old*old)+c];
      const low=[r,g,b].map(Math.floor);const high=low.map(v=>Math.min(old-1,v+1));
      const t=[r,g,b].map((v,i)=>v-low[i]);
      let value=0;
      for(let z=0;z<2;z++)for(let y=0;y<2;y++)for(let x=0;x<2;x++){
        value+=idx(x?high[0]:low[0],y?high[1]:low[1],z?high[2]:low[2])*
          (x?t[0]:1-t[0])*(y?t[1]:1-t[1])*(z?t[2]:1-t[2]);
      }
      return Math.round(Math.max(0,Math.min(1,value))*255);
    };
    for(let b=0;b<n;b++)for(let g=0;g<n;g++)for(let r=0;r<n;r++){
      const scale=(old-1)/(n-1);
      for(let c=0;c<3;c++)bytes+=String.fromCharCode(sample(r*scale,g*scale,b*scale,c));
    }
    return {size:n,min:lut.min,max:lut.max,rgb8:btoa(bytes)};
  }
  function packStack(stack) {
    let seenLut=false;
    return normalize(stack).flatMap(f=>{
      if(f.type!=="lut")return [f];
      if(seenLut)return [];seenLut=true;
      return [{...f,lut:packLut(f.lut)}];
    });
  }
  function activeStack(stack){
    return normalize(stack).filter(f=>{
      if(!f.enabled)return false;
      const p=f.params;
      if(f.type==="color"||f.type==="crop"||f.type==="mask")return Object.values(p).some(v=>v!==0);
      if(f.type==="sharpness"||f.type==="denoise")return p.amount!==0;
      if(f.type==="lut")return p.strength!==0;
      return true;
    });
  }
  function preset(name) {
    if(!own(presets,name))return [];
    return normalize(Object.entries(presets[name]).map(([type,params])=>({type,params})));
  }
  return Object.freeze({MAX_FILTERS,catalog,rules,presetNames:Object.keys(presets),normalize,activeStack,packStack,preset,parseCube});
});
