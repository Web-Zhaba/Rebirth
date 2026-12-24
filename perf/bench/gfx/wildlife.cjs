// NODE_PATH must include playwright-core. Run against Vite dev with desktop Chrome.
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright-core");
const [, , dir, port = "5194"] = process.argv;
async function run() {
  fs.mkdirSync(dir,{recursive:true});
  const browser = await chromium.launch({channel:"chrome",headless:true,
    args:["--enable-unsafe-webgpu","--enable-gpu","--ignore-gpu-blocklist"]});
  try {
    const page = await browser.newPage({viewport:{width:960,height:620}});
    page.on("pageerror",e=>console.error(e.message));
    await page.goto("http://127.0.0.1:"+port+"/");
    await page.waitForFunction(()=>window.__engine && window.simClient?.loaded.value);
    const [lng,lat] = [41.86946,56.26193];
    await page.evaluate(([lng,lat])=>{
      window.simClient.setSpeed(0);
      window.simClient.found({name:"Wildlife",lat,lng,foundedAt:1765000000000},100);
    },[lng,lat]);
    await page.waitForFunction(()=>window.wildlifeGallery && window.simClient.state.value);
    await page.addScriptTag({path:".claude/bench.js"});
    const species = await page.evaluate(async ()=>
      Object.entries((await import("/src/world/wildlifeCatalog.ts")).ANIMALS).map(([id,a])=>[id,a.name[0],a.hostile,a.behavior[0],a.kg]));
    fs.writeFileSync(path.join(dir,"species.json"),JSON.stringify(species));
    await page.evaluate(async ([lng,lat])=>{
      (await import("/src/map/seasonPreview.ts")).seasonPreview.value=1;
      const { engine, view } = window.__engine;
      window.__bench.pin();
      engine.overlay.setData("city",{type:"FeatureCollection",features:[]});
      engine.onBeforeFrame(()=>view.jumpTo({ center:[lng,lat],distance:window.wildlifeDistance ?? 7.5,heading:151,pitch:65 }));
      Object.assign(window.engineWeather?.override ?? {},{snowing:false,snowpack:0,precip:0,dust:0,fog:0});
    },[lng,lat]);
    await page.waitForTimeout(6000);
    if (process.env.WILDLIFE_AB) {
      const results = await page.evaluate(async kinds => {
        const {engine} = window.__engine;
        const pack = kinds.map(([kind], id) => ({id,kind,x:id%4*2-3,y:Math.floor(id/4)*2-3,heading:.3,state:"idle"}));
        window.wildlifeDistance = 36;
        window.wildlifeGallery([]);
        const results = [];
        for (const animals of [false,true,false,true]) {
          let timer;
          if (animals) {
            let frame = 0;
            timer = setInterval(() => {
              frame++;
              window.wildlifeGallery(pack.map(a=>({...a,heading:a.heading+Math.sin(frame*.2)*.4})));
            },100);
          } else window.wildlifeGallery([]);
          results.push({ animals, ...await window.__bench.run(() => null,{warm:1400,ms:2600}) });
          clearInterval(timer);
        }
        return {adapter:engine.device.adapterInfo.description,results};
      },species);
      console.log(JSON.stringify(results));
      return;
    }
    for(const [kind] of species){
      const uri=await page.evaluate(async kind=>{
        window.wildlifeDistance = ({ hare: 5.2, arcticFox: 5.2, deer: 7.7, moose: 10, reindeer: 8.5, crocodile: 8.6, fox: 6, jaguar: 7.2, snowLeopard: 7.5 })[kind] ?? 7;
        window.wildlifeGallery([{id:1,kind,x:.2,y:-.88,heading:.20,state:"idle"}]);
        await new Promise(r=>setTimeout(r,450));
        const e=window.__engine.engine;
        return new Promise(r=>{const off=e.onFrame(()=>{off();r(e.canvas.toDataURL());});});
      },kind);
      fs.writeFileSync(path.join(dir,kind+".png"),Buffer.from(uri.split(",")[1],"base64"));
    }
  } finally {await browser.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
