const {chromium}=require("playwright-core");
const assert=require("node:assert/strict");
const path=require("node:path");
(async()=>{
  const browser=await chromium.launch({executablePath:process.env.CHROME_PATH,args:["--no-sandbox","--use-gl=angle","--use-angle=swiftshader","--enable-unsafe-swiftshader"]});
  try {
    const page=await browser.newPage({viewport:{width:480,height:300}});
    await page.setContent("<body><canvas id='screen'></canvas><canvas id='camera'></canvas><canvas id='overlay'></canvas></body>");
    for(const file of ["source-video-filters.js","source-video-filter-renderer.js"])await page.addScriptTag({path:path.join(__dirname,"../../public",file)});
    const result=await page.evaluate(()=>{
      function sampleCanvas(rgb){const c=document.createElement("canvas");c.width=c.height=32;const x=c.getContext("2d");x.fillStyle=rgb;x.fillRect(0,0,32,32);return c;}
      const screen=document.getElementById("screen"),camera=document.getElementById("camera"),overlay=document.getElementById("overlay");const s=BobSourceVideoFilterRenderer.create(screen),c=BobSourceVideoFilterRenderer.create(camera);
      const frame=sampleCanvas("rgb(80,120,160)"),cam=sampleCanvas("rgb(180,120,100)");
      overlay.width=overlay.height=32;overlay.getContext("2d").fillStyle="#ff9900";overlay.getContext("2d").fillRect(0,0,32,32);
      function snapshot(){const merged=document.createElement("canvas");merged.width=96;merged.height=32;const x=merged.getContext("2d");x.drawImage(screen,0,0);x.drawImage(camera,32,0);x.drawImage(overlay,64,0);return [16,48,80].map(i=>Array.from(x.getImageData(i,16,1,1).data));}
      function draw(){if(!s.draw(frame)||!c.draw(cam))throw Error("GPU draw failed");return snapshot();}
      const neutral=draw();
      s.setFilters(BobSourceVideoFilters.preset("youcut"));const screenOnly=draw();
      c.setFilters([{type:"color",params:{saturation:-100}}]);const both=draw();
      s.setFilters([]);const cameraOnly=draw();
      c.setFilters([{type:"colorKey",params:{red:180,green:120,blue:100,similarity:10,smoothness:5}}]);const keyed=draw();
      c.setFilters([]);const reset=draw();
      // The exact shared GLSL programs also exercise every catalog type.
      const pixel=(target,x,y)=>{const d=document.createElement("canvas");d.width=d.height=32;const g=d.getContext("2d");g.drawImage(target,0,0);return Array.from(g.getImageData(x,y,1,1).data);};
      const pattern=sampleCanvas("rgb(80,80,80)");const p=pattern.getContext("2d");p.fillStyle="rgb(140,140,140)";p.fillRect(16,16,1,1);
      function effect(stack,input=frame){s.setFilters(stack);if(!s.draw(input))throw Error("GPU effect failed");return [pixel(screen,16,16),pixel(screen,0,0)];}
      const sharp=effect([{type:"sharpness",params:{amount:50}}],pattern);
      const denoise=effect([{type:"denoise",params:{amount:100}}],pattern);
      const crop=effect([{type:"crop",params:{left:10,top:10}}]);
      const mask=effect([{type:"mask",params:{radius:100,feather:0}}]);
      const chroma=effect([{type:"chroma",params:{red:80,green:120,blue:160,similarity:1,smoothness:1}}]);
      const swap=BobSourceVideoFilters.parseCube("LUT_3D_SIZE 2\n0 0 0\n0 0 1\n0 1 0\n0 1 1\n1 0 0\n1 0 1\n1 1 0\n1 1 1");
      const lut=effect(BobSourceVideoFilters.packStack([{type:"lut",lut:swap}]));
      const colorA={type:"color",params:{brightness:50}},colorB={type:"color",params:{contrast:50}};
      const ordered=effect([colorA,colorB]),reordered=effect([colorB,colorA]);
      s.dispose();c.dispose();
      return {neutral,screenOnly,both,cameraOnly,keyed,reset,sharp,denoise,crop,mask,chroma,lut,ordered,reordered};
    });
    assert.deepEqual(result.neutral,[[80,120,160,255],[180,120,100,255],[255,153,0,255]]);
    assert.notDeepEqual(result.screenOnly[0],result.neutral[0]);assert.deepEqual(result.screenOnly.slice(1),result.neutral.slice(1));
    assert.deepEqual(result.both[0],result.screenOnly[0]);assert.notDeepEqual(result.both[1],result.screenOnly[1]);
    assert.deepEqual(result.cameraOnly[0],result.neutral[0]);assert.deepEqual(result.keyed[1],[0,0,0,0]);
    assert.deepEqual(result.reset,result.neutral);
    assert.ok(result.sharp[0][0]>140);assert.ok(result.denoise[0][0]<140);
    assert.deepEqual(result.crop[0],result.neutral[0]);assert.equal(result.crop[1][3],0);
    assert.deepEqual(result.mask[0],result.neutral[0]);assert.equal(result.mask[1][3],0);
    assert.equal(result.chroma[0][3],0);
    assert.ok(result.lut[0].slice(0,3).every((v,i)=>Math.abs(v-[160,120,80][i])<=2),JSON.stringify(result.lut));
    assert.notDeepEqual(result.ordered,result.reordered);
    console.log(JSON.stringify(result));console.log("Source filter pixel isolation passed (WebGL fixture)");
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1)});
