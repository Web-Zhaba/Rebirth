// Real browser / worker / WebGPU game entry. Each case uses disposable storage.
import {createRequire} from "node:module";
import {createServer} from "vite";
import {mkdir,writeFile,realpath} from "node:fs/promises";
import {join,resolve} from "node:path";
import assert from "node:assert/strict";
const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE||"playwright-core");
const phase=process.argv[2]||"after", late=phase==="late";
const root=resolve(process.env.GAME_ROOT||process.cwd()),out=resolve(process.env.EVIDENCE_DIR||"perf/bench/ui/out/resource-sidebar");
const port=Number(process.env.QA_PORT||5691),url="http://127.0.0.1:"+port;
await mkdir(out,{recursive:true});
const server=await createServer({root,cacheDir:join(out,"cache-"+phase),server:{host:"127.0.0.1",port,strictPort:true,fs:{allow:[root,await realpath(join(root,"node_modules"))]}},logLevel:"error"});
await server.listen();let browser;
try{
 browser=await chromium.launch({channel:"msedge",executablePath:process.env.QA_BROWSER,headless:true,args:["--enable-unsafe-webgpu","--ignore-gpu-blocklist","--enable-gpu","--mute-audio"]});
 const report=[];
 for(const [lang,w,h] of [["ru",1920,1080],["ru",1440,900],["ru",1280,720],["en",390,844],["en",800,450]]){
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
  const {catalogAt}=await import("/src/sim/goods.ts");
  const catalog=catalogAt(runtime.home.progress.era).map(({id,unit,quantaPerUnit})=>({id,unit,quantaPerUnit}));
  return {catalog,rows:resourceTownRead(runtime).stock.rows,shelters:Object.values(runtime.home.households).filter(x=>x.shelter).length};
 },late);
 await p.reload();await p.locator(".topbar").waitFor({timeout:90000});await p.evaluate(()=>window.simClient.setSpeed(0));await p.evaluate(()=>document.fonts.ready);
 await p.evaluate(()=>{window.__engine.view.jumpTo({center:[31.2456,-20.41190784910674],distance:210,heading:115,pitch:67});});
 const panel=p.locator(".topbar .rv-ledger"),groups=panel.locator("button[data-group]"),preview=p.locator(".rv-preview");
 await groups.first().waitFor({timeout:30000});
 // Map navigation and terrain rendering are from the live game. Give terrain and mesh requests time.
 await p.waitForTimeout(7000);
 const world=await p.evaluate(()=>({camera:window.__engine.view.camera(),terrain:window.__engine.engine?.terrain?.stats??null,adapter:(window.__engine.engine?.device?.adapterInfo??null)}));
 const shot=k=>p.screenshot({path:join(out,[phase,lang,w,k].join("-")+".png")});
 await shot("hud");
  const bounds=await panel.boundingBox(),bar=await p.locator(".topbar").boundingBox();
  const fits=r=>r.x>=-1&&r.y>=-1&&r.x+r.width<=w+1&&r.y+r.height<=h+1;
  assert.ok(fits(bounds)&&bounds.y+bounds.height<=bar.y+bar.height+1);
  assert.ok(Math.abs(bounds.x+bounds.width/2-w/2)<1,"the ledger must be centred on the viewport");
  const buttons=await groups.evaluateAll(els=>els.map(e=>({group:e.dataset.group,total:Number(e.dataset.total),y:e.getBoundingClientRect().top})));
  assert.deepEqual(buttons.map(b=>b.group),["food","wood","bulk","materials","goods","clothing","tool","issue"]);
  assert.ok(buttons.every(b=>Math.abs(b.y-buttons[0].y)<1),"resource buttons must stay on one row");
  const list=panel.locator(".rv-track");
  const visible=await list.evaluate(el=>({width:el.clientWidth,total:el.scrollWidth}));
  if(w>=800)assert.ok(visible.total<=visible.width+1,"all groups must fit on desktop");
  if(touch&&visible.total>visible.width){
    const cdp=await c.newCDPSession(p),r=await list.boundingBox(),x=r.x+r.width*.8,y=r.y+r.height*.5;
    await cdp.send("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[{x,y}]});
    for(let i=1;i<=5;i++){await cdp.send("Input.dispatchTouchEvent",{type:"touchMove",touchPoints:[{x:x-i*20,y}]});await p.waitForTimeout(20)}
    await cdp.send("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]});
    await p.waitForFunction(()=>document.querySelector(".rv-track").scrollLeft>0);
    // Wait for touch inertia to settle before the next tap.
    const calm=await list.evaluate(async e=>{
      let old=e.scrollLeft,quiet=0;
      for(let i=0;i<80&&quiet<8;i++){await new Promise(r=>setTimeout(r,50));const now=e.scrollLeft;quiet=now===old?quiet+1:0;old=now}
      return quiet>=8;
    });
    assert.ok(calm,"touch scroll did not settle");
    await list.evaluate(e=>e.scrollLeft=0);
  }
  const readRows=locator=>locator.evaluateAll(els=>els.map(e=>({id:e.dataset.itemId,q:e.dataset.q===undefined?null:Number(e.dataset.q),value:e.querySelector("b").innerText})));
  const groupButton=id=>panel.locator("button[data-group='"+id+"']");
  if(!touch){
    await groupButton("food").hover();await preview.waitFor();
    await preview.locator("[data-item-id='food.grain']").hover();
    await p.mouse.move(w/2,h-12);await preview.waitFor({state:"detached"});
  }
  const immediate=[];
  for(const {group,total} of buttons){
    const button=groupButton(group);
    await activate(button);await preview.waitFor();
    if(!touch)await p.mouse.move(w/2,h-12);
    assert.ok(fits(await preview.boundingBox()));
    if(group==="food"){
      const box=await preview.boundingBox();
      if(w<=640&&h>=800)assert.ok(box.y+box.height<h/2,"the preview must leave the centre clear");
      await shot("group");
    }
    const goods=await readRows(preview.locator("[data-item-id]"));
    assert.ok(goods.length>0);
    const units=new Set();let sum=0;
    for(const row of goods){
      const def=expected.catalog.find(d=>d.id===row.id);
      assert.ok(def,row.id);
      assert.equal(row.q,expected.rows.find(b=>b.itemId===row.id)?.q??0,row.id);
      units.add(def.unit);sum+=row.q/def.quantaPerUnit;
    }
    assert.equal(units.size,1,group+" mixed units");
    assert.ok(Math.abs(total-sum)<1e-8,group+" total "+total+" != "+sum);
    immediate.push(...goods);
    await p.keyboard.press("Escape");await preview.waitFor({state:"detached"});
    assert.ok(await button.evaluate(e=>document.activeElement===e));
  }
  assert.deepEqual(immediate.map(r=>r.id).sort(),expected.catalog.map(d=>d.id).sort());
  // One action opens every current-era item, including zeroes, quality and location.
  const trigger=panel.locator(".rv-all");await activate(trigger);
  const detail=p.locator(".rv-stockbook");await detail.waitFor();
  await detail.locator("[data-item-id='food.grain']").waitFor({timeout:30000});
  const rows=await readRows(detail.locator("[data-item-id]"));
  assert.equal(rows.length,late?60:20);for(const item of expected.rows)assert.equal(rows.find(r=>r.id===item.itemId)?.q,item.q);
  assert.equal(rows.find(r=>r.id==="food.fish")?.q,late?999:0);if(late){assert.equal(rows.find(r=>r.id==="raw.coal")?.q,0);assert.equal(immediate.filter(r=>r.q>0).length,59);}
  assert.ok(rows.every(r=>/[a-zа-я³.]/i.test(r.value)));
  assert.ok(await detail.locator(".rv-detail-body").evaluate(el=>el.scrollWidth-el.clientWidth<=1));const book=await detail.boundingBox();assert.ok(book.x>=0&&book.y>=0&&book.x+book.width<=w+1&&book.y+book.height<=h+1);
  await shot("detail");
  await activate(detail.locator(".rv-sections button").last());
  await detail.locator(".rv-detail-body dl").first().waitFor();
  await shot("storage");
  await activate(detail.locator(".rv-sections button").first());
  const search=detail.locator("input[type=search]");await search.fill(lang==="ru"?"Рубаха":"Shirt");
  await detail.locator("[data-item-id='gear.clothing.shirt']").waitFor();assert.equal(await detail.locator("[data-item-id]").count(),1);
  await p.waitForFunction(()=>document.querySelector(".rv-stockbook")?.innerText.match(/обычное|normal/));
  const lot=await detail.locator("[data-item-id='gear.clothing.shirt']").innerText();assert.ok(lot.match(/обычное|normal/));if(late)assert.ok(lot.match(/прочное|sturdy/));
  await shot("quality");await p.keyboard.press("Escape");await detail.waitFor({state:"detached"});
  assert.ok(await trigger.evaluate(e=>document.activeElement===e));
  // Opening one item from the keyboard-accessible group jumps to its lots.
  const clothing=groupButton("clothing");
  await clothing.focus();await p.keyboard.press("Enter");await preview.waitFor();
  const direct=preview.locator("[data-item-id='gear.clothing.shirt']");await activate(direct);await detail.waitFor();
  await p.waitForFunction(()=>{const root=document.querySelector(".rv-detail-body"),item=root?.querySelector("[data-item-id='gear.clothing.shirt']");if(!root||!item||!item.innerText.match(/обычное|normal/))return false;const a=root.getBoundingClientRect(),b=item.getBoundingClientRect();return b.top>=a.top-1&&b.bottom<=a.bottom+1});await shot("direct");
  await p.keyboard.press("Escape");await detail.waitFor({state:"detached"});
  assert.ok(await clothing.evaluate(e=>document.activeElement===e));
  // Alerts and guide remain reachable by scrolling the enclosing column.
  if(h<=500){const column=p.locator(".side-col"),guide=column.locator(".guide-bar");if(await guide.count()){await column.evaluate(e=>e.scrollTop=e.scrollHeight);const a=await column.boundingBox(),b=await guide.boundingBox();assert.ok(b.y<a.y+a.height&&b.y+b.height>a.y);}}
  assert.deepEqual(errors,[]);report.push({lang,w,h,touch,expected,world,bounds,buttons,visible,immediate,rows,book,errors});
 if(process.env.QA_SCENE==="1"){
   await p.evaluate(()=>window.__engine.view.jumpTo({center:[12.21,46.54],distance:8500,heading:200,pitch:72}));
   await p.waitForTimeout(8000);await shot("landscape");
 }
 console.log(phase,lang,w,JSON.stringify({shelters:expected.shelters,world,bounds:report.at(-1).bounds,visible:report.at(-1).visible,errors}).slice(0,800));
 await c.close();
 }
 await writeFile(join(out,phase+".json"),JSON.stringify(report,null,2));
}finally{await browser?.close();await server.close()}
