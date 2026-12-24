// A/B orbital-visual test. Run both branches sequentially from the repository root:
// NODE_PATH=<playwright-core parent> node perf/bench/gfx/orbital-clouds.cjs <dir> <port> <before|after>
// Optional CLOUD_SCENES=disc,continent,oblique,storm,terminator,night,orbit,local;
// CLOUD_QUALITY=low|medium|high, CLOUD_BROWSER=msedge. No persistent user saves.
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright-core");
const [, , dir, port="5194", variant="after"] = process.argv;
const quality = process.env.CLOUD_QUALITY || "medium";
const scenes = process.env.CLOUD_SCENES?.split(",") || ["disc","continent","oblique","storm","terminator","night","orbit","local"];
async function run() {
  fs.mkdirSync(dir,{recursive:true});
  const browser=await chromium.launch({channel:process.env.CLOUD_BROWSER||"msedge",headless:true,
    args:["--enable-unsafe-webgpu","--enable-gpu","--ignore-gpu-blocklist","--disable-gpu-vsync","--disable-frame-rate-limit"]});
  try {
    const page=await browser.newPage({viewport:{width:1440,height:900}});
    const errors=[];
    page.on("pageerror",e=>{errors.push(e.message);console.error(e.message)});
    page.on("console",m=>{if(/WGSL.*error|validation error|invalid shader|pipeline.*invalid/i.test(m.text())) {errors.push(m.text()); console.warn(m.text().slice(0,1000));}});
    await page.goto("http://127.0.0.1:"+port+"/");
    await page.waitForFunction(()=>window.__engine&&window.simClient?.loaded.value,null,{timeout:60000});
    await page.evaluate(()=>{window.simClient.setSpeed(0);window.simClient.found({name:"Orbit",lat:56.26193,lng:41.86946,foundedAt:1765000000000},100);});
    await page.waitForFunction(()=>window.simClient.state.value&&window.engineWeather);
    await page.evaluate(()=>{window.orbitLight=window.__engine.engine.light});
    await page.addScriptTag({path:".claude/bench.js"});
    const setup=await page.evaluate(async (quality)=>{
      const {seasonPreview}=await import("/src/map/seasonPreview.ts");
      const {setCloudQuality}=await import("/src/map/clouds/settings.ts");
      const {cloudField}=await import("/src/sim/weather.ts");
      setCloudQuality(quality);seasonPreview.value=1;
      const sc=window.simClient,s=sc.state.value,site=s.weather.site;
      const w={...s.weather,now:{...s.weather.now,cloud:.52,precip:0,snow:false,wind:8},snowpack:0,ice:0};
      const pin={minute:360,weather:w};window.orbitPin=pin;
      const engine=window.__engine.engine;engine.light=window.orbitLight;
      engine.onBeforeFrame(()=>{const cur=sc.state.value;if(cur.gameMinutes!==pin.minute||cur.weather!==pin.weather)
        sc.state.value={...cur,gameMinutes:pin.minute,weather:pin.weather,realTime:Date.now()};
        sc.gameClock.value=pin.minute;
      });
      // Find a genuine strong forecast cell in the sunlit tropics rather than
      // applying one global synthetic storm. Deterministic site/season/clock.
      let storm={lng:65,lat:-12,score:-1};
      for(let lat=-25;lat<=25;lat+=4)
        for(let lng=-25;lng<=110;lng+=4) {
          const c=cloudField(lng,lat,360+8*1440,site.seed,site.phase);
          const score=c.precip+0.12*c.cloud;
          if(score>storm.score)storm={lng,lat,score,cloud:c.cloud,precip:c.precip};
        }
      window.orbitStorm=storm;
      const a=engine.device.adapterInfo;
      return { adapter:[a.vendor,a.architecture,a.description,a.isFallbackAdapter],storm,quality };
    },quality);
    console.log("Setup",JSON.stringify(setup));
    await page.waitForFunction(()=>window.engineWeather.info().slots[0].loaded,null,{timeout:60000});
    for(const scene of scenes){
      const res=await page.evaluate(async(scene)=>{
        const {engine,view}=window.__engine;
        const b=window.__bench, [lng,lat]=[41.86946,56.26193];
        const pin=window.orbitPin, storm=window.orbitStorm;
        const scenes={
          disc:{center:[35,30],distance:18000000,heading:0,pitch:0},
          continent:{center:[lng,lat],distance:4500000,heading:120,pitch:0},
          oblique:{center:[lng,lat],distance:3800000,heading:155,pitch:58},
          storm:{center:[storm.lng,storm.lat],distance:3100000,heading:90,pitch:28},
          terminator:{center:[lng,lat],distance:10500000,heading:305,pitch:22},
          night:{center:[lng,lat],distance:8300000,heading:15,pitch:5},
          orbit:{center:[10,30],distance:14500000,heading:0,pitch:10},
          local:{center:[lng,lat],distance:10,heading:120,pitch:108},
        };
        const pose=scenes[scene];if(!pose)throw Error("Unknown scene "+scene);
        pin.minute=scene==="night"?1080:scene==="terminator"?875:360;
        Object.assign(window.engineWeather.override,{snowpack:0,ice:0,snowing:false,precip:0,wind:8,cloudTime:0,thunder:0,flash:0,
          cloudCover:scene==="local"?.52:undefined, cloudType:scene==="local"?.90:undefined});
        const poseAt=t=>scene==="orbit"?{...pose,center:[10+55*Math.max(0,Math.min(1,t)),30],heading:30*Math.max(0,Math.min(1,t))}:pose;
        let off;
        if(scene==="local"){
          off=engine.onBeforeFrame(()=>Object.assign(engine.state,{eyeAnchor:true,lat,lng,h:(engine.groundAt(lat,lng)??180)+2.5,distance:10,pitch:108,fovY:65,heading:120}));
        }else {delete engine.state.eyeAnchor;engine.state.fovY=36.87;}
        const initial=window.engineWeather.info();
        const metrics=await b.run(scene==="local"?()=>null:poseAt,{warm:scene==="disc"||scene==="terminator"||scene==="night"?6500:2500,ms:scene==="orbit"?3500:2100});
        off?.();
        const frame=await new Promise(resolve=>{const off=engine.onFrame(()=>{off();resolve(engine.canvas.toDataURL())})});
        const info=window.engineWeather.info();
        return {metrics,frame,scene,pose:view.camera(),marches:info.marches-initial.marches,info,terrain:engine.terrain.stats};
      },scene);
      console.log(scene,res.metrics.frames,"CPU/GPU median",res.metrics.cpu[0],res.metrics.gpu[0],"GPU p95",res.metrics.gpu[1],"marches",res.marches,"budget",res.info.orbitalBudget);
      const fname=variant+"-"+quality+"-"+scene;
      fs.writeFileSync(path.join(dir,fname+".png"),Buffer.from(res.frame.split(",")[1],"base64"));
      fs.writeFileSync(path.join(dir,fname+".json"),JSON.stringify({...setup,...res,frame:undefined,errors},null,2));
    }
    // Optional real game frames for a silent short orbit (not a generated image).
    if(process.env.CLOUD_MOVIE==="1"){
      const frames=await page.evaluate(async ()=>{
        const {engine,view}=window.__engine;
        const pin=window.orbitPin;pin.minute=360;delete engine.state.eyeAnchor;engine.state.fovY=36.87;
        Object.assign(window.engineWeather.override,{cloudCover:undefined,cloudType:undefined});
        const result=[];
        for(let i=0;i<24;i++){
          view.jumpTo({center:[15+i*2.7,30],distance:14500000-i*140000,heading:i*0.9,pitch:8+i*0.8});
          await new Promise(r=>setTimeout(r,140));
          result.push(await new Promise(resolve=>{const off=engine.onFrame(()=>{off();resolve(engine.canvas.toDataURL("image/jpeg",.91));})}));
        }
        return result;
      });
      const movie=path.join(dir,variant+"-"+quality+"-orbit-frames");fs.mkdirSync(movie,{recursive:true});
      frames.forEach((f,i)=>fs.writeFileSync(path.join(movie,String(i).padStart(3,"0")+".jpg"),Buffer.from(f.split(",")[1],"base64")));
    }
    if(errors.length)process.exitCode=1;
  }finally{await browser.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1});
