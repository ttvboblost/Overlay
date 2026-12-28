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
    if(!lut || !Number.isInteger(lut.size) || lut.size<2 || lut.size>33 || !Array.isArray(lut.values) || lut.values.length!==lut.size**3*3) return null;
    let validDomain=a=>Array.isArray(a)&&a.length===3&&a.every(n=>typeof n==="number"&&Number.isFinite(n)&&Math.abs(n)<=16);
    if(!validDomain(lut.min)||!validDomain(lut.max)||lut.min.some((n,i)=>n>=lut.max[i]) ||
       lut.values.some(n=>typeof n!=="number"||!Number.isFinite(n)||n<0||n>1))return null;
    return {size:lut.size,min:[...lut.min],max:[...lut.max],values:[...lut.values]};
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
  function preset(name) {
    if(!own(presets,name))return [];
    return normalize(Object.entries(presets[name]).map(([type,params])=>({type,params})));
  }
  return Object.freeze({MAX_FILTERS,catalog,rules,presetNames:Object.keys(presets),normalize,preset,parseCube});
});
