// Dev WebGPU integration: real HeightPages texture sampling and ShadowMap/FrameUniforms
// bind groups through an offscreen render target (no swapchain or network tiles required).
// node perf/bench/gfx/height-shadow.cjs <output.json>
// RAIN_BROWSER=/path/to/chrome, RAIN_SOFTWARE=1 to test on a software adapter.
const {chromium}=require('playwright-core');
const fs=require('node:fs');
(async()=>{
 const {createServer}=await import('vite');
 const server=await createServer({server:{port:0,host:'127.0.0.1'},logLevel:'warn'});
 await server.listen();
 let b;
 try{
  b=await chromium.launch({...(process.env.RAIN_BROWSER?{executablePath:process.env.RAIN_BROWSER}:{channel:'chrome'}),headless:true,
    args:['--enable-unsafe-webgpu','--ignore-gpu-blocklist',...(process.env.RAIN_SOFTWARE?['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']:[])]});
  const p=await b.newPage();
  const url='http://127.0.0.1:'+server.httpServer.address().port;
  await p.route(url+'/height-shadow-qa',r=>r.fulfill({contentType:'text/html',body:'<!doctype html><title>Height and shadow QA</title>'}));
  await p.goto(url+'/height-shadow-qa');
  const result=await p.evaluate(async()=>{
    const [ {HeightPages,DEM_MAX_ZOOM:z},{tileKey,tileToLngLat},{PAGE_SIZE:P,BLOCKS},
      {ShadowMap},{FrameUniforms},{createShader},{buildView,defaultCamera} ]=await Promise.all([
      import('/src/engine/terrain/heightPages.ts'),import('/src/engine/geo/mercator.ts'),
      import('/src/engine/bake/terrarium.ts'),import('/src/engine/shadow/shadowMap.ts'),import('/src/engine/frame/frameUniforms.ts'),
      import('/src/engine/gpu/wgsl.ts'),import('/src/engine/camera/camera.ts')]);
    const a=await navigator.gpu.requestAdapter();if(!a)throw Error('No WebGPU adapter');
    const d=await a.requestDevice(),errors=[];
    d.addEventListener('uncapturederror',e=>errors.push(e.error.message));d.pushErrorScope('validation');
    const pages=new HeightPages(d,80),dem=(x,y,h)=>({key:tileKey(z,x,y),heights:new Float32Array(P*P).fill(h),blocks:new Float32Array(BLOCKS*BLOCKS*2).fill(h),min:h,max:h});
    for(let i=0;i<64;i++){const p=dem(i,333,0);pages.hold(p.key);pages.upload([p]);}
    pages.upload([dem(150,100,100),dem(151,100,0)]);
    const tile=pages.best(z,151,100),{lat,lng}=tileToLngLat(z,151,100,0,.5);
    // At the stitch, exactly half of each neighbour's source pixel is used. Sample the resident real GPU texture.
    const read=d.createBuffer({size:256,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ});
    const result=d.createBuffer({size:4,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC});
    const module=d.createShaderModule({code:
      '@group(0) @binding(0) var h:texture_2d_array<f32>; @group(0) @binding(1) var<storage,read_write> v:array<f32>; @compute @workgroup_size(1) fn cs(){ let a=textureLoad(h,vec2i(0,128),'+tile.layer+',0).r; let b=textureLoad(h,vec2i(1,128),'+tile.layer+',0).r; v[0]=(a+b)*0.5; }'});
    const computeLayout=d.createBindGroupLayout({entries:[{binding:0,visibility:GPUShaderStage.COMPUTE,texture:{sampleType:'unfilterable-float',viewDimension:'2d-array'}},{binding:1,visibility:GPUShaderStage.COMPUTE,buffer:{type:'storage'}}]});
    const cp=d.createComputePipeline({layout:d.createPipelineLayout({bindGroupLayouts:[computeLayout]}),compute:{module,entryPoint:'cs'}});
    const cg=d.createBindGroup({layout:cp.getBindGroupLayout(0),entries:[
      {binding:0,resource:pages.texture.createView({dimension:'2d-array'})},{binding:1,resource:{buffer:result}}]});
    let e=d.createCommandEncoder(),c=e.beginComputePass();c.setPipeline(cp);c.setBindGroup(0,cg);c.dispatchWorkgroups(1);c.end();
    e.copyBufferToBuffer(result,0,read,0,4);d.queue.submit([e.finish()]);await read.mapAsync(GPUMapMode.READ);const height={cpu:pages.heightAt(lat,lng),gpu:new Float32Array(read.getMappedRange())[0],cold:!tile.cpu};read.unmap();
    if(height.cpu!==50||height.gpu!==50||!height.cold)throw Error('Height parity: '+JSON.stringify(height));

    const sh=new ShadowMap(d), uniforms=new FrameUniforms(d,sh);
    const camera=buildView({...defaultCamera(),lat:0,lng:0,distance:15,pitch:80},1920,1080,()=>0),sun=[1,0,0];
    const wgsl=createShader(d,'height shadow QA',
      '#include "shadow"\n@vertex fn vs(@builtin(vertex_index) i:u32)->@builtin(position) vec4f {let p=array(vec2f(-1,-1),vec2f(3,-1),vec2f(-1,3)); return vec4f(p[i],0.5,1.0);}\n@fragment fn fs()->@location(0) vec4f {let k=sunShadow(vec3f(0,0,0),vec3f(1,0,0)); return vec4f(vec3f(k),1.0); }');
    const pipeline=d.createRenderPipeline({layout:d.createPipelineLayout({bindGroupLayouts:[uniforms.layout]}),vertex:{module:wgsl,entryPoint:'vs'},fragment:{module:wgsl,entryPoint:'fs',targets:[{format:'rgba8unorm'}]}});
    const target=d.createTexture({size:[1,1,1],format:'rgba8unorm',usage:GPUTextureUsage.COPY_SRC|GPUTextureUsage.RENDER_ATTACHMENT});
    const steps=[];let previous=null;
    for(const quality of ['off','high','high','low','off','off','high']){
      sh.quality=quality;sh.fit(camera,sun);const due=sh.update(camera,sun,[0]);
      uniforms.write(camera,{sun,sunIntensity:2,exaggeration:1,lodTint:false,time:0,highlight:null,nightLift:1,meadowWind:0},due);
      const group=uniforms.bindGroup,rebuilt=group!==previous;previous=group;
      e=d.createCommandEncoder();
      for(const i of due){const pass=sh.beginPass(e,i);pass.setBindGroup(0,uniforms.castBindGroup(i));pass.end();}
      const pass=e.beginRenderPass({colorAttachments:[{view:target.createView(),clearValue:[0,0,0,0],loadOp:'clear',storeOp:'store'}]});
      pass.setPipeline(pipeline);pass.setBindGroup(0,group);pass.draw(3);pass.end();e.copyTextureToBuffer({texture:target},{buffer:read,bytesPerRow:256},[1,1]);
      d.queue.submit([e.finish()]);await read.mapAsync(GPUMapMode.READ);const pixel=[...new Uint8Array(read.getMappedRange(),0,4)];read.unmap();
      steps.push({quality,atlas:sh.size,due,generation:sh.generation,rebuilt,pixel,dummy:sh.view===sh.dummyView});
    }
    const error=await d.popErrorScope();if(error)throw Error(error.message);if(errors.length)throw Error(errors.join('\n'));
    const expected=[[1,0,true],[2048,4,true],[2048,0,false],[1024,3,true],[1,0,true],[1,0,false],[2048,4,true]];
    if(steps.some((r,i)=>r.atlas!==expected[i][0]||r.due.length!==expected[i][1]||r.rebuilt!==expected[i][2]||r.pixel.some(c=>c!==255)||r.dummy!==(r.quality==='off')))throw Error('Unexpected shadow lifecycle: '+JSON.stringify(steps));
    return {adapter:{vendor:a.info.vendor,architecture:a.info.architecture,fallback:a.info.isFallbackAdapter},height,steps,errors};
  });
  fs.writeFileSync(process.argv[2]||'/tmp/height-shadow.json',JSON.stringify(result,null,2));
  console.log(JSON.stringify(result));
 }finally{if(b)await b.close();await server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
