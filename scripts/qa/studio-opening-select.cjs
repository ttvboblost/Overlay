const {chromium}=require("playwright-core");
const {once}=require('node:events'), http=require('node:http'), fs=require('node:fs'),assert=require('node:assert/strict');
const base=require('node:path').resolve(__dirname,'../../public')+'/';
(async()=>{
 const server=http.createServer((req,res)=>{
 const match=/^\/(studio-live\.js|studio-select\.js|studio-controls\.css|studio-carbon\.css|studio-console\.css|studio-console-deck\.css|studio-loading-logo\.webp|android-offline\.html)$/.exec(req.url);
 if(match){res.setHeader('Content-Type',match[1].endsWith('.js')?'text/javascript':match[1].endsWith('.css')?'text/css':match[1].endsWith('.webp')?'image/webp':'text/html; charset=utf-8');return res.end(fs.readFileSync(base+match[1]));}
 if(req.url==='/api/live/destinations'){res.setHeader('Content-Type','application/json');return res.end(JSON.stringify({destinations:[{id:'youtube',name:'YouTube',ready:true,auto:true}]}));}
 res.setHeader('Content-Type','text/html; charset=utf-8');res.end('<html data-studio-skin="carbon"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="bls-studio-native-live" content="1"><link rel="stylesheet" href="/studio-controls.css"><link rel="stylesheet" href="/studio-carbon.css"><link rel="stylesheet" href="/studio-console.css"><link rel="stylesheet" href="/studio-console-deck.css"><div id="nativeLiveSetup"></div><script src="/studio-select.js" defer></script><script src="/studio-live.js" defer></script>');
 }).listen(0,'127.0.0.1');
 await once(server,'listening');
 const home='http://127.0.0.1:'+server.address().port;
 const browser=await chromium.launch({executablePath:process.env.CHROME_PATH || undefined,args:['--no-sandbox']});
 try {
 for(const [width,height] of [[390,820],[820,390]]){
 const page=await browser.newPage({viewport:{width,height},hasTouch:true,isMobile:true});page.setDefaultTimeout(6000);
 const errors=[];page.on('pageerror',err=>errors.push(err.message));
 await page.addInitScript(()=>{
   window.__startupReady=false;window.__startupProbes=0;
   window.Capacitor={isNativePlatform:()=>true,getPlatform:()=>'android',Plugins:{CapacitorHttp:{get:async()=>{window.__startupProbes++;return window.__startupReady?{status:200,data:"ok"}:{status:503,data:"<html>starting</html>"};}},BobLive:{
    getCapabilities:async()=>({localRecording:true,ramMb:4096,canDrawOverlays:true,internalAudio:true}),
    getStatus:async()=>({state:'idle'}),addListener:async()=>({remove(){}}),
   }}};
 });
 await page.goto(home+'/studio/fixture_room');
 await page.getByRole('button',{name:/Transmitir ao vivo/}).tap();
 await page.getByText('Opções da transmissão',{exact:true}).tap();
 const quality=page.locator('label').filter({hasText:/^Qualidade/}).locator('select'),source=page.locator('label').filter({hasText:/^Vídeo/}).locator('select');
 await source.tap();
 const menu=page.getByRole('listbox',{name:'Vídeo'});
 await menu.waitFor();assert.equal(await menu.getByRole('option').count(),2);
 let box=await menu.boundingBox();assert.ok(box.x>=0&&box.y>=0&&box.x+box.width<=width&&box.y+box.height<=height);
 if(width>height && process.env.STUDIO_PREVIEW_DIR) await page.screenshot({path:process.env.STUDIO_PREVIEW_DIR+'/Selecao-Camera-Tela.png'});
 await menu.getByRole('option',{name:'Câmera',exact:true}).tap();
 assert.equal(await source.inputValue(),'camera');
 await page.locator('label').filter({hasText:/^Câmera/}).locator('select').tap();
 await page.getByRole('listbox',{name:'Câmera',exact:true}).getByRole('option',{name:'Frontal',exact:true}).tap();
 assert.equal(await page.locator('label').filter({hasText:/^Câmera/}).locator('select').inputValue(),'front');
 await quality.focus();await page.keyboard.press('Enter');
 const settings=page.getByRole('listbox',{name:'Qualidade'});
 await settings.waitFor();
 await page.keyboard.press('Home');await page.keyboard.press('ArrowDown');await page.keyboard.press('Enter');
 assert.equal(await quality.inputValue(),'1080p');
 await quality.tap();await settings.waitFor();await page.keyboard.press('Escape');
 assert.equal(await settings.count(),0);assert.equal(await quality.inputValue(),'1080p');
 assert.deepEqual(errors,[]);
 await page.route('**/studio-loading-logo.webp', route => route.abort());
 await page.route('https://bob-lost-studio.onrender.com/**',route=>route.fulfill({contentType:'text/html',body:'<h1>Studio fixture ready</h1>'}));
 await page.clock.install();
 await page.goto(home+'/android-offline.html');
 await page.getByText('Carregando…',{exact:true}).waitFor();
 await page.getByRole('img',{name:'Bob Lost Studio'}).waitFor();
 const art=await page.getByRole('img',{name:'Bob Lost Studio'}).evaluate(async img=>{
   await img.decode();const css=getComputedStyle(img),r=img.getBoundingClientRect();
   return {width:img.naturalWidth,height:img.naturalHeight,fit:css.objectFit,rounded:css.borderTopLeftRadius,shownWidth:r.width};
 });
 assert.equal(art.width,416);assert.equal(art.height,416);assert.equal(art.fit,'contain');assert.equal(art.rounded,'0px');
 assert.ok(art.shownWidth>=Math.min(width,height*.82)-2,"full-bleed artwork");
 assert.equal(await page.getByRole('link',{name:'Tentar novamente'}).count(),0);
 if(process.env.STUDIO_PREVIEW_DIR)await page.screenshot({path:process.env.STUDIO_PREVIEW_DIR+'/Carregamento-'+width+'x'+height+'.png'});
 await page.clock.fastForward(8000);
 assert.equal(await page.evaluate(()=>window.__startupProbes),1);
 assert.equal(await page.getByRole('link',{name:'Tentar novamente'}).count(),0);
 assert.equal(await page.getByText('Carregando…',{exact:true}).count(),1);
 await page.clock.fastForward(12000);
 assert.equal(await page.evaluate(()=>window.__startupProbes),2);
 assert.equal(await page.getByRole('link',{name:'Tentar novamente'}).count(),0);
 await page.evaluate(()=>{window.__startupReady=true;});
 await page.clock.fastForward(15000);
 await page.getByRole('heading',{name:'Studio fixture ready'}).waitFor();
 await page.close();
 }
 console.log('PASS: real Live JS picker in portrait and landscape; touch/keyboard selection, Escape, Android offline full-screen loading, delayed native health check and automatic recovery');
 }finally { await browser.close();server.close(); }
})().catch(e=>{console.error(e);process.exit(1)});
