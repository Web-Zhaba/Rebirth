// Actual WebGPU A/B. Run from the repository root with a local Vite server:
// NODE_PATH=<playwright-core parent> node perf/bench/gfx/orbital-terminator.cjs <dir> <port> <before|after>
// TERM_CASES=north,atlantic,africa,oblique,night,day,local,localDusk,moving; CLOUD_QUALITY=low|medium|high.
// The "after" run also executes a numerical regression of the production WGSL.
// Fresh browser context and a fixed simulated settlement; no persistent user saves.
const fs=require('node:fs');
const path=require('node:path');
const {chromium}=require('playwright-core');
const [,,dir,port='19387',variant='after']=process.argv;
const cases=process.env.TERM_CASES?.split(',')||['north','atlantic','africa','oblique','night','day','local','localDusk','moving'];
const quality=process.env.CLOUD_QUALITY||'medium';
async function main(){
 fs.mkdirSync(dir,{recursive:true});
 const browser=await chromium.launch({channel:'msedge',headless:true,args:['--enable-unsafe-webgpu','--enable-gpu','--ignore-gpu-blocklist','--disable-gpu-vsync','--disable-frame-rate-limit']});
 try{
 const page=await browser.newPage({viewport:{width:1440,height:900}}),errors=[];
 page.on('pageerror',e=>{errors.push(e.message);console.error(e.message)});
 page.on('console',m=>{if(/WGSL.*error|validation error|invalid shader|pipeline.*invalid/i.test(m.text())){errors.push(m.text());console.warn(m.text().slice(0,1000));}});
 await page.goto('http://127.0.0.1:'+port+'/');
 await page.waitForFunction(()=>window.__engine&&window.simClient?.loaded.value,null,{timeout:60000});
 await page.evaluate(()=>{window.simClient.setSpeed(0);window.simClient.found({name:'Terminator',lat:56.26193,lng:41.86946,foundedAt:1765000000000},100);});
 await page.waitForFunction(()=>window.simClient.state.value&&window.engineWeather);
 await page.evaluate(()=>window.termLight=window.__engine.engine.light);
 await page.addScriptTag({path:'.claude/bench.js'});
 const setup=await page.evaluate(async quality=>{
   const {seasonPreview}=await import('/src/map/seasonPreview.ts');const {setCloudQuality}=await import('/src/map/clouds/settings.ts');
   setCloudQuality(quality);seasonPreview.value=1;window.termSeason=seasonPreview;const sc=window.simClient,s=sc.state.value;
   const w={...s.weather,now:{...s.weather.now,cloud:.52,precip:0,snow:false,wind:8},snowpack:0,ice:0};
   const pin={minute:360,weather:w};window.termPin=pin;const e=window.__engine.engine;e.light=window.termLight;
   e.onBeforeFrame(()=>{const cur=sc.state.value;if(cur.gameMinutes!==pin.minute||cur.weather!==w)sc.state.value={...cur,gameMinutes:pin.minute,weather:w,realTime:Date.now()};sc.gameClock.value=pin.minute;});
   const a=e.device.adapterInfo;return {adapter:[a.vendor,a.architecture,a.description,a.isFallbackAdapter],quality};
 },quality);
 await page.waitForFunction(()=>window.engineWeather.info().slots[0].loaded,null,{timeout:60000});
 // Evaluate the actual production WGSL on the same WebGPU device, not a JS
 // copy of the transfer function. This checks continuity and height ordering.
 if(variant!=='before'){
   const check=await page.evaluate(async()=>{
     const {default:atmosphere}=await import('/src/engine/sky/atmosphere.wgsl?raw');
     const d=window.__engine.engine.device;
     const heights=[0,1000,4000,8000,12000,50000], lo=-180, hi=300, n=hi-lo+1;
     const pos=heights.flatMap(h=>Array.from({length:n},(_,i)=>[h,Math.sin((lo+i)*Math.PI/1800)]));
     const code=`struct Frame { sun:vec4f,eye:vec4f }; const frame=Frame(vec4f(0,0,1,1),vec4f(0));\n${atmosphere}
       @group(0) @binding(0) var<storage,read> params:array<vec2f>;
       @group(0) @binding(1) var<storage,read_write> result:array<vec4f>;
       @compute @workgroup_size(64) fn main(@builtin(global_invocation_id) id:vec3u){
         if(id.x>=arrayLength(&params)){return;}
         let h=params[id.x].x;let solar=params[id.x].y;
         let transmission=orbitalSunTransmission(h,solar);
         result[id.x]=vec4f(transmission,orbitalAirSource(h,solar).b);
       }`;
     const module=d.createShaderModule({code});const messages=(await module.getCompilationInfo()).messages.filter(m=>m.type==='error');
     if(messages.length)throw Error(messages.map(m=>m.message).join('\n'));
     const pipe=d.createComputePipeline({layout:'auto',compute:{module,entryPoint:'main'}});
     const input=d.createBuffer({size:pos.length*8,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST});
     const output=d.createBuffer({size:pos.length*16,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC});
     const read=d.createBuffer({size:output.size,usage:GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST});
     d.queue.writeBuffer(input,0,new Float32Array(pos.flat()));
     const group=d.createBindGroup({layout:pipe.getBindGroupLayout(0),entries:[{binding:0,resource:{buffer:input}},{binding:1,resource:{buffer:output}}]});
     const enc=d.createCommandEncoder(),pass=enc.beginComputePass();pass.setPipeline(pipe);pass.setBindGroup(0,group);pass.dispatchWorkgroups(Math.ceil(pos.length/64));pass.end();enc.copyBufferToBuffer(output,0,read,0,output.size);d.queue.submit([enc.finish()]);
     await read.mapAsync(GPUMapMode.READ);const result=Array.from(new Float32Array(read.getMappedRange()));read.unmap();[input,output,read].forEach(b=>b.destroy());
     const at=(h,deg)=>result.slice((heights.indexOf(h)*n+Math.round(deg*10)-lo)*4,(heights.indexOf(h)*n+Math.round(deg*10)-lo)*4+4);
     const failures=[],maxRedStep=[];
     for(const h of heights){let prior=[0,0,0,0],step=0;
       for(let i=lo;i<=hi;i++){
         const v=at(h,i/10);if(v.some(x=>!Number.isFinite(x)||x<0||x>1.00001))failures.push('Invalid '+h+'/'+i);
         if(v[0]+1e-6<v[1]||v[1]+1e-6<v[2])failures.push('Incorrect spectrum '+h+'/'+i);
         if(i>lo){for(let j=0;j<3;j++)if(v[j]+1e-4<prior[j])failures.push('Nonmonotonic '+h+'/'+i+'/'+j);step=Math.max(step,Math.abs(Math.pow(v[0],.62)-Math.pow(prior[0],.62)));}
         prior=v;
       }
       maxRedStep.push({h,step});if(h<=12000&&step>.075)failures.push('Abrupt beam '+h+'/'+step);
     }
     if(at(8000,-2)[0]<=at(1000,-2)[0]+.08)failures.push('Cloud altitude does not extend twilight');
     if(at(12000,-10)[0]!==0||at(12000,30)[0]<.8||at(8000,0)[0]<=at(8000,0)[2]*2)failures.push('Night/day/spectrum limits');
     if(failures.length)throw Error(failures.slice(0,10).join('; '));
     return {samples:pos.length,maxRedStep,examples:[-5,-2,0,5,15,30].map(e=>({e,low:at(1000,e),high:at(8000,e)}))};
   });console.log('WGSL transmission continuity',JSON.stringify(check));fs.writeFileSync(path.join(dir,variant+'-wgsl-transmission.json'),JSON.stringify(check,null,2));
 }
 for(const name of cases){
  const r=await page.evaluate(async name=>{
    const {engine:e,view}=window.__engine, b=window.__bench, pin=window.termPin, [lng,lat]=[41.86946,56.26193];
    const scenes={
      north:{center:[-42,51],distance:14000000,heading:355,pitch:0,minute:1100},
      atlantic:{center:[-42,51],distance:14000000,heading:0,pitch:0,minute:910},
      africa:{center:[22,8],distance:10500000,heading:15,pitch:5,minute:875},
      oblique:{center:[-12,31],distance:2700000,heading:39,pitch:58,minute:875},
      night:{center:[42,-23],distance:10000000,heading:0,pitch:0,minute:1080},
      moving:{center:[22,8],distance:10500000,heading:15,pitch:5,minute:875},
      day:{center:[35,30],distance:18000000,heading:0,pitch:0,minute:360},
      local:{center:[lng,lat],distance:10,heading:120,pitch:108,minute:360},
      localDusk:{center:[lng,lat],distance:10,heading:120,pitch:108,minute:875},
    };
    const scene=scenes[name],local=name.startsWith('local');if(!scene)throw Error('Unknown case '+name);
    window.termSeason.value=name==="north"?3:1;pin.minute=scene.minute; const pose={...scene};delete pose.minute;
    Object.assign(window.engineWeather.override,{snowpack:0,ice:0,snowing:false,precip:0,wind:8,cloudTime:0,thunder:0,flash:0,cloudCover:local?.52:undefined,cloudType:local?.90:undefined});
    let off;if(local)off=e.onBeforeFrame(()=>Object.assign(e.state,{eyeAnchor:true,lat,lng,h:(e.groundAt(lat,lng)??180)+2.5,distance:10,pitch:108,fovY:65,heading:120}));
    else{delete e.state.eyeAnchor;e.state.fovY=36.87;view.jumpTo(pose);}
    const initial=window.engineWeather.info();
    const metrics=await b.run(local?()=>null:name==="moving"?t=>({...pose,center:[pose.center[0]-12+24*Math.min(1,t),pose.center[1]],heading:pose.heading+22*Math.min(1,t)}):()=>pose,{warm:6000,ms:2000});
    const shot=()=>new Promise(resolve=>{const off=e.onFrame(()=>{off();resolve(e.canvas.toDataURL());});});
    const frame=await shot();let ground;
    if(!local&&['north','atlantic','africa','oblique'].includes(name)){const c=window.engineWeather.clouds,draw=c.draw;c.draw=()=>{};await new Promise(r=>setTimeout(r,150));ground=await shot();c.draw=draw;}
    const info=window.engineWeather.info();off?.();
    return {metrics,frame,ground,scene:pose,minute:scene.minute,sun:e.light(e.state).sun,Info:info,marches:info.marches-initial.marches,terrain:e.terrain.stats};
  },name);
  console.log(name,r.metrics.frames,'CPU/GPU med',r.metrics.cpu[0],r.metrics.gpu[0],'p95',r.metrics.gpu[1],'sun',r.sun);
  const fname=variant+'-'+quality+'-'+name;
  fs.writeFileSync(path.join(dir,fname+'.png'),Buffer.from(r.frame.split(',')[1],'base64'));
  if(r.ground)fs.writeFileSync(path.join(dir,fname+'-ground.png'),Buffer.from(r.ground.split(',')[1],'base64'));
  fs.writeFileSync(path.join(dir,fname+'.json'),JSON.stringify({...setup,...r,frame:undefined,ground:undefined,errors},null,2));
 }
 if(errors.length)process.exitCode=1;
 }finally{await browser.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1});
