// Real browser / worker / WebGPU game entry. Each case uses disposable storage.
import {createRequire} from "node:module";
import {createServer} from "vite";
import {mkdir,writeFile,realpath} from "node:fs/promises";
import {join,resolve} from "node:path";
import assert from "node:assert/strict";
const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE||"playwright-core");
const phase=process.argv[2]||"after", late=phase==="late", after=phase!=="before";
const root=resolve(process.env.GAME_ROOT||process.cwd()),out=resolve(process.env.EVIDENCE_DIR||"perf/bench/ui/out/resource-sidebar");
const port=Number(process.env.QA_PORT||5691),url="http://127.0.0.1:"+port;
await mkdir(out,{recursive:true});
const server=await createServer({root,cacheDir:join(out,"cache-"+phase),server:{host:"127.0.0.1",port,strictPort:true,fs:{allow:[root,await realpath(join(root,"node_modules"))]}},logLevel:"error"});
await server.listen();let browser;
try{
 browser=await chromium.launch({channel:"msedge",executablePath:process.env.QA_BROWSER,headless:true,args:["--enable-unsafe-webgpu","--ignore-gpu-blocklist","--enable-gpu","--mute-audio"]});
 const report=[];
 for(const [lang,w,h] of [["ru",1440,900],["en",390,844],["en",800,450]]){
 if(process.env.QA_WIDTH&&w!==Number(process.env.QA_WIDTH))continue;
 const touch=process.env.QA_TOUCH==="1"&&w<=640;
 const c=await browser.newContext({viewport:{width:w,height:h},locale:lang,reducedMotion:"reduce",hasTouch:touch}),p=await c.newPage(),errors=[];
 const activate=locator=>touch?locator.tap():locator.click();
 p.on("pageerror",e=>errors.push(String(e)));
 await p.addInitScript(l=>{localStorage.setItem("rebirth.welcome.seen","1");localStorage.setItem("rebirth.lang",l)},lang);
 await p.goto(url);await p.waitForFunction(()=>window.simClient?.loaded.value&&window.__engine,null,{timeout:90000});
 const expected=await p.evaluate(async(late)=>{
  const lngLat=[31.2456,-20.41190784910674],name="Berezovo";
  const [{createResourceGame,packResourceGame,initialResourceWorld,resourceTownRead,syncLocalWorld,resourceSavePolicy,advanceResourceStep},{idbStorageV5}]=await Promise.all([import("/src/sim/resourceRuntime.ts"),import("/src/sim/idbStorage.ts")]);
  const {startWeather}=await import("/src/sim/weather.ts");const climate=startWeather({lat:lngLat[1],lng:lngLat[0],phase:.5,elev:200,seed:42});
  const now=1800000000000;
  const r=createResourceGame({name,lngLat,canonVersion:initialResourceWorld().canonVersion,cultureId:"culture.hills",clientNonce:"sidebar-qa"},now,{lngLat,dry:true,buildable:true},climate);if(!r.ok)throw Error(r.reason);
  let runtime=r.runtime;
  // Advance the actual simulation to midday for the native terrain and camp renderer, not a screenshot mock.
  for(let i=0;i<36;i++)runtime=advanceResourceStep(runtime,2500);
  if(late){
   const {createItemLedger}=await import("/src/sim/itemLedger.ts"),{ITEM_REGISTRY}=await import("/src/sim/goods.ts"),{batchOf,townAccess}=await import("/src/sim/resourceEvents.ts");
   runtime.home.progress={...runtime.home.progress,era:5};
   const owner=runtime.player.settlementId+"/store/0",ledger=createItemLedger(runtime.player.ledger,ITEM_REGISTRY,townAccess(runtime.player.settlementId,runtime.player.ledger,runtime.home).capacity);
   const grain=ledger.read(owner).find(b=>b.itemId==="food.grain");
   if(!ledger.consume({owner,...grain},1017))throw Error("QA grain");
   for(const [id,q] of [["food.fish",999],["mat.steel",12345],["mat.electricalGoods",2]])if(!ledger.putProduction(owner,batchOf(id,q)))throw Error("QA stock "+id);
   // Dense legal test inventory: every type except coal has a positive balance. One zero and two quality lots remain visible.
   for(const d of Object.values(ITEM_REGISTRY))if(d.id!=="raw.coal"&&!ledger.read(owner).some(b=>b.itemId===d.id)){
     if(!ledger.putProduction(owner,batchOf(d.id,1)))throw Error("QA later item "+d.id);
   }
   if(!ledger.putProduction(owner,batchOf("gear.clothing.shirt",1,"sturdy")))throw Error("QA second quality");
   runtime=syncLocalWorld(runtime);
  }
  runtime.home.realTime=Date.now();
  const {parseSaveV5}=await import("/src/sim/saveV5.ts");const save=packResourceGame(runtime);if(!parseSaveV5(save,resourceSavePolicy))throw Error("QA fixture is invalid");
  await idbStorageV5().put(save);
  return {rows:resourceTownRead(runtime).stock.rows,shelters:Object.values(runtime.home.households).filter(x=>x.shelter).length};
 },late);
 await p.reload();await p.locator(".topbar").waitFor({timeout:90000});await p.evaluate(()=>window.simClient.setSpeed(0));await p.evaluate(()=>document.fonts.ready);
 await p.evaluate(()=>{window.__engine.view.jumpTo({center:[31.2456,-20.41190784910674],distance:210,heading:115,pitch:67});});
 await p.locator(after?".rv-stock-sidebar [data-item-id='food.grain']":".rv-strip [data-item-id='food.grain']").waitFor({timeout:30000});
 // Map navigation and terrain rendering are from the live game. Give terrain and mesh requests time.
 await p.waitForTimeout(7000);
 const world=await p.evaluate(()=>({camera:window.__engine.view.camera(),terrain:window.__engine.engine?.terrain?.stats??null,adapter:(window.__engine.engine?.device?.adapterInfo??null)}));
 const shot=k=>p.screenshot({path:join(out,[phase,lang,w,k].join("-")+".png")});
 await shot("hud");
 if(after){
  assert.equal(await p.locator(".topbar .rv-strip,.topbar .rv-stock-sidebar").count(),0);
  const panel=p.locator(".rv-stock-sidebar"),layer=p.locator(".side-col .layers"),bounds=await panel.boundingBox(),lb=await layer.boundingBox();
  assert.ok(bounds.x>=0&&bounds.y>=lb.y+lb.height&&bounds.width<=270&&bounds.x+bounds.width<=w);
  const list=panel.locator(".rv-stock-list"),visible=await list.evaluate(el=>({height:el.clientHeight,total:el.scrollHeight,overflowX:el.scrollWidth-el.clientWidth}));assert.ok(visible.overflowX<=1);
  assert.ok(visible.height>0&&visible.height<=250);
  if(touch&&visible.total>visible.height){
    const cdp=await c.newCDPSession(p),r=await list.boundingBox(),x=r.x+r.width*.5,y=r.y+r.height-12;
    await cdp.send("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[{x,y}]});
    for(let i=1;i<=5;i++){await cdp.send("Input.dispatchTouchEvent",{type:"touchMove",touchPoints:[{x,y:y-i*20}]});await p.waitForTimeout(20)}
    await cdp.send("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]});await p.waitForFunction(()=>document.querySelector(".rv-stock-list").scrollTop>0);
    // Chromium touch inertia can consume the very next tap to stop scrolling.
    // Wait for this genuine swipe to settle before testing the separate one-tap command.
    const calm=await list.evaluate(async e=>{
      let old=e.scrollTop,quiet=0;
      for(let i=0;i<80&&quiet<8;i++){await new Promise(r=>setTimeout(r,50));const now=e.scrollTop;quiet=now===old?quiet+1:0;old=now}
      return quiet>=8;
    });
    assert.ok(calm,"touch scroll did not settle");
    await list.evaluate(e=>e.scrollTop=0);
  }
  const readRows=locator=>locator.evaluateAll(els=>els.map(e=>({id:e.dataset.itemId,q:e.dataset.q===undefined?null:Number(e.dataset.q),value:e.querySelector("b").innerText})));
  const immediate=await readRows(panel.locator("[data-item-id]"));
  for(const item of expected.rows)assert.equal(immediate.find(r=>r.id===item.itemId)?.q,item.q);
  // One action opens every current-era item, including zeroes, quality and location.
  const trigger=panel.locator(".rv-all");await activate(trigger);
  const detail=p.locator(".rv-stockbook");await detail.waitFor();
  await detail.locator("[data-item-id='food.grain']").waitFor({timeout:30000});
  const rows=await readRows(detail.locator("[data-item-id]"));
  assert.equal(rows.length,late?60:20);for(const item of expected.rows)assert.equal(rows.find(r=>r.id===item.itemId)?.q,item.q);
  assert.equal(rows.find(r=>r.id==="food.fish")?.q,late?999:0);if(late){assert.equal(rows.find(r=>r.id==="raw.coal")?.q,0);assert.equal(immediate.length,59);}
  assert.ok(rows.every(r=>/[a-zа-я³.]/i.test(r.value)));
  assert.ok(await detail.locator(".rv-detail-body").evaluate(el=>el.scrollWidth-el.clientWidth<=1));const book=await detail.boundingBox();assert.ok(book.x>=0&&book.y>=0&&book.x+book.width<=w+1&&book.y+book.height<=h+1);
  await shot("detail");
  const search=detail.locator("input[type=search]");await search.fill(lang==="ru"?"Рубаха":"Shirt");
  await detail.locator("[data-item-id='gear.clothing.shirt']").waitFor();assert.equal(await detail.locator("[data-item-id]").count(),1);
  await p.waitForFunction(()=>document.querySelector(".rv-stockbook")?.innerText.match(/обычное|normal/));
  const lot=await detail.locator("[data-item-id='gear.clothing.shirt']").innerText();assert.ok(lot.match(/обычное|normal/));if(late)assert.ok(lot.match(/прочное|sturdy/));
  await shot("quality");await p.keyboard.press("Escape");await detail.waitFor({state:"detached"});
  assert.ok(await trigger.evaluate(e=>document.activeElement===e));
  // A direct click on any visible item opens its quality/lot details without a second navigation step.
  const direct=panel.locator("[data-item-id='gear.clothing.shirt']");await activate(direct);await detail.waitFor();
  await p.waitForFunction(()=>{const root=document.querySelector(".rv-detail-body"),item=root?.querySelector("[data-item-id='gear.clothing.shirt']");if(!root||!item||!item.innerText.match(/обычное|normal/))return false;const a=root.getBoundingClientRect(),b=item.getBoundingClientRect();return b.top>=a.top-1&&b.bottom<=a.bottom+1});await shot("direct");
  await activate(detail.locator(".rv-detail-close"));await detail.waitFor({state:"detached"});
  if(visible.total>visible.height){await list.evaluate(e=>e.scrollTop=e.scrollHeight);assert.ok(await list.evaluate(e=>e.scrollTop>0));}
  // Alerts/guide remain after the rail and reachable by scrolling the enclosing column.
  if(h<=500){const column=p.locator(".side-col"),guide=column.locator(".guide-bar");if(await guide.count()){await column.evaluate(e=>e.scrollTop=e.scrollHeight);const a=await column.boundingBox(),b=await guide.boundingBox();assert.ok(b.y<a.y+a.height&&b.y+b.height>a.y);}}
  assert.deepEqual(errors,[]);report.push({lang,w,h,touch,expected,world,bounds,layer:lb,visible,immediate,rows,book,errors});
 }else report.push({lang,w,h,expected,world,errors});
 if(process.env.QA_SCENE==="1"){
   await p.evaluate(()=>window.__engine.view.jumpTo({center:[12.21,46.54],distance:8500,heading:200,pitch:72}));
   await p.waitForTimeout(8000);await shot("landscape");
 }
 console.log(phase,lang,w,JSON.stringify({shelters:expected.shelters,world,bounds:report.at(-1).bounds,visible:report.at(-1).visible,errors}).slice(0,800));
 await c.close();
 }
 await writeFile(join(out,phase+".json"),JSON.stringify(report,null,2));
}finally{await browser?.close();await server.close()}
