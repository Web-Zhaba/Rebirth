// Local A/B: same scene, location, fixed clock and sun on each revision. Run with
// NODE_PATH=<path to playwright-core's parent> node perf/bench/gfx/clouds.cjs <dir> <port> <before|after>.
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright-core");
const [, , dir, port = "5192", variant = "after"] = process.argv;
async function run() {
  fs.mkdirSync(dir, { recursive: true });
  const browser = await chromium.launch({ channel: process.env.CLOUD_BROWSER || "msedge", headless: true,
    args: ["--enable-unsafe-webgpu", "--enable-gpu", "--ignore-gpu-blocklist", "--disable-gpu-vsync", "--disable-frame-rate-limit"] });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors = [];
    page.on("pageerror", e => { errors.push(e.message); console.error(e.message); });
    page.on("console", m => { if (/WGSL.*error|validation error|invalid shader|pipeline.*invalid/i.test(m.text())) { errors.push(m.text()); console.warn(m.text().slice(0, 1000)); } });
    await page.goto("http://127.0.0.1:" + port + "/");
    await page.waitForFunction(() => window.__engine && window.simClient?.loaded.value, { timeout: 60000 });
    const site = [41.86946, 56.26193];
    await page.evaluate(([lng, lat]) => { window.simClient.setSpeed(0); window.simClient.found({name:"Clouds",lng,lat,foundedAt:1765000000000},100); },site);
    await page.waitForFunction(() => window.simClient.state.value && window.engineWeather);
    await page.evaluate(() => { window.cloudBenchLight = window.__engine.engine.light; });
    await page.addScriptTag({path:".claude/bench.js"});
    await page.evaluate(async () => { (await import("/src/map/seasonPreview.ts")).seasonPreview.value = 1; });
    const adapter = await page.evaluate(() => {
      const sc = window.simClient, s = sc.state.value;
      window.cloudBenchWeather = {...s.weather,now:{...s.weather.now,cloud:0.52,precip:0,snow:false,wind:8},snowpack:0,ice:0};
      window.__engine.engine.light = window.cloudBenchLight;
      const pin = {gameMinutes:360,weather:window.cloudBenchWeather};
      window.cloudBenchPin = pin;
      window.__engine.engine.onBeforeFrame(() => {
        const cur=sc.state.value;
        if(cur.gameMinutes!==pin.gameMinutes || cur.weather!==pin.weather)
          sc.state.value={...cur,gameMinutes:pin.gameMinutes,realTime:Date.now(),weather:pin.weather};
        sc.gameClock.value=pin.gameMinutes;
      });
      const a = window.__engine.engine.device.adapterInfo;
      return [a.vendor,a.architecture,a.description,a.isFallbackAdapter];
    });
    console.log("Adapter", adapter);
    await page.waitForFunction(() => window.engineWeather.info().slots[0].loaded, null, {timeout: 60000});
    const scenes = process.env.CLOUD_SCENES?.split(",") ?? (variant === "before" ? ["natural","ground","globe"] : ["natural","ground","cumulus","cumulus-motion","ground-cumulus","ground-motion","stratus","cirrus","storm","sunset","night","globe"]);
    for (const scene of scenes) {
      const r = await page.evaluate(async (scene) => {
        const {engine,view} = window.__engine;
        const b = window.__bench;
        const [lng,lat] = [41.86946,56.26193];
        const high = scene.startsWith("ground"), globe = scene === "globe";
        const pose = {center:[lng,lat],distance:globe?4500000:high?6000:160,heading:120,pitch:globe?0:high?40:76};
        const fp = !high && !globe;
        const dayLight = b.dayLight ??= engine.light;
        engine.light = dayLight;
        const cover = {cumulus:0.52,"cumulus-motion":0.52,"ground-cumulus":0.52,"ground-motion":0.52,stratus:0.73,cirrus:0.25,storm:0.95,sunset:0.52,night:0.52}[scene];
        const typ = scene==="stratus"?0.1:0.9;
        Object.assign(window.engineWeather.override,{snowpack:0,ice:0,snowing:false,precip:scene==="storm"?2:0,wind:8,cloudCover:cover,cloudType:cover===undefined?undefined:typ,cloudTime:scene.endsWith("-motion")?120:0,thunder:scene==="storm"?1:0,flash:0});
        window.cloudBenchPin.gameMinutes = scene==="sunset"?875:scene==="night"?1080:360;
        // The player-eye camera is the same state used by firstPerson.ts.
        const offPose = engine.onBeforeFrame(()=> {
          if (fp) Object.assign(engine.state,{eyeAnchor:true,lat,lng,h:(engine.groundAt(lat,lng)??180)+2.5,distance:10,pitch:108,fovY:65,heading:scene==="sunset" ? 307 : 120});
          else { delete engine.state.eyeAnchor; engine.state.fovY=36.87; view.jumpTo(pose); }
        });
        const metrics=await b.run(()=>null,{warm:scene==="natural"||scene==="sunset"?7000:2000,ms:1800});
        offPose();
        const image=await new Promise(resolve=>{const off=engine.onFrame(()=>{off();resolve(engine.canvas.toDataURL());});});
        return {metrics,image,pose:view.camera(),stats:engine.terrain.stats};
      },scene);
      console.log(scene,r.metrics.frames,"frames; CPU/GPU median",r.metrics.cpu[0],r.metrics.gpu[0]);
      fs.writeFileSync(path.join(dir,variant+"-"+scene+".png"),Buffer.from(r.image.split(",")[1],"base64"));
      fs.writeFileSync(path.join(dir,variant+"-"+scene+".json"),JSON.stringify({adapter,errors,...r,image:undefined},null,2));
    }
    if(errors.length) process.exitCode=1;
  } finally { await browser.close(); }
}
run().catch(e=>{console.error(e);process.exitCode=1;});
