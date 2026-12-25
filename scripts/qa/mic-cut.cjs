// Bench measurement only. No capture devices, network or session required.
const {chromium}=require("playwright-core");
const assert=require("node:assert/strict");
const app=require("node:fs").readFileSync("public/studio-app.js","utf8");
const graph=app.slice(app.indexOf("let micCutEnabled"),app.indexOf("let audioRxContext"));
(async()=>{
  const browser=await chromium.launch({executablePath:process.env.CHROME_PATH});
  try{
    const page=await browser.newPage();
    for(const rate of [44100,48000]){
      const results=await page.evaluate(async ({graph,rate})=>{
        const api=Function(graph+";return {micVoicePath,setMicCut}")();
        const rows=[];
        for(const frequency of [30,80,1000]){
          const ctx=new OfflineAudioContext(1,rate,rate);
          const osc=ctx.createOscillator();
          osc.frequency.value=frequency;
          api.setMicCut(false);
          api.micVoicePath(ctx,osc).connect(ctx.destination);
          osc.start();
          const pauses=[.2,.21,.22,.65].map((t,i)=>ctx.suspend(t).then(()=>{
            api.setMicCut(i%2===0);
            return ctx.resume();
          }));
          const rendered=await ctx.startRendering();
          await Promise.all(pauses);
          const a=rendered.getChannelData(0);
          const power=t=>a.slice(Math.round(t*rate),Math.round((t+.1)*rate)).reduce((s,x)=>s+x*x,0);
          let jump=0,peak=0;
          for(let i=1;i<a.length;i++){
            jump=Math.max(jump,Math.abs(a[i]-a[i-1]));
            peak=Math.max(peak,Math.abs(a[i]));
          }
          rows.push({frequency,db:10*Math.log10(power(.45)/power(.05)),back:power(.85)/power(.05),jump,peak});
        }
        return rows;
      },{graph,rate});
      console.table(results);
      assert.ok(results[0].db < -15);
      assert.ok(Math.abs(results[1].db+3)<.2);
      assert.ok(Math.abs(results[2].db)<.15);
      for(const r of results){
        assert.ok(Math.abs(r.back-1)<.005 && r.peak<1.01);
        assert.ok(r.jump<2*Math.PI*r.frequency/rate+.008);
      }
    }
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
