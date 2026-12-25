// Actual game UI and worker. Browser storage is disposable; no player save is read.
import {createRequire} from "node:module";
import {createServer} from "vite";
import {mkdir,writeFile,realpath} from "node:fs/promises";
import {join,resolve} from "node:path";
import assert from "node:assert/strict";
const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE||"playwright-core");
const phase=process.argv[2]||"after", root=resolve(process.env.GAME_ROOT||process.cwd()),out=resolve(process.env.EVIDENCE_DIR||"perf/bench/ui/out/native-resource-bar");
const port=Number(process.env.QA_PORT||5677),url="http://127.0.0.1:"+port;
await mkdir(out,{recursive:true});
const server=await createServer({root,cacheDir:join(out,"cache-"+phase),server:{host:"127.0.0.1",port,strictPort:true,fs:{allow:[root,await realpath(join(root,"node_modules"))]}},logLevel:"error"});
await server.listen();let browser;
try{
 browser=await chromium.launch({channel:"msedge",executablePath:process.env.QA_BROWSER,headless:true,args:["--enable-unsafe-webgpu","--ignore-gpu-blocklist","--enable-gpu","--mute-audio"]});
 const report=[];const late=phase==="late",after=phase==="after"||late;
 for(const [lang,w,h] of [["ru",1440,900],["en",390,844],["ru",800,450]]){
 const c=await browser.newContext({viewport:{width:w,height:h},locale:lang,reducedMotion:"reduce"}),p=await c.newPage(),errors=[];
 p.on("pageerror",e=>errors.push(String(e)));
 await p.addInitScript(l=>{localStorage.setItem("rebirth.welcome.seen","1");localStorage.setItem("rebirth.lang",l)},lang);
 await p.goto(url);await p.waitForFunction(()=>window.simClient?.loaded.value,null,{timeout:90000});
 const expected=await p.evaluate(async({main,late})=>{
 const lngLat=[31.2456,-20.41190784910674],name="Berezovo";
 if(main){
 const {Handler}=await import("/src/sim/handler.ts"),{idbStorage}=await import("/src/sim/idbStorage.ts");
 const mem={get:async()=>null,put:async()=>{},clear:async()=>{}},handler=new Handler(mem,()=>{},async()=>({land:"meadow",slope:0}),async()=>200);
 await handler.handle({t:"found",city:{name,lat:lngLat[1],lng:lngLat[0],foundedAt:1800000000000},now:1800000000000});
 const save=handler.save;save.sim.gameMinutes=0;save.sim.realTime=Date.now();await idbStorage.put(save);return null;
 }
 const [{createResourceGame,packResourceGame,initialResourceWorld,resourceTownRead,syncLocalWorld,resourceSavePolicy},{idbStorageV5}]=await Promise.all([import("/src/sim/resourceRuntime.ts"),import("/src/sim/idbStorage.ts")]);
 const {startWeather}=await import("/src/sim/weather.ts");const climate=startWeather({lat:lngLat[1],lng:lngLat[0],phase:.5,elev:200,seed:42});
 const r=createResourceGame({name,lngLat,canonVersion:initialResourceWorld().canonVersion,factionId:"faction.hills",clientNonce:"bar-qa"},Date.now(),{lngLat,dry:true,buildable:true},climate);if(!r.ok)throw Error(r.reason);
 let runtime=r.runtime;
 if(late){
   const {createItemLedger}=await import("/src/sim/itemLedger.ts"),{ITEM_REGISTRY}=await import("/src/sim/goods.ts"),{batchOf}=await import("/src/sim/resourceEvents.ts");
   const {parseSaveV5}=await import("/src/sim/saveV5.ts");
   runtime.home.progress={...runtime.home.progress,era:5};
   const owner=runtime.player.settlementId+"/store/0",ledger=createItemLedger(runtime.player.ledger,ITEM_REGISTRY);
   const grain=ledger.read(owner).find(b=>b.itemId==="food.grain");
   if(!ledger.consume({owner,...grain},1001))throw Error("QA grain");
   for(const [id,q] of [["food.fish",999],["mat.steel",12345],["mat.electricalGoods",2]])if(!ledger.putProduction(owner,batchOf(id,q)))throw Error("QA stock "+id);
   runtime=syncLocalWorld(runtime);if(!parseSaveV5(packResourceGame(runtime),resourceSavePolicy))throw Error("QA late fixture is invalid");
 }
 await idbStorageV5().put(packResourceGame(runtime));
 return resourceTownRead(runtime).stock.rows;
 },{main:phase==="main",late});
 await p.reload();await p.locator(".topbar").waitFor({timeout:90000});await p.evaluate(()=>window.simClient.setSpeed(0));await p.evaluate(()=>document.fonts.ready);
 if(phase==="before")await p.waitForFunction(()=>document.querySelector(".rv-summary > summary")?.innerText.match(/талер|thaler/));
 if(after)await p.locator("[data-item-id='food.grain']").waitFor({timeout:30000});
 const shot=k=>p.screenshot({path:join(out,[phase,lang,w,k].join("-")+".png")});
 await shot("hud");
 if(phase==="before"){await p.locator(".rv-summary>summary").click();await p.locator(".rv-summary .rv-book details").first().locator("summary").click();await shot("detail");}
 if(phase==="main"){const food=p.locator(".bar-stat").filter({has:p.locator(".stat-cap")}).first();if(await food.count())await food.hover();await shot("detail");}
 if(after){
 const rows=await p.locator(".rv-strip [data-item-id]").evaluateAll(els=>els.map(e=>({id:e.dataset.itemId,q:Number(e.dataset.q),value:e.querySelector("b").innerText})));
 for(const b of expected)assert.equal(rows.find(r=>r.id===b.itemId)?.q,b.q);
 assert.equal(rows.find(r=>r.id==="food.fish")?.q,late?999:0);if(late){assert.equal(rows.find(r=>r.id==="mat.steel")?.q,12345);assert.equal(rows.find(r=>r.id==="mat.electricalGoods")?.q,2);assert.equal(rows.length,60);}
 assert.ok(rows.every(r=>/[a-zа-я³.]/i.test(r.value)));
 const measure=await p.locator(".rv-strip-scroll").evaluate(el=>({width:el.clientWidth,scrollWidth:el.scrollWidth,rect:el.getBoundingClientRect().toJSON()}));assert.ok(measure.rect.left>=0&&measure.rect.right<=w+1);
 const hud=await p.locator(".topbar .stats").evaluate(el=>({width:el.clientWidth,scrollWidth:el.scrollWidth,rect:el.getBoundingClientRect().toJSON()}));assert.ok(hud.rect.left>=0&&hud.rect.right<=w+1);assert.ok(w<1400||hud.scrollWidth<=hud.width+1,"native desktop overview must fit");
 if(measure.scrollWidth>measure.width){const prev=p.locator(".rv-scroll-controls button").first(),next=p.locator(".rv-scroll-controls button").last();await next.click();assert.ok(await p.locator(".rv-strip-scroll").evaluate(el=>el.scrollLeft>0));assert.equal(await prev.isEnabled(),true);await p.locator(".rv-strip-scroll").evaluate(el=>el.scrollLeft=el.scrollWidth);await shot("scroll");assert.ok(await p.locator(".rv-strip-scroll").evaluate(el=>el.scrollLeft>0));}
 await p.locator(".rv-strip-scroll").evaluate(el=>el.scrollLeft=0);const trigger=p.locator(".rv-summary>summary");await trigger.click();const book=p.locator(".rv-stockbook");await book.waitFor();
 await p.waitForFunction(()=>document.querySelector(".rv-stockbook")?.innerText.match(/обычное|normal/));await shot("detail");
 const rect=await book.boundingBox();assert.ok(rect.x>=0&&rect.y>=0&&rect.x+rect.width<=w+1&&rect.y+rect.height<=h+1);
 await p.keyboard.press("Escape");await book.waitFor({state:"detached"});
 assert.deepEqual(errors,[]);report.push({lang,w,h,rows,measure,hud,rect});
 }
 await c.close();
 }
 await writeFile(join(out,phase+".json"),JSON.stringify(report,null,2));
}finally{await browser?.close();await server.close()}
