// Fixed-input raster integration test: compare the actual shaders against the supplied reference git revision.
// node perf/bench/gfx/precip-parity.cjs <reference-sha> <output-dir>
// RAIN_BROWSER=/path/to/chrome, RAIN_SOFTWARE=1 for a separately identified software run.
const fs=require('node:fs'),path=require('node:path'),{execFileSync}=require('node:child_process'),{createServer}=require('node:http');
const {chromium}=require('playwright-core');
const [, ,ref,dir]=process.argv;if(!ref||!/^[a-f0-9]{7,40}$/.test(ref)||!dir)throw Error('Provide baseline commit and output directory');
fs.mkdirSync(dir,{recursive:true});
const shader='src/engine/scene/precip.wgsl',state='src/engine/scene/precip.ts',frame='src/engine/frame/frame.wgsl';
const read=(p,old)=>old?execFileSync('git',['show',ref+':'+p],{encoding:'utf8'}):fs.readFileSync(p,'utf8');
const specs=[true,false].map(old=>{const s=read(state,old), f=read(frame,old).replaceAll('${LOCAL_LIGHTS}','8');
 return {wgsl:read(shader,old).replace('#include "frame"',()=>f), topology:s.match(/topology: "(triangle-(?:list|strip))"/)[1],n:Number(s.match(/pass\.draw\((\d+), band.count\)/)[1])};
});
(async()=>{const server=createServer((q,r)=>r.end('<title>Precipitation shader parity</title>'));await new Promise(r=>server.listen(0,'127.0.0.1',r));let b;
try{b=await chromium.launch({...(process.env.RAIN_BROWSER?{executablePath:process.env.RAIN_BROWSER}:{channel:'chrome'}),headless:true,args:['--enable-unsafe-webgpu','--ignore-gpu-blocklist',...(process.env.RAIN_SOFTWARE?['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']:[])]});
const p=await b.newPage();await p.goto('http://127.0.0.1:'+server.address().port);
const result=await p.evaluate(async(specs)=>{
 const adapter=await navigator.gpu.requestAdapter({powerPreference:'high-performance'});if(!adapter)throw Error('No adapter');
 const info={vendor:adapter.info.vendor,arch:adapter.info.architecture,fallback:adapter.info.isFallbackAdapter}, timed=adapter.features.has('timestamp-query'), d=await adapter.requestDevice({requiredFeatures:timed?['timestamp-query']:[]});
 const errors=[];d.addEventListener('uncapturederror',e=>errors.push(e.error.message));const W=384,H=256,stride=W*4;
 const f=new Float32Array(512),pr=new Float32Array(32);
 f[0]=1.4*H/W;f[5]=1.4;f[11]=-1;f[14]=.1;f[24]=1;f[29]=1;f[34]=-1; // local right/up/forward
 const frame=d.createBuffer({size:f.byteLength,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST});
 const weather=d.createBuffer({size:128,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST});
 d.queue.writeBuffer(frame,0,f);
 const fmt='rgba8unorm';const resolved=d.createTexture({size:[W,H],format:fmt,usage:GPUTextureUsage.COPY_SRC|GPUTextureUsage.RENDER_ATTACHMENT});
 const msaa=d.createTexture({size:[W,H],format:fmt,sampleCount:4,usage:GPUTextureUsage.RENDER_ATTACHMENT});
 const depth=d.createTexture({size:[W,H],format:'depth32float',sampleCount:4,usage:GPUTextureUsage.RENDER_ATTACHMENT});
 const readback=d.createBuffer({size:stride*H,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ});
 const blend={color:{srcFactor:'one',dstFactor:'one-minus-src-alpha'},alpha:{srcFactor:'one',dstFactor:'one-minus-src-alpha'}};
 const pipes=[];
 for(const q of specs){const shader=d.createShaderModule({code:q.wgsl});const bad=(await shader.getCompilationInfo()).messages.filter(m=>m.type==='error');if(bad.length)throw Error(bad[0].message);
 const pipeline=await d.createRenderPipelineAsync({layout:'auto',vertex:{module:shader,entryPoint:'vs'},fragment:{module:shader,entryPoint:'fs',targets:[{format:fmt,blend}]},primitive:{topology:q.topology},depthStencil:{format:'depth32float',depthWriteEnabled:false,depthCompare:'greater-equal'},multisample:{count:4}});
 pipes.push({pipeline,n:q.n,bind:[frame,weather].map((buffer,i)=>d.createBindGroup({layout:pipeline.getBindGroupLayout(i),entries:[{binding:0,resource:{buffer}}]}))});}
 async function draw(x,instances){const e=d.createCommandEncoder(),pass=e.beginRenderPass({colorAttachments:[{view:msaa.createView(),resolveTarget:resolved.createView(),loadOp:'clear',clearValue:[0,0,0,0],storeOp:'discard'}],depthStencilAttachment:{view:depth.createView(),depthLoadOp:'clear',depthClearValue:0,depthStoreOp:'discard'}});
 pass.setPipeline(x.pipeline);x.bind.forEach((v,i)=>pass.setBindGroup(i,v));pass.draw(x.n,instances);pass.end();e.copyTextureToBuffer({texture:resolved},{buffer:readback,bytesPerRow:stride},[W,H]);d.queue.submit([e.finish()]);await readback.mapAsync(GPUMapMode.READ);const a=new Uint8Array(readback.getMappedRange()).slice();readback.unmap();return a;}
 const rows=[];
 for(const [i,mode] of ['rain','snow','dust','hail'].entries())for(const k of [0,1,2]){const n=[12000,6000,2400,6000][i],s=[38,156,560][k];
 pr.set([1,0,0,0, 0,0,-1,0, 0,1,0,0, s,7.23+k,i,.8, .53,-.19,.004,-.003, .82,.91,1,1, .95*k,.28*k,.08*k,k, 1,0,0,0]);d.queue.writeBuffer(weather,0,pr);
 const a=await draw(pipes[0],n),b=await draw(pipes[1],n);let different=0,large=0,maxDelta=0,nonzero=0;
 for(let j=0;j<a.length;j+=4){if(a[j+3])nonzero++;const delta=Math.max(...[0,1,2,3].map(ch=>Math.abs(a[j+ch]-b[j+ch])));if(delta){different++;if(delta>1)large++;maxDelta=Math.max(maxDelta,delta);}}
 rows.push({mode,span:s,particles:n,nonzero,different,overOneLSB:large,maxDelta});}
 let timings=null;
 if(timed){
  // Per-pass GPU timestamps only (not the whole game), fixed strong-rain field and four MSAA samples.
  const qs=d.createQuerySet({type:'timestamp',count:2}),qb=d.createBuffer({size:16,usage:GPUBufferUsage.QUERY_RESOLVE|GPUBufferUsage.COPY_SRC}),rb=d.createBuffer({size:16,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ});
  const runs=[[],[]];pr[12]=156;pr[14]=0;pr[27]=1;pr[15]=0.8;
  for(let i=0;i<72;i++){
   pr[13]=7+i*.016;pr[24]=(i*.011)%1;pr[25]=.31;pr[26]=.14;d.queue.writeBuffer(weather,0,pr);
   for(const k of (i%2?[1,0]:[0,1])){const x=pipes[k],e=d.createCommandEncoder(),pass=e.beginRenderPass({colorAttachments:[{view:msaa.createView(),resolveTarget:resolved.createView(),loadOp:'clear',clearValue:[0,0,0,0],storeOp:'discard'}],depthStencilAttachment:{view:depth.createView(),depthLoadOp:'clear',depthClearValue:0,depthStoreOp:'discard'},timestampWrites:{querySet:qs,beginningOfPassWriteIndex:0,endOfPassWriteIndex:1}});
    pass.setPipeline(x.pipeline);x.bind.forEach((v,i)=>pass.setBindGroup(i,v));pass.draw(x.n,12000);pass.end();e.resolveQuerySet(qs,0,2,qb,0);e.copyBufferToBuffer(qb,0,rb,0,16);d.queue.submit([e.finish()]);await rb.mapAsync(GPUMapMode.READ);const a=new BigUint64Array(rb.getMappedRange()),ms=Number(a[1]-a[0])/1e6;rb.unmap();if(i>=8)runs[k].push(ms);}
  }
  const stat=a=>{const s=[...a].sort((a,b)=>a-b);return [.5,.95,.99].map(q=>s[Math.ceil(q*s.length)-1]);};timings={scene:'isolated 12000-drop pass; 384x256, MSAA4',unit:'ms',sampling:'alternating AB/BA; 8 warmups then 64 paired poses',p50p95p99:runs.map(stat),raw:runs};
 }
 d.destroy();return {info,rows,timings,errors};
},specs);
console.log(JSON.stringify(result));fs.writeFileSync(path.join(dir,'precip-parity.json'),JSON.stringify(result,null,2));
if(result.errors.length||result.rows.some(r=>r.nonzero<100||r.overOneLSB))throw Error('Unexpected image drift or empty draw');
}finally{if(b)await b.close();server.close();}})().catch(e=>{console.error(e);process.exitCode=1;});
