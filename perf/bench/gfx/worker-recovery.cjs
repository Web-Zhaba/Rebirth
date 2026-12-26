// Real worker smoke, without WebGPU or external map network. Uses the production
// DEM and cloud clients and actual Vite module workers; first generations faulted.
// RAIN_BROWSER=/path/to/chrome node perf/bench/gfx/worker-recovery.cjs
const { chromium } = require("playwright-core");
const assert = require("node:assert/strict");
(async()=>{
  const {createServer}=await import("vite");
  const server=await createServer({server:{port:0,host:"127.0.0.1"},logLevel:"warn"});
  await server.listen();
  let browser;
  try {
    browser=await chromium.launch(process.env.RAIN_BROWSER?{executablePath:process.env.RAIN_BROWSER}:{channel:"chrome"});
    const context=await browser.newContext();
    const page=await context.newPage();
    const origin="http://127.0.0.1:"+server.httpServer.address().port;
    await context.route(origin+"/worker-qa",r=>r.fulfill({contentType:"text/html",body:"<title>Worker QA</title>"}));
    await page.goto(origin+"/worker-qa");
    const png=await page.evaluate(()=>{
      const c=document.createElement("canvas");c.width=c.height=256;
      const ctx=c.getContext("2d");ctx.fillStyle="rgb(128,100,0)";ctx.fillRect(0,0,256,256);return c.toDataURL().split(",")[1];
    });
    let requests=0;
    await context.route("https://s3.amazonaws.com/elevation-tiles-prod/terrarium/**",r=>{
      requests++;
      return r.fulfill({contentType:"image/png",headers:{"access-control-allow-origin":"*"},body:Buffer.from(png,"base64")});
    });
    const data=await page.evaluate(async()=>{
      const real=window.Worker, generations={dem:0,cloud:0};
      class FailingFirstGeneration extends real {
        constructor(url,opts) {
          super(url,opts);
          const kind=String(url).includes("demWorker")?"dem":String(url).includes("cloudWorker")?"cloud":null;
          if(kind && ++generations[kind]===1){
            this.terminate();
            queueMicrotask(()=>this.dispatchEvent(new ErrorEvent("error",{message:"QA injected module failure"})));
          }
        }
      }
      window.Worker=FailingFirstGeneration;
      const {demStream}=await import("/src/engine/stream/demStream.ts");
      const {tileKey}=await import("/src/engine/geo/mercator.ts");
      const {requestCube, requestNoise, dispose}=await import("/src/map/clouds/cloudData.ts");
      const s=demStream(), keys=Array.from({length:8},(_,i)=>tileKey(4,i,0));
      let pages=[],fault;
      const step=online=>{
        s.beginFrame(online);
        keys.forEach((key,priority)=>{if(!pages.some(p=>p.key===key))s.want(key,priority);});
        s.pump();pages.push(...s.take(8));
      };
      step(true); await new Promise(r=>setTimeout(r,25)); fault=s.running;
      step(false); await new Promise(r=>setTimeout(r,100));
      const cloudFault=await Promise.allSettled([requestCube(0,1,0,16),requestNoise()]);
      const promise=Promise.all([requestCube(0,1,0,16),requestNoise()]);
      const start=performance.now();
      while(pages.length<8&&performance.now()-start<20_000){step(true);await new Promise(r=>setTimeout(r,17));}
      const [cube,noise]=await promise;
      const result={fault,generations,pages:pages.map(({key,min,max})=>({key,min,max})),cloudFault:cloudFault.map(x=>x.status),faces:cube.faces.length,noise:[noise.base.byteLength,noise.detail.byteLength]};
      s.dispose();dispose();window.Worker=real;
      return result;
    });
    assert.equal(data.fault,0);
    assert.deepEqual(data.generations,{dem:2,cloud:2});
    assert.equal(data.pages.length,8);
    assert(data.pages.every(p=>p.min===100&&p.max===100));
    assert.deepEqual(data.cloudFault,["rejected","rejected"]);
    assert.equal(data.faces,6);assert(data.noise.every(x=>x>0));
    console.log(JSON.stringify({...data,requests}));
  } finally { await browser?.close(); await server.close(); }
})().catch(e=>{console.error(e);process.exitCode=1;});
