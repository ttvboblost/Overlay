// Real output DOM/CSS with isolated fixture state; no accounts or production writes.
const {chromium}=require('playwright-core');
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
(async()=>{
 const browser=await chromium.launch({...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{channel:'chrome'}),args:['--no-sandbox']});
 try {
  const page=await browser.newPage();
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  const assertFits=async(width,height)=>{
   await page.waitForFunction(({width,height})=>{
    const b=document.querySelector('#output img')?.getBoundingClientRect();
    return b && Math.abs(b.x)<.1 && Math.abs(b.y)<.1 && Math.abs(b.width-width)<.1 && Math.abs(b.height-height)<.1;
   },{width,height});
   const b=await page.locator('#output img').boundingBox();
   assert.ok(Math.abs(b.x)<.1&&Math.abs(b.y)<.1&&Math.abs(b.width-width)<.1&&Math.abs(b.height-height)<.1,'All four scene edges must remain visible, without crop or gaps');
  };
  let state={currentScene:'start',scenes:[{id:'start',name:'Start',orientation:'landscape'}],layers:[{id:'background',sceneId:'start',type:'image',src:'https://fixture.test/background.gif',x:49,y:50,width:100,height:100,visible:true}],settings:{},updatedAt:1};
  await page.route('**/*',async route=>{
   const url=new URL(route.request().url());
   if(url.host==='fixture.test')return route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="960" height="540"><path fill="gold" d="M0 0H960V540H0Z"/></svg>'});
   if(url.host!=='output.test')return route.abort();
   if(url.pathname.startsWith('/api/state/'))return route.fulfill({json:{state}});
   const file=path.join(process.cwd(),'public',url.pathname.startsWith('/output/')?'index.html':url.pathname);
   if(!fs.existsSync(file))return route.fulfill({status:404,body:''});
   let body=fs.readFileSync(file,'utf8');
   if(url.pathname.startsWith('/output/'))body=body.replace('</head>','<script>window.__BOB_LOST_OUTPUT_BOOT__='+JSON.stringify(state)+'</script></head>');
   const ext=path.extname(file);
   return route.fulfill({contentType:({'.html':'text/html','.js':'application/javascript','.css':'text/css'})[ext]||'text/plain',body});
  });
  for(const orientation of ['landscape','portrait'])for(const layer of [{x:49,y:50,width:100,height:100},{x:48,y:52,width:95,height:95},{x:50,y:50,width:100,height:100}])for(const [width,height] of [[1920,1080],[1280,720],[1900,910],[800,360],[360,800]]){
   state.scenes[0].orientation=orientation;Object.assign(state.layers[0],layer);state.updatedAt++;
   await page.setViewportSize({width,height});
   await page.goto('http://output.test/output/isolated-test');
   await page.waitForSelector('#output img');
   const b=await page.locator('#output img').boundingBox();
   console.log('OUTPUT_FIT',width,height,JSON.stringify(b));
   await assertFits(width,height);
  }
  // Resize the same source, including a hidden/restored host and fractional bounds.
  // Retain the media node: fitting must not restart an animation or recreate a widget.
  await page.evaluate(()=>window.originalOutputImage=document.querySelector('#output img'));
  for(const [width,height] of [[1280,720],[1900,910],[360,800],[800,360],[1280,720]]){
   await page.setViewportSize({width,height});await assertFits(width,height);
   await page.evaluate(()=>{
    document.body.style.display='none';window.dispatchEvent(new Event('resize'));
    document.body.style.display='';window.dispatchEvent(new Event('pageshow'));
    document.dispatchEvent(new Event('visibilitychange'));
   });
   await assertFits(width,height);
   assert.ok(await page.evaluate(()=>window.originalOutputImage===document.querySelector('#output img')));
  }
  await page.locator('#output').evaluate(el=>Object.assign(el.style,{width:'713.25px',height:'412.75px'}));
  await assertFits(713.25,412.75);
  await page.locator('#output').evaluate(el=>{el.style.removeProperty('width');el.style.removeProperty('height')});
  await assertFits(1280,720);
  // A legacy image at (0,0) is centered on the top-left in both editor and output.
  // Do not auto-fill without the explicit repair action.
  state.scenes[0].orientation='landscape';Object.assign(state.layers[0],{x:0,y:0,width:100,height:100});state.updatedAt++;
  await page.setViewportSize({width:1920,height:1080});
  await page.goto('http://output.test/output/isolated-test');await page.waitForSelector('#output img');
  assert.deepEqual(await page.locator('#output img').boundingBox(),{x:-960,y:-540,width:1920,height:1080});
  state.scenes[0].orientation='landscape';Object.assign(state.layers[0],{x:25,y:30,width:20,height:15});state.updatedAt++;
  state.layers.push({id:'camera',sceneId:'start',type:'camera',x:75,y:25,width:25,height:20,visible:true});
  await page.setViewportSize({width:1920,height:1080});
  await page.goto('http://output.test/output/isolated-test');await page.waitForSelector('#output img');
  const partial=await page.locator('#output img').boundingBox();
  assert.equal(partial.x,288);assert.equal(partial.y,243);assert.equal(partial.width,384);assert.equal(partial.height,162);
  const camera=await page.locator('#output video').boundingBox();
  assert.deepEqual(camera,{x:1200,y:162,width:480,height:216});
  assert.equal(await page.locator('#output').evaluate(el=>getComputedStyle(el).backgroundColor),'rgba(0, 0, 0, 0)');
  assert.deepEqual(errors,[]);
 } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
