/* Per-source WebGL1 renderer. No composite or other source is ever an input. */
(function(root,make){
  if(typeof module==="object"&&module.exports) module.exports=make(require("./source-video-filters.js"));
  else root.BobSourceVideoFilterRenderer=make(root.BobSourceVideoFilters);
})(globalThis,function(model){
  "use strict";
  const vertex = `attribute vec2 aPos; varying vec2 uv;
    void main(){gl_Position=vec4(aPos,0.,1.);uv=aPos*.5+.5;}`;
  const fragment = `precision mediump float;
    uniform sampler2D uInput, uLut;
    uniform int uType;
    uniform vec2 uPixel;
    uniform vec4 p0,p1;
    uniform vec3 uDomainMin,uDomainMax;
    uniform float uLutSize,uLutTiles;
    varying vec2 uv;
    vec4 inputAt(vec2 p){return texture2D(uInput,clamp(p,0.,1.));}
    vec3 rgb2ycc(vec3 c){return vec3(dot(c,vec3(.299,.587,.114)),dot(c,vec3(-.169,-.331,.5)),dot(c,vec3(.5,-.419,-.081)));}
    vec3 rotateHue(vec3 c,float a){
      float co=cos(a),si=sin(a);
      vec3 k=vec3(.577350269);
      return c*co+cross(k,c)*si+k*dot(k,c)*(1.-co);
    }
    vec3 lutSample(vec2 rg,float b){
      float n=uLutSize, tile=uLutTiles;
      vec2 cell=vec2(mod(b,tile),floor(b/tile));
      return texture2D(uLut,(cell*n + rg*(n-1.) + .5)/(tile*n)).rgb;
    }
    void main(){
      vec4 c=inputAt(uv);
      if(uType==1){
        vec3 v=rotateHue(c.rgb,p0.x);
        float gray=dot(v,vec3(.2126,.7152,.0722));
        v=mix(vec3(gray),v,p0.y);
        v=(v-.5)*p0.z+.5+p0.w;
        v=pow(clamp(v,0.,1.),vec3(p1.x));
        v+=vec3(p1.y,0.,-p1.y);
        c.rgb=clamp(v,0.,1.);
      }else if(uType==2 || uType==3){
        vec3 avg=(inputAt(uv+vec2(uPixel.x,0.)).rgb+inputAt(uv-vec2(uPixel.x,0.)).rgb+
                  inputAt(uv+vec2(0.,uPixel.y)).rgb+inputAt(uv-vec2(0.,uPixel.y)).rgb)*.25;
        c.rgb=clamp(uType==2?c.rgb+(c.rgb-avg)*p0.x:mix(c.rgb,avg,p0.x),0.,1.);
      }else if(uType==4 || uType==5){
        float d=uType==4?length(rgb2ycc(c.rgb).yz-rgb2ycc(p0.rgb).yz):distance(c.rgb,p0.rgb)/1.73205;
        c.a*=smoothstep(p0.w,p0.w+max(.001,p1.x),d);
      }else if(uType==6){
        if(uv.x<p0.x||uv.x>1.-p0.y||1.-uv.y<p0.z||1.-uv.y>1.-p0.w)c=vec4(0.);
      }else if(uType==7){
        vec2 a=abs(uv-.5);
        float r=p0.x;
        vec2 q=max(a-vec2(.5-r),vec2(0.));
        float d=length(q)-r;
        c.a*=1.-smoothstep(-max(.001,p0.y),.001,d);
      }else if(uType==8){
        vec3 v=clamp((c.rgb-uDomainMin)/(uDomainMax-uDomainMin),0.,1.);
        float z=v.b*(uLutSize-1.);
        vec3 mapped=mix(lutSample(v.rg,floor(z)),lutSample(v.rg,min(uLutSize-1.,floor(z)+1.)),fract(z));
        c.rgb=mix(c.rgb,mapped,p0.x);
      }
      gl_FragColor=c;
    }`;
  const types={color:1,sharpness:2,denoise:3,chroma:4,colorKey:5,crop:6,mask:7,lut:8};
  function uniforms(f){
    const p=f.params;
    switch(f.type){
      case "color":return [[p.hue*Math.PI/180,1+p.saturation/100,1+p.contrast/100,p.brightness/200],[Math.pow(2,-p.gamma/100),p.temperature/500,0,0]];
      case "sharpness":return [[p.amount/50,0,0,0],[0,0,0,0]];
      case "denoise":return [[p.amount/100,0,0,0],[0,0,0,0]];
      case "chroma":case "colorKey":return [[p.red/255,p.green/255,p.blue/255,p.similarity/100],[p.smoothness/100,0,0,0]];
      case "crop":return [[p.left/100,p.right/100,p.top/100,p.bottom/100],[0,0,0,0]];
      case "mask":return [[p.radius/200,p.feather/500,0,0],[0,0,0,0]];
      case "lut":return [[p.strength/100,0,0,0],[0,0,0,0]];
      default:return [[0,0,0,0],[0,0,0,0]];
    }
  }
  function lutAtlas(lut){
    const n=lut.size,tiles=Math.ceil(Math.sqrt(n)),width=tiles*n, data=new Uint8Array(width*width*4);
    for(let b=0;b<n;b++)for(let g=0;g<n;g++)for(let r=0;r<n;r++){
      const i=3*(r+g*n+b*n*n),j=4*((Math.floor(b/tiles)*n+g)*width+(b%tiles)*n+r);
      for(let c=0;c<3;c++)data[j+c]=Math.round(lut.values[i+c]*255);data[j+3]=255;
    }
    return {tiles,width,data};
  }
  function create(canvas){
    const gl=canvas.getContext("webgl",{alpha:true,premultipliedAlpha:false,preserveDrawingBuffer:true,antialias:false,depth:false});
    if(!gl)throw Error("A GPU não suporta filtros WebGL");
    function shader(kind,source){
      const s=gl.createShader(kind);gl.shaderSource(s,source);gl.compileShader(s);
      if(!gl.getShaderParameter(s,gl.COMPILE_STATUS)){const error=gl.getShaderInfoLog(s);gl.deleteShader(s);throw Error(error);}
      return s;
    }
    const vs=shader(gl.VERTEX_SHADER,vertex),fs=shader(gl.FRAGMENT_SHADER,fragment),program=gl.createProgram();
    gl.attachShader(program,vs);gl.attachShader(program,fs);gl.linkProgram(program);gl.deleteShader(vs);gl.deleteShader(fs);
    if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program));
    gl.useProgram(program);
    const pos=gl.getAttribLocation(program,"aPos"), loc={};
    for(const k of ["uInput","uLut","uType","uPixel","p0","p1","uDomainMin","uDomainMax","uLutSize","uLutTiles"])loc[k]=gl.getUniformLocation(program,k);
    const vertexBuffer=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,vertexBuffer);
    gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,1,-1,-1,1,1,1]),gl.STATIC_DRAW);
    gl.enableVertexAttribArray(pos);gl.vertexAttribPointer(pos,2,gl.FLOAT,false,0,0);
    function texture(){
      const t=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,t);
      for(const axis of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T])gl.texParameteri(gl.TEXTURE_2D,axis,gl.CLAMP_TO_EDGE);
      for(const filter of [gl.TEXTURE_MIN_FILTER,gl.TEXTURE_MAG_FILTER])gl.texParameteri(gl.TEXTURE_2D,filter,gl.LINEAR);
      return t;
    }
    const source=texture(),lutTex=texture(),buffers=[0,1].map(()=>({texture:texture(),fbo:gl.createFramebuffer()}));
    let width=0,height=0,stack=[],lutCache=null,released=false;
    gl.activeTexture(gl.TEXTURE1);gl.bindTexture(gl.TEXTURE_2D,lutTex);
    gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,1,1,0,gl.RGBA,gl.UNSIGNED_BYTE,new Uint8Array([0,0,0,255]));
    gl.uniform1i(loc.uInput,0);gl.uniform1i(loc.uLut,1);
    function resize(w,h){
      if(w===width&&h===height)return;
      width=w;height=h;canvas.width=w;canvas.height=h;
      gl.activeTexture(gl.TEXTURE0);
      for(const b of buffers){
        gl.bindTexture(gl.TEXTURE_2D,b.texture);gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,w,h,0,gl.RGBA,gl.UNSIGNED_BYTE,null);
        gl.bindFramebuffer(gl.FRAMEBUFFER,b.fbo);gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,b.texture,0);
        if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE)throw Error("Framebuffer incompleto");
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER,null);
    }
    function setFilters(next){stack=model.activeStack(next);lutCache=null;}
    function draw(input) {
      if(released||gl.isContextLost())return false;
      const w=input.videoWidth||input.naturalWidth||input.width,h=input.videoHeight||input.naturalHeight||input.height;
      if(!w||!h||w>gl.getParameter(gl.MAX_TEXTURE_SIZE)||h>gl.getParameter(gl.MAX_TEXTURE_SIZE))return false;
      resize(w,h);gl.viewport(0,0,width,height);gl.useProgram(program);
      gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,source);gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,true);
      gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,input);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,false);
      let tex=source;
      const passes=stack.length?stack:[null];
      passes.forEach((f,i)=>{
        const last=i===passes.length-1,b=buffers[i%2];
        gl.bindFramebuffer(gl.FRAMEBUFFER,last?null:b.fbo);
        gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,tex);
        gl.uniform1i(loc.uType,f?types[f.type]:0);
        gl.uniform2f(loc.uPixel,1/width,1/height);
        if(f){
          const [p0,p1]=uniforms(f);gl.uniform4fv(loc.p0,p0);gl.uniform4fv(loc.p1,p1);
          if(f.type==="lut"){
            gl.activeTexture(gl.TEXTURE1);gl.bindTexture(gl.TEXTURE_2D,lutTex);
            if(lutCache!==f.lut){
              const a=lutAtlas(f.lut);gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,a.width,a.width,0,gl.RGBA,gl.UNSIGNED_BYTE,a.data);
              gl.uniform1f(loc.uLutSize,f.lut.size);gl.uniform1f(loc.uLutTiles,a.tiles);
              gl.uniform3fv(loc.uDomainMin,f.lut.min);gl.uniform3fv(loc.uDomainMax,f.lut.max);lutCache=f.lut;
            }
          }
        }
        gl.drawArrays(gl.TRIANGLE_STRIP,0,4);tex=b.texture;
      });
      return gl.getError()===gl.NO_ERROR;
    }
    function dispose(){
      if(released)return;released=true;
      for(const b of buffers){gl.deleteTexture(b.texture);gl.deleteFramebuffer(b.fbo);}
      gl.deleteTexture(source);gl.deleteTexture(lutTex);gl.deleteBuffer(vertexBuffer);gl.deleteProgram(program);
    }
    return Object.freeze({setFilters,draw,dispose});
  }
  // Attach to one existing source, not to a composition. No additional
  // MediaStream or permissions. Neutral profiles use the original video path.
  function attach(video, next, {onError=()=>{}}={}){
    let canvas=null,renderer=null,active=false,ended=false,ticket=0,oldOpacity=video.style.opacity,lastTime=-1,dirty=true;
    const visible=()=>video.readyState>=2&&!video.paused&&video.videoWidth>0&&video.style.visibility!=="hidden";
    const cancel=()=>{if(ticket){cancelAnimationFrame(ticket);ticket=0;}};
    const clean=()=>{cancel();renderer?.dispose();renderer=null;canvas?.remove();canvas=null;video.style.opacity=oldOpacity;active=false;};
    function tick(){
      ticket=0;
      if(ended||!active)return;
      if(!video.isConnected){clean();return;}
      canvas.style.objectFit=video.style.objectFit||"cover";canvas.style.transform=video.style.transform;
      canvas.style.visibility=visible()?"visible":"hidden";
      try{
        if(visible()&&(dirty||video.currentTime!==lastTime)){
          if(!renderer.draw(video))throw Error("A GPU não aplicou os filtros de vídeo.");
          dirty=false;lastTime=video.currentTime;
        }
      }catch(error){clean();video.style.opacity="0";onError(error);return;}
      ticket=requestAnimationFrame(tick);
    }
    function update(profile){
      if(ended)return;
      const stack=model.activeStack(profile);
      if(!stack.length){clean();return;}
      if(!renderer){
        try{
          canvas=video.ownerDocument.createElement("canvas");
          Object.assign(canvas.style,{position:"absolute",inset:"0",width:"100%",height:"100%",pointerEvents:"none",visibility:"hidden"});
          canvas.setAttribute("aria-hidden","true");renderer=create(canvas);
          video.insertAdjacentElement("afterend",canvas);video.style.opacity="0";active=true;
        }catch(error){clean();video.style.opacity="0";onError(error);return;}
      }
      renderer.setFilters(stack);dirty=true;
      if(!ticket)ticket=requestAnimationFrame(tick);
    }
    update(next);
    return Object.freeze({update,dispose(){ended=true;clean();}});
  }
  return Object.freeze({create,attach,uniforms,lutAtlas,vertex,fragment});
});
