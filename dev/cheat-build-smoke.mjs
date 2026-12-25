// Isolated browser profile, V5 save fixture, release game entry point, real worker and IndexedDB.
import assert from "node:assert/strict";
import {mkdir,writeFile,realpath,readdir} from "node:fs/promises";
import {resolve,join} from "node:path";
import {createRequire} from "node:module";
import {createServer} from "vite";
const req=createRequire(import.meta.url),{chromium}=req(process.env.PLAYWRIGHT_MODULE||"playwright-core");
const root=resolve(process.env.GAME_ROOT||"."),out=resolve(process.env.EVIDENCE_DIR||"perf/bench/ui/out/cheat-build");
const before=process.argv.includes("--baseline"),which=before?"before":"after";
await mkdir(out,{recursive:true});
const server=await createServer({root,cacheDir:join(out,"cache-"+which),logLevel:"error",server:{host:"127.0.0.1",port:5635,strictPort:true,hmr:false,watch:null,fs:{allow:[root,await realpath(join(root,"node_modules"))]}}});
let browser;
try{
 await server.listen();
 browser=await chromium.launch({...(process.env.EDGE_PATH?{executablePath:process.env.EDGE_PATH}:{channel:"msedge"}),headless:true,args:["--enable-gpu","--enable-unsafe-webgpu","--ignore-gpu-blocklist","--mute-audio"]});
 const page=await browser.newPage({viewport:{width:1440,height:940},locale:"ru-RU",reducedMotion:"reduce"}),errors=[];
 page.on("pageerror",e=>{errors.push(e.message);console.log("browser:",e.message)});
 const url="http://127.0.0.1:5635/";
 await page.goto(url);await page.waitForFunction(()=>window.simClient?.loaded.value&&window.__engine,null,{timeout:85000});
 const seed=async paid=>page.evaluate(async paid=>{
  const [{createResourceGame,packResourceGame},{idbStorageV5},{CANON_VERSION}]=await Promise.all([import("/src/sim/resourceRuntime.ts"),import("/src/sim/idbStorage.ts"),import("/src/sim/worldTypes.ts")]);
  const lngLat=[6.7,51.15],r=createResourceGame({canonVersion:CANON_VERSION,factionId:"faction.masonry",name:"Тест строительства",lngLat,clientNonce:"qa.build"},Date.now(),{lngLat,dry:true,buildable:true});
  if(!r.ok)throw Error(r.reason);
  const x=r.runtime;x.home.gameMinutes=180;x.player.gameMinutes=180;
  if(!paid)for(const id of Object.keys(x.player.ledger.owners))x.player.ledger.owners[id]=x.player.ledger.owners[id].filter(b=>!["raw.logs","raw.stone","mat.planks"].includes(b.itemId));
  for(let i=-22;i<=22;i++)for(let j=-18;j<=18;j++)x.home.zones.terrain[i+":"+j]={land:"meadow",slope:1};
  await idbStorageV5().put(packResourceGame(x));
 },paid);
 await seed(false);
 if(process.argv.includes("--production")){
  // Use the built worker, not a dev module with a mocked DEV flag.
  const worker=(await readdir(join(root,"dist/assets"))).find(p=>/^worker-.*\.js$/.test(p));
  assert.ok(worker,"Run npm run build first");
  const prod=page; // navigating away releases the development worker and its IndexedDB lock
  await prod.route("**/qa-production",r=>r.fulfill({contentType:"text/html",body:"<!doctype html><title>QA</title>"}));
  await prod.goto(url+"qa-production");
  const replies=await prod.evaluate(async file=>{
   const w=new Worker("/dist/assets/"+file,{type:"module",name:"ru"}),ask=(m,match)=>new Promise((res,rej)=>{
    const stop=setTimeout(()=>rej(Error("No worker response to "+m.t)),15000);
    const cb=e=>{if(match(e.data)){w.removeEventListener("message",cb);clearTimeout(stop);res(e.data)}};w.addEventListener("message",cb);w.postMessage(m)});
   try{
    const loaded=await ask({t:"load",legacy:null,now:Date.now()},m=>m.t==="loaded"||m.t==="loadFailed");if(!loaded.save)throw Error(JSON.stringify(loaded));
    const replies=[];
    for(const [id,cmd] of [{type:"admin",op:{k:"free",on:true}},{type:"admin",op:{k:"finish"}},{type:"addRoad",kind:"path",pts:[[0,0],[20,0]],snapTol:1,labor:[19]}].entries())replies.push(await ask({t:"cmd",id,cmd},m=>m.t==="cmdResult"&&m.id===id));
    const {idbStorageV5}=await import("/src/sim/idbStorage.ts");const s=await idbStorageV5().get();
    return {replies,done:Object.values(s.sim.body.roads.edges)[0].done,version:s.version};
   }finally{w.terminate()}
  },worker);
  assert.deepEqual(replies.replies.map(r=>r.ok),[false,false,true]);assert.equal(replies.done,0);assert.equal(replies.version,5);
  await writeFile(join(out,"production.json"),JSON.stringify(replies,null,2));console.log("Production worker rejected both cheats and kept the road planned.");await browser.close();await server.close();process.exit(0);
 }
 async function load(){await page.reload();await page.waitForFunction(()=>window.simClient?.state.value&&window.__engine,null,{timeout:60000});await page.evaluate(()=>{window.simClient.setSpeed(0);const v=window.__engine.view;v.jumpTo({center:window.simClient.frame.value.toLngLat(0,0),distance:155,pitch:36,heading:175})});}
 await load();await page.keyboard.press("Backquote");const box=page.locator(".admin-panel input[type=checkbox]").first();await box.waitFor();
 await box.click();if(!before)await page.waitForFunction(()=>document.querySelector(".admin-panel input")?.checked&&!document.querySelector(".admin-panel input").disabled);else await page.waitForTimeout(600);
 const refusal=before?await page.locator("body").innerText():"";
 await page.keyboard.press("Backquote");
 const cmd=async cmd=>{const r=await page.evaluate(c=>window.simClient.sendCmd(c),cmd);assert.ok(r.ok,JSON.stringify(r));return r};
 const status=()=>page.evaluate(async()=>{const {idbStorageV5}=await import("/src/sim/idbStorage.ts");const s=await idbStorageV5().get(),b=Object.values(s.sim.body.buildings),e=Object.values(s.sim.body.roads.edges),l=Object.values(s.sim.ledger.owners).flat();return {road:e.map(x=>({id:x.id,done:x.done,labor:x.labor})),buildings:b.map(x=>({id:x.id,state:x.state,paid:x.paid,done:x.done,labor:x.labor})),negative:l.some(x=>x.q<0),materials:l.filter(x=>["raw.logs","mat.planks","raw.stone"].includes(x.itemId)).reduce((n,x)=>n+x.q,0),version:s.version}});
 await cmd({type:"addRoad",kind:"path",pts:[[-38,0],[38,0]],snapTol:1,labor:[19]});
 const e=(await status()).road[0].id;
 await cmd({type:"placeStroke",template:"izba",spans:[{edge:e,side:1,from:2,to:70}]});
 await page.waitForTimeout(1450);
 let paidControl,uiRoad,uiHouse;
 const placed=await status();console.log(which,JSON.stringify(placed));
 assert.ok(placed.buildings.length&&placed.materials===0&&!placed.negative);
 assert.ok(placed.buildings.every(x=>before?x.state==="planned":x.paid&&x.state==="active"&&x.done===x.labor));
 assert.ok(placed.road.every(x=>before?x.done===0:x.done===x.labor));
 await page.keyboard.press("Backquote");
 await page.screenshot({path:join(out,which+".png")});
 if(!before){
  assert.ok(await box.isChecked());await box.click();await page.waitForFunction(()=>!document.querySelector(".admin-panel input").checked&&!document.querySelector(".admin-panel input").disabled);
  await page.keyboard.press("Backquote");await cmd({type:"addRoad",kind:"path",pts:[[-38,-30],[38,-30]],snapTol:1,labor:[14]});
  let s=await status(),id=s.road.at(-1).id;assert.equal(s.road.at(-1).done,0);
  await cmd({type:"placeStroke",template:"izba",spans:[{edge:id,side:-1,from:2,to:70}]});
  s=await status();assert.ok(s.buildings.at(-1).state==="planned"&&!s.buildings.at(-1).paid);
  await page.keyboard.press("Backquote");await page.locator(".admin-grid button").first().click();await page.waitForFunction(()=>Object.values(simClient.state.value.buildings).every(b=>b.state==="active"));
  assert.equal(await box.isChecked(),false);await box.click();await page.waitForFunction(()=>document.querySelector(".admin-panel input").checked&&!document.querySelector(".admin-panel input").disabled);
  await load();await page.keyboard.press("Backquote");assert.equal(await box.isChecked(),false);const reloaded=await status();assert.ok(reloaded.buildings.every(x=>x.paid&&x.state==="active"));assert.equal(reloaded.materials,0);
  await cmd({type:"addRoad",kind:"path",pts:[[42,0],[70,0]],snapTol:1,labor:[6]});assert.equal((await status()).road.at(-1).done,0);
  // A second disposable save starts with ordinary founding stock. Build through the standard UI and
  // separately let a normal, unpaid dwelling start work and inspect its physical bill.
  await seed(true);await load();await page.keyboard.press("Backquote");await box.click();await page.waitForFunction(()=>simClient.adminFree.value);
  await page.keyboard.press("Backquote");
  await page.locator(".bb-items .build-btn").first().click();await page.locator(".bb-cost").filter({hasText:/Бесплатно и сразу|Free and instant/}).waitFor();
  const xy=await page.evaluate(()=>[[-36,0],[36,0]].map(p=>__engine.view.project(simClient.frame.value.toLngLat(...p))));
  await page.mouse.move(...xy[0]);await page.mouse.down();await page.mouse.move(...xy[1],{steps:20});await page.mouse.up();
  await page.waitForFunction(()=>Object.keys(simClient.state.value.roads.edges).length>0,null,{timeout:40000});
  uiRoad=(await status()).road;assert.ok(uiRoad.every(e=>e.done===e.labor));await page.keyboard.press("Escape");
  await page.keyboard.press("F2");await page.locator(".bb-items .build-btn").filter({hasText:/^(Дом|House)$/}).click();
  const housePoint=await page.evaluate(()=>{const cell=simClient.state.value.zones.cells.find(c=>c.side===-1&&c.depth===0&&c.i===3&&!c.block);if(!cell)throw Error("No free lot");
   return __engine.view.project(simClient.frame.value.toLngLat(cell.cx,cell.cy))});
  await page.mouse.click(...housePoint);await page.waitForFunction(()=>Object.values(simClient.state.value.buildings).some(b=>b.state==="active"),null,{timeout:10000});
  uiHouse=(await status()).buildings[0];assert.ok(uiHouse.paid&&uiHouse.done===uiHouse.labor);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Backquote");await box.click();await page.waitForFunction(()=>!simClient.adminFree.value);await page.keyboard.press("Backquote");
  const e0=uiRoad[0];await cmd({type:"placeStroke",template:"izba",spans:[{edge:e0.id,side:1,from:0,to:18}]});
  const pre=await status();assert.ok(pre.buildings.length&&pre.buildings.at(-1).state==="planned"&&!pre.buildings.at(-1).paid);
  await page.evaluate(()=>simClient.setSpeed(2));await page.waitForFunction(()=>Object.values(simClient.state.value.buildings).some(b=>b.paid&&b.state==="building"&&b.done>0),null,{timeout:40000});
  await page.evaluate(()=>{simClient.setSpeed(0);simClient.flush()});await cmd({type:"setRations",rations:"normal"});
  const post=await status();assert.ok(post.materials<pre.materials&&!post.negative&&post.buildings.some(b=>b.done>0&&b.done<b.labor));
  paidControl={before:pre,after:post};console.log("Paid bill quanta:",pre.materials-post.materials);
 }
 await writeFile(join(out,which+".json"),JSON.stringify({browser:browser.version(),fixture:"disposable V5, flat surveyed lots and zero building materials; real backquote menu, worker construction commands, game renderer, IndexedDB",placed,paidControl,uiRoad,uiHouse,errors,refused:before&&/припасов|No free supplies/i.test(refusal)},null,2));
}finally{await browser?.close();await server.close()}
