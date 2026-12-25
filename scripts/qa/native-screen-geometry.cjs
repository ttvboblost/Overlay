"use strict";
// Compile and execute the exact Android GLES2 shaders in a synthetic local
// WebGL framebuffer. This verifies the transform math and black padding,
// not Android MediaProjection/encoder compatibility. No external media.
const assert=require("node:assert/strict");
const {readFileSync}=require("node:fs");
const {chromium}=require("playwright-core");
const source=readFileSync("android/app/src/main/java/com/boblost/studio/live/NativeScreenPlacement.kt","utf8");
const shaders=[...source.matchAll(/"""([\s\S]*?)"""/g)].map(x=>x[1]);
assert.equal(shaders.length,2);
(async()=>{
 const browser=await chromium.launch({...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{channel:"chrome"}),args:["--no-sandbox","--use-angle=swiftshader","--enable-unsafe-swiftshader"]});
 try{
  const page=await browser.newPage();
  for(const [width,height] of [[64,36],[36,64]]){
    const result=await page.evaluate(({shaders,width,height})=>{
      const canvas=document.createElement("canvas");canvas.width=width;canvas.height=height;
      const gl=canvas.getContext("webgl",{preserveDrawingBuffer:true,antialias:false});
      if(!gl)throw Error("WebGL unavailable");
      const program=gl.createProgram();
      for(const [i,type] of [gl.VERTEX_SHADER,gl.FRAGMENT_SHADER].entries()){const shader=gl.createShader(type);gl.shaderSource(shader,shaders[i]);gl.compileShader(shader);if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(shader));gl.attachShader(program,shader);}
      gl.linkProgram(program);if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program));gl.useProgram(program);
      const vertices=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,vertices);
      gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,0,0,0,1,-1,0,1,0,-1,1,0,0,1,1,1,0,1,1]),gl.STATIC_DRAW);
      for(const [name,size,offset] of [["aPosition",3,0],["aTextureCoord",2,12]]){const attr=gl.getAttribLocation(program,name);gl.enableVertexAttribArray(attr);gl.vertexAttribPointer(attr,size,gl.FLOAT,false,20,offset);}
      const texture=gl.createTexture();gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,texture);
      // Bottom-left red, bottom-right green, top-left blue, top-right yellow.
      gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,2,2,0,gl.RGBA,gl.UNSIGNED_BYTE,new Uint8Array([255,0,0,255,0,255,0,255,0,0,255,255,255,255,0,255]));
      for(const param of [gl.TEXTURE_MIN_FILTER,gl.TEXTURE_MAG_FILTER])gl.texParameteri(gl.TEXTURE_2D,param,gl.NEAREST);
      gl.uniform1i(gl.getUniformLocation(program,"uSampler"),0);
      gl.viewport(0,0,width,height);
      const read=(u,v)=>{const pixel=new Uint8Array(4);gl.readPixels(Math.floor(width*u),Math.floor(height*v),1,1,gl.RGBA,gl.UNSIGNED_BYTE,pixel);return [...pixel];};
      function draw(rect,visible){gl.uniform4f(gl.getUniformLocation(program,"uRect"),...rect);gl.uniform1i(gl.getUniformLocation(program,"uVisible"),visible);gl.drawArrays(gl.TRIANGLE_STRIP,0,4);}
      // A deliberate asymmetric rect in lower-left of the composition.
      draw([.05,.55,.4,.4],1);
      const placed=[read(.14,.15),read(.35,.15),read(.14,.35),read(.35,.35),read(.14,.85),read(.85,.15)];
      draw([0,0,1,1],1);const full=[read(.25,.25),read(.75,.25),read(.25,.75),read(.75,.75)];
      draw([0,0,1,1],0);const black=read(.5,.5);
      return {placed,full,black,error:gl.getError()};
    },{shaders,width,height});
    const red=[255,0,0,255],green=[0,255,0,255],blue=[0,0,255,255],yellow=[255,255,0,255],black=[0,0,0,255];
    assert.deepEqual(result.placed,[red,green,blue,yellow,black,black]);
    assert.deepEqual(result.full,[red,green,blue,yellow]);
    assert.deepEqual(result.black,black);
    assert.equal(result.error,0);
  }
  console.log("PASS actual GLES2 shader on WebGL: move/resize, black outside, orientation, fullscreen identity.");
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1)});
