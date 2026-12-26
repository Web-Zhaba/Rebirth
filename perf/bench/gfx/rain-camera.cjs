// Run from the repo root with playwright-core available, using a fresh, disposable Chromium profile.
// node perf/bench/gfx/rain-camera.cjs <empty-output-dir> [--software]
// RAIN_BROWSER=/path/to/chrome, RAIN_WIDTH=1280 RAIN_HEIGHT=720 RAIN_SECS=30 RAIN_REPS=3.
// Uses real rendering and a real isolated sim worker. Development overrides force repeatable weather.
const {chromium}=require('playwright-core');
const fs=require('node:fs'),path=require('node:path');
const out=process.argv[2]; if(!out) throw Error('Provide an empty output directory');
if(fs.existsSync(out)&&fs.readdirSync(out).length)throw Error('Use an empty output directory');
fs.mkdirSync(out,{recursive:true});
(async()=>{
 const {createServer}=await import('vite');
 const server=await createServer({server:{port:0,strictPort:false,host:'127.0.0.1'},logLevel:'warn'});
 await server.listen();
 let b;
 try{
  const fallback=process.argv.includes('--software');
  const args=['--enable-unsafe-webgpu','--ignore-gpu-blocklist',...(fallback?['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--enable-features=Vulkan','--use-vulkan=swiftshader','--disable-vulkan-surface']:[])];
  const width=+(process.env.RAIN_WIDTH||1280),height=+(process.env.RAIN_HEIGHT||720),duration=1000*+(process.env.RAIN_SECS||30), reps=+(process.env.RAIN_REPS||3);
  b=await chromium.launch({...(process.env.RAIN_BROWSER?{executablePath:process.env.RAIN_BROWSER}:{channel:'chrome'}),headless:true,args, ...(process.env.RAIN_HTTPS_PROXY?{proxy:{server:process.env.RAIN_HTTPS_PROXY,bypass:'127.0.0.1,localhost'}}:{})});
  const p=await b.newPage({viewport:{width,height},deviceScaleFactor:1});
  const errors=[],warnings=[],net={failed:0};
  p.on('pageerror',e=>errors.push(String(e))); p.on('console',m=>{if(/WGSL error|device lost|WebGPU error|uncaptured error/i.test(m.text()))errors.push(m.text()); if(m.type()==='warning'&&warnings.length<50)warnings.push(m.text().slice(0,200));});
  p.on('requestfailed',r=>{if(net.failed++<8) console.warn('network',new URL(r.url()).hostname,r.failure()?.errorText);});
  await p.clock.setFixedTime(new Date('2026-12-01T10:00:00Z')); // freeze Date, never freeze performance.now or rAF
  if(process.env.RAIN_SMOKE_LIGHT==='1')await p.addInitScript(()=>{for(const [k,v] of Object.entries({'rebirth.shadows':'off','rebirth.antialias':'1','rebirth.renderScale':'0.75','rebirth.forest3d':'0'}))localStorage.setItem(k,v);});
  await p.goto('http://127.0.0.1:' +server.httpServer.address().port,{waitUntil:'domcontentloaded'});
  await p.waitForFunction(()=>window.__engine&&window.simClient?.loaded.value,null,{timeout:60000});
  const adapter=await p.evaluate(()=>{const e=window.__engine.engine,a=e.gpu.adapter.info;return {vendor:a.vendor,architecture:a.architecture,description:a.description,fallback:a.isFallbackAdapter,timestamps:e.gpu.timestamps};});
  console.log('adapter',adapter);
  if(!fallback&&(adapter.fallback||/swiftshader|llvmpipe|lavapipe|software/i.test(JSON.stringify(adapter))))throw Error('Software adapter detected; use --software to record a separately labeled software-only run.');
  const found=await p.evaluate(async()=>{window.simClient.setSpeed(0);const {resourcePort}=await import('/src/ui/resourcePort.ts'),{CANON_VERSION}=await import('/src/sim/worldTypes.ts');const port=resourcePort.peek();if(!port)throw Error('Missing independent-settlement worker');return await port.found({name:'Rain camera QA',cultureId:'culture.veche',canonVersion:CANON_VERSION,lngLat:[41.86946,56.26193],clientNonce:'rain.camera.qa.1'});});
  console.log('found',found); if(!found?.ok)throw Error('Fresh independent town refused: '+JSON.stringify(found));
  await p.waitForFunction(()=>window.simClient?.state.value&&window.engineWeather,null,{timeout:60000});
  await p.addScriptTag({path:'.claude/bench.js'});
  await p.evaluate(async()=>{
    window.__bench.pin();
    window.pose={center:[41.86946,56.26193],distance:110,pitch:74,heading:120};
    window.__engine.view.jumpTo(window.pose);
    Object.assign(window.engineWeather.override,{snowing:false,snowpack:0,ice:0,wind:6,dust:0,thunder:0,flash:0,precip:0});
  });
  const result={adapter,browser:b.version(),hardware:adapter.fallback?'software-only':'read adapter details',settings:process.env.RAIN_SMOKE_LIGHT==='1'?'functional smoke only: no shadows, no antialiasing, no vegetation, scale 0.75':'defaults',viewport:{width,height},duration,reps,rows:[],errors,warnings,net};
  const cells=[{wet:false,orbit:false},{wet:true,orbit:false},{wet:true,orbit:true},{wet:false,orbit:true}];
  await p.waitForTimeout(5000);
  for(let i=0;i<reps;i++)for(let j=0;j<4;j++){
    const c=cells[(i%2===0?j:3-j)];const label=(c.wet?'rain':'dry')+'-'+(c.orbit?'moving':'stationary');
    const data=await p.evaluate(async({wet,orbit,duration})=>{
      const {view,engine:e}=window.__engine, weather=window.engineWeather;
      const pose=window.pose, radius=.00022;
      const heap=()=>performance.memory?.usedJSHeapSize??null;
      const inspect=()=>({drawBuffer:[e.canvas.width,e.canvas.height],msaa:e.target.sampleCount,gpuSamples:e.timer?.sampled??null,gpuSkipped:e.timer?.skippedBusy??null,terrain:{...e.terrain.stats},cloud:weather.info(),count:weather.precip.look?.count??0,heap:heap()});
      weather.override.precip=wet?2.505:0; view.jumpTo(pose); 
      const at=t=>({center:[pose.center[0]+radius*Math.sin(t),pose.center[1]+radius*.31*(1-Math.cos(t))],heading:pose.heading+7*Math.sin(t),distance:pose.distance,pitch:pose.pitch});
      await new Promise(r=>setTimeout(r,1500)); // allow the weather and any earlier GPU samples to settle
      const begin=inspect(),samples=[],gpu=[];let start=null;
      const offB=e.onBeforeFrame(n=>{if(start===null)start=n;if(orbit)view.jumpTo(at(2*Math.PI*(n-start)/duration));});
      const off=e.onFrame(s=>samples.push([s.interval,s.cpu,weather.precip.look?.count??0,s.postDrawCpu??null,s.skippedForGpu??null,e.timer?.lastExtra??null]));
      const offG=e.onGpu(ms=>gpu.push(ms));
      try{await new Promise(r=>setTimeout(r,duration));}finally{offB();off();offG();}
      return {begin,end:inspect(),samples,gpu};
    },{...c,duration});
    // First interval can include the warmup tail. CPU excludes external sampling observers; on old builds it also excludes internal label callbacks;
    // interval is between actually submitted frames, not a reconstruction from CPU/GPU.
    const samples=data.samples.slice(1),quant=(a,q)=>a.length?[...a].sort((a,b)=>a-b)[Math.min(a.length-1,Math.ceil(a.length*q)-1)]:null;
    const qs=a=>[.5,.95,.99].map(q=>quant(a,q));
    const row={label,rep:i,frames:samples.length,intervalOver694:samples.filter(v=>v[0]>1000/144).length,intervalOver1389:samples.filter(v=>v[0]>2000/144).length,skippedGpu:samples[0]?.[4]===null?null:samples.reduce((n,v)=>n+(v[4]??0),0),iv:qs(samples.map(v=>v[0])),cpu:qs(samples.map(v=>v[1])),gpuP50P95P99:qs(data.gpu),postDrawCpuP50P95P99:qs(samples.map(v=>v[3]).filter(v=>v!==null)),...data};
    result.rows.push(row);fs.writeFileSync(path.join(out,'rain-camera.json'),JSON.stringify(result,null,2));
    console.log(label,i,'frames',row.frames,'iv p50/p95/p99',row.iv,'particles',row.end.count);
    if(errors.length){fs.writeFileSync(path.join(out,'INVALID-RUN.txt'),errors.join('\n'));throw Error(errors[0]);}
    if(!row.frames||(c.wet?!samples.every(s=>s[2]>0):!samples.every(s=>s[2]===0))) {
      const reason='Insufficient samples or wrong precipitation: '+label; fs.writeFileSync(path.join(out,'INVALID-RUN.txt'),reason); throw Error(reason);
    }
    if(i===0){const url=await p.evaluate(()=>new Promise((resolve,reject)=>{const e=window.__engine.engine, timer=setTimeout(()=>{off();reject(Error('No frame for capture'));},30000), off=e.onFrame(()=>{off();clearTimeout(timer);resolve(e.canvas.toDataURL());});}));fs.writeFileSync(path.join(out,label+'.png'),Buffer.from(url.split(',')[1],'base64'));}
  }
  if(errors.length)throw Error(errors.slice(0,2).join('\n'));
 }finally{if(b)await b.close();await server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
