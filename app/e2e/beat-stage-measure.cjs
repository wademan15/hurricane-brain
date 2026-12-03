const path=require('path'); const fs=require('fs');
const app=path.resolve(__dirname,'..'); // Renders the Reinforce beat stage in Chromium and prints what it does to a tone, a chord, a harp and a stream. Usage: node e2e/beat-stage-measure.cjs
const {chromium}=require('playwright');
(async()=>{
  const js='window.BS=(()=>{'+require('node:module').stripTypeScriptTypes(fs.readFileSync(app+'/src/audio/library/beat-stage.ts','utf8')).replace(/^export /gm,'')+';return {BeatStage,BEAT_PARAMS};})();';
  const files={harp:fs.readdirSync(app+'/public/sounds/music/harp-concert').map(f=>app+'/public/sounds/music/harp-concert/'+f)[2], stream:app+'/public/sounds/nature/'+fs.readdirSync(app+'/public/sounds/nature').find(f=>/stream|brook|rain/.test(f))};
  const b64=Object.fromEntries(Object.entries(files).map(([k,f])=>[k,fs.readFileSync(f).toString('base64')]));
  const br=await chromium.launch(); const pg=await br.newPage();
  pg.on('console',m=>console.log('[page]',m.text()));
  await pg.addScriptTag({content:js});
  const res=await pg.evaluate(async(b64)=>{
    const SR=48000, SEC=24;
    const dec=async(s)=>{const bin=atob(s);const u=new Uint8Array(bin.length);for(let i=0;i<bin.length;i++)u[i]=bin.charCodeAt(i);const c=new OfflineAudioContext(2,SR,SR);return c.decodeAudioData(u.buffer);};
    const bufs={harp:await dec(b64.harp),stream:await dec(b64.stream)};
    async function render(src,drive){ // drive: fn(t)->BeatDrive|null
      const ctx=new OfflineAudioContext(2,SR*SEC,SR);
      const stage=new BS.BeatStage(ctx); stage.output.connect(ctx.destination);
      let node;
      if(src==='chord'){ node=ctx.createGain(); for(const [f,a] of [[110,.2],[220,.2],[330,.12],[440,.1],[880,.06],[1760,.03]]){const o=ctx.createOscillator();o.frequency.value=f;const g=ctx.createGain();g.gain.value=a;o.connect(g).connect(node);o.start();} }
      else if(typeof src==='number'){ node=ctx.createGain(); node.gain.value=.3; const o=ctx.createOscillator();o.frequency.value=src;o.connect(node);o.start(); }
      else { node=ctx.createBufferSource(); node.buffer=bufs[src]; node.loop=true; node.start(); }
      node.connect(stage.input);
      for(let t=0;t<SEC;t+=0.1){ const tt=t; ctx.suspend(tt).then(()=>{stage.drive(ctx.currentTime,drive(tt));ctx.resume();}); }
      const out=await ctx.startRendering(); return [out.getChannelData(0),out.getChannelData(1)];
    }
    const goertzel=(x,f,i0,i1)=>{let re=0,im=0;const w=2*Math.PI*f/SR;for(let i=i0;i<i1;i++){const h=0.5-0.5*Math.cos(2*Math.PI*(i-i0)/(i1-i0));re+=x[i]*h*Math.cos(w*i);im-=x[i]*h*Math.sin(w*i);}return 20*Math.log10(4*Math.hypot(re,im)/(i1-i0)+1e-12);};
    const rms=(x,i0,i1)=>{let e=0;for(let i=i0;i<i1;i++)e+=x[i]*x[i];return Math.sqrt(e/(i1-i0));};
    // envelope modulation at f: rms in 10ms hops then goertzel on that
    const envMod=(x,f,t0,t1)=>{const hop=SR/200|0;const e=[];for(let i=t0*SR|0;i+hop<t1*SR;i+=hop)e.push(rms(x,i,i+hop));const m=e.reduce((a,b)=>a+b,0)/e.length;let re=0,im=0;e.forEach((v,k)=>{const ph=2*Math.PI*f*k/200;re+=(v-m)*Math.cos(ph);im+=(v-m)*Math.sin(ph);});return 2*Math.hypot(re,im)/e.length/m;};
    const centroid=(x,t0,t1)=>{ // zero-crossing-free: use energy-weighted via first difference
      let a=0,b=0;for(let i=(t0*SR|0)+1;i<t1*SR;i++){const d=x[i]-x[i-1];a+=d*d;b+=x[i]*x[i];}return Math.asin(Math.min(1,Math.sqrt(a/b)/2))*SR/Math.PI;};
    const maxStep=(x)=>{let m=0;for(let i=1;i<x.length;i++)m=Math.max(m,Math.abs(x[i]-x[i-1]));return m;};
    const envFn=(t)=>t<2?0:Math.min(1,(t-2)/8, Math.max(0,(22-t)/8)+ (t<14?1:0)); // in 2..10, hold, out 14..22
    const env=(t)=> t<2?0: t<10?(t-2)/8 : t<14?1 : t<22?(22-t)/8 : 0;
    const R={};
    const mk=(method,strength,rate=10,extra={})=>(t)=>env(t)>0?{method,rateHz:rate,strength,env:env(t),...extra}:null;
    // 1 passthrough
    for(const src of ['chord','harp']){const [l,r]=await render(src,()=>null);const [l2]=await render(src,mk('binaural','full'));
      R['pass_'+src]={rms:rms(l,SR,SR*20), centroid:centroid(l,10,14), step:maxStep(l)}; R['bin_full_'+src]={rmsHold:rms(l2,SR*10,SR*14), rmsRef:rms(l,SR*10,SR*14), centroid:centroid(l2,10,14), step:maxStep(l2), mod5:envMod(l2,5,10,14), mod10:envMod(l2,10,10,14), refmod5:envMod(l,5,10,14), refmod10:envMod(l,10,10,14)};}
    // 2 single sine 220: sidebands
    {const [l,r]=await render(220,mk('binaural','medium'));const a=SR*10,b=SR*14;
     R.sine220={L210:goertzel(l,210,a,b),L220:goertzel(l,220,a,b),L230:goertzel(l,230,a,b),R220:goertzel(r,220,a,b),R210:goertzel(r,210,a,b),mod5L:envMod(l,5,10,14),mod10L:envMod(l,10,10,14),mod10R:envMod(r,10,10,14),afterL220:goertzel(l,220,SR*22.5,SR*24),step:maxStep(l),stepR:maxStep(r)};}
    for(const f of [300,400,450,520]){const [l,r]=await render(f,mk('binaural','medium'));R['near'+f]={mod5L:envMod(l,5,10,14),mod10L:envMod(l,10,10,14),modR:envMod(r,10,10,14)+envMod(r,5,10,14)};}
    {const [l,r]=await render(1000,mk('binaural','full'));R.sine1000={mod10:envMod(l,10,10,14),mod5:envMod(l,5,10,14)};}
    {const [l,r]=await render('harp',mk('binaural','medium'));const [l0,r0]=await render('harp',()=>null);R.harpMed={cL:centroid(l,10,14),cL0:centroid(l0,10,14),cR:centroid(r,10,14),cR0:centroid(r0,10,14),rmsL:rms(l,SR*10,SR*14),rmsL0:rms(l0,SR*10,SR*14),stepL:maxStep(l),step0:maxStep(l0),mod5:envMod(l,5,10,14),mod50:envMod(l0,5,10,14)};}
    // 3 monaural / swell
    for(const st of ['light','full']){const [l]=await render(220,mk('monaural',st));R['mon_'+st]={mod10:envMod(l,10,10,14),step:maxStep(l),peak:l.subarray(SR*10,SR*14).reduce((a,b)=>Math.max(a,b),0)};
      const [s]=await render('stream',mk('isochronic',st,6));const [s0]=await render('stream',()=>null);R['swell_'+st]={mod6:envMod(s,6,10,14),ref:envMod(s0,6,10,14),rms:rms(s,SR*10,SR*14),rmsRef:rms(s0,SR*10,SR*14)};}
    return R;
  },b64);
  console.log(JSON.stringify(res,null,1));
  await br.close();
})();
