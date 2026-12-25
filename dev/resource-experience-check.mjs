// Isolated local Edge test. Actual C roster/atlas and D market, with ONE explicit test road/demand;
// does not start a parallel production store, read personal saves or pretend the final worker is connected.
import {createServer} from "vite";
import {createRequire} from "node:module";
import {mkdir,realpath,writeFile} from "node:fs/promises";
import {resolve,join} from "node:path";
import assert from "node:assert/strict";
const root=process.cwd(),dep=resolve(process.env.DOMAIN_ROOT||root),output=resolve(process.env.EVIDENCE_DIR||"perf/bench/ui/out/resource-ui");
const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE||"playwright-core");
const port=5547,url="http://127.0.0.1:"+port;await mkdir(output,{recursive:true});
const server=await createServer({root,cacheDir:join(output,"cache"),server:{host:"127.0.0.1",port,strictPort:true,fs:{allow:[root,dep,await realpath(join(root,"node_modules"))]},watch:{ignored:["**/.capture/**","**/perf/bench/ui/out/**"]}},logLevel:"error"});
await server.listen();let browser;
try{
 browser=await chromium.launch({channel:"msedge",executablePath:process.env.QA_BROWSER,headless:true,args:["--enable-unsafe-webgpu","--ignore-gpu-blocklist","--enable-gpu","--mute-audio"]});
 const report={browser:browser.version(),fixture:"two real canonical settlements on an explicit 4.8 km QA road; buyer demand set at 10 kg; no personal storage",cases:[]};
 for(const [lang,width,height] of [["ru",1440,900],["en",390,844]]){
 const context=await browser.newContext({viewport:{width,height},locale:lang,offline:false,reducedMotion:"reduce"}),page=await context.newPage(),errors=[];
 await context.route("**/*",route=>{const s=route.request().url();if(!s.startsWith(url)&&!s.startsWith("blob:")&&!s.startsWith("data:"))return route.abort();return route.continue()});
 page.on("pageerror",e=>errors.push(String(e)));await page.addInitScript(lang=>{localStorage.setItem("rebirth.welcome.seen","1");localStorage.setItem("rebirth.lang",lang)},lang);
 await page.goto(url);await page.waitForFunction(()=>window.__engine&&window.simClient?.loaded.value,null,{timeout:90000});
 const name=lang+"-"+width;await page.screenshot({path:join(output,name+"-before.png")});
 const setup=await page.evaluate(async({domain})=>{
 const dom=async f=>import(domain+"/src/sim/"+f+".ts");
 const [{CANON_FACTIONS,CANON_NODES,INITIAL_RELATIONS},{makeWorld,foundingPreview,worldSummary},{cellsInBounds},{territoryGeometry},{ITEM_REGISTRY},{prepareMarketWorld,tradeAccount},{equipInitialMarkets},{aggregatePorts},{networkTradeRoute},shipping,styles,ui]=await Promise.all([dom("worldCanon"),dom("worldSeed"),dom("worldTerritory"),dom("territoryGeometry"),dom("goods"),dom("marketDomain"),dom("worldEconomy"),dom("marketRuntime"),dom("worldMarketRoutes"),dom("shipmentLedger"),dom("cultureCatalog"),import("/src/ui/resourcePort.ts")]);
 const roles=Object.fromEntries(CANON_NODES.map(n=>[n.id,n.role])),w=equipInitialMarkets(prepareMarketWorld(makeWorld(),INITIAL_RELATIONS),id=>roles[id]),[buyer,seller]=CANON_FACTIONS[0].nodes;
 const ports=aggregatePorts(w);ports[buyer.id]={...ports[buyer.id],demand:()=>10000};
 const {signal,h,render}=await import("/dev/resource-experience-tools.ts");
 let ctx={world:w,locals:{},ports,route:networkTradeRoute([{id:"qa.link",a:seller.id,b:buyer.id,metres:4800,open:true}])};
 const rev=signal(0),accepted=[],previews=[],foundAttempts=[],reads={town:0,summary:0};const a={roster:CANON_FACTIONS.map(f=>({...f,cultureName:styles.cultureSummary(f.cultureId)?.token.name})),registry:ITEM_REGISTRY,revision:rev,preview:async(f,p)=>{const v=foundingPreview(ctx.world,f,p);previews.push(v);return v},found:async request=>{foundAttempts.push(request);await new Promise(r=>setTimeout(r,60));return {ok:false,reason:"unverified-site"}},atlas:async(b,l)=>cellsInBounds(b,l,ctx.world),territories:async()=>territoryGeometry(ctx.world),summary:async()=>{reads.summary++;return {treasuryMinor:10000,foodDays:12,stock:{rows:[],truncated:false},era:1}},town:async()=>{reads.town++;return {world:worldSummary(ctx.world),treasuryMinor:10000,foodDays:12,incoming:[],stock:{rows:[],truncated:false},era:1}},
 market:async(id)=>({playerId:buyer.id,partners:[{id:seller.id,name:seller.name}],available:id===seller.id?ctx.world.settlements[seller.id].batches:[],local:ctx.world.settlements[buyer.id].batches,deliveries:Object.values(ctx.world.shipments).map(s=>({...s,canRecall:!s.recalling})),reserveMinor:Object.values(ctx.world.money.escrow).reduce((a,b)=>a+b.minor,0)}),
 quote:async o=>shipping.quoteOrder(ctx,{...o,seq:shipping.nextOrderSequence(ctx.world,o.from)}),
 dispatch:async (o,expected)=>{const order={...o,seq:shipping.nextOrderSequence(ctx.world,o.from)},q=shipping.quoteOrder(ctx,order);if(!q.ok)return q;if(JSON.stringify(q)!==JSON.stringify(expected))return {ok:false,reason:"quote-changed"};const r=shipping.dispatchOrder(ctx,order);if(!r.ok)return r;accepted.push(o);ctx=r.ctx;rev.value++;return {ok:true}},
 recall:async id=>{const r=shipping.recallShipment(ctx,id,buyer.id);if(!r.ok)return r;ctx=r.ctx;rev.value++;return {ok:true}}};
 ui.installResourcePort(a);window.qa={accepted,previews,foundAttempts,rev,advance:()=>{ctx=shipping.advanceShipments(ctx,9999);rev.value++},stats:()=>({shipments:Object.keys(ctx.world.shipments).length,reserved:Object.values(ctx.world.money.escrow).reduce((a,b)=>a+b.minor,0),money:ctx.world.money.balances[tradeAccount(buyer.id)],stock:ctx.world.settlements[buyer.id].batches.find(b=>b.itemId==="food.grain")?.q}),
 market:async()=>{const {ResourceMarket}=await import("/src/ui/ResourceMarket.tsx");render(h(ResourceMarket,{port:a}),document.getElementById("ui"))},resourceStats:async()=>{const {ResourceStocks,useResourceSummary}=await import("/src/ui/ResourceStats.tsx");function Fixture(){return h(ResourceStocks,{port:a,read:useResourceSummary(a)})}reads.town=0;reads.summary=0;render(h(Fixture,{}),document.getElementById("ui"));},reads};
 return {realms:a.roster.length,nodes:CANON_NODES.length,seller:seller.id,first:CANON_FACTIONS[0].name,cards:CANON_FACTIONS.map(r=>({id:r.id,name:r.name,capital:r.nodes[0].lngLat})),renderer:!!window.__engine,adapter:(await navigator.gpu?.requestAdapter())?.info?.description||null};
 },{domain:"/@fs/"+dep.replaceAll("\\","/")});
 await page.locator(".rv-picker-trigger button:first-child").click();await page.waitForSelector(".rv-realm-list button");assert.equal(await page.locator(".rv-realm-list button").count(),19);
 const dialog=page.locator("dialog[open]");const elapsed=await dialog.locator(".rv-realm-list button").nth(2).evaluate(async b=>{const t=performance.now();b.click();await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));return performance.now()-t});
 await page.screenshot({path:join(output,name+"-atlas.png")});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
 const filter=dialog.locator("input[type=search]");await filter.fill("zzzznonexistent");assert.equal(await dialog.locator(".rv-realm-list button").count(),0);await filter.fill("");await page.keyboard.press("Escape");assert.equal(await page.locator("dialog[open]").count(),0);
 await page.locator(".rv-picker-trigger button:first-child").click();await dialog.locator(".rv-realm-list button").first().click();await dialog.locator(".rv-card .btn-primary").click();assert.equal(await page.locator("dialog[open]").count(),0);
 await page.screenshot({path:join(output,name+"-globe.png")});
 const sweep=()=>page.evaluate(async()=>{const v=window.__engine.view,home=v.camera(),gaps=[];let last=await new Promise(r=>requestAnimationFrame(r));for(let i=0;i<42;i++){v.jumpTo({...home,center:[8+i*.2,50]});const t=await new Promise(r=>requestAnimationFrame(r));if(i>=6)gaps.push(t-last);last=t}v.jumpTo(home);return gaps}); // Founding uses the always-on political map now. The historical optional-checkbox
 // comparison is obsolete; keep the same pan sweep as a functional live-map sample.
 const intervals=[...await sweep(),...await sweep()];intervals.sort((x,y)=>x-y);
 const orbit={scope:"founding-map-always-on",samples:intervals.length,medianMs:intervals[Math.floor(intervals.length*.5)],p95Ms:intervals[Math.floor(intervals.length*.95)]};
 const charters=[];const ll=lang==="ru"?0:1,cap=setup.cards.find(r=>r.id==="faction.masonry").capital;
 for(const [id,p,expected] of [["faction.masonry",[0,0],"water"],["faction.masonry",cap,"occupied"],["faction.nile",[6.7,51.15],"foreign-sphere"],["faction.lakes",[-122.47,45.55],"remote"],["faction.nile",[90,60],"remote"],["faction.masonry",[6.7,51.15],"near"]]){
 await page.locator(".rv-picker-trigger button:first-child").click();const title=setup.cards.find(r=>r.id===id).name[ll];await dialog.locator(".rv-realm-list button").filter({hasText:title}).click();const block=dialog.locator(".rv-coordinates");await block.locator("summary").click();await block.locator("input").nth(0).fill(String(p[1]));await block.locator("input").nth(1).fill(String(p[0]));const prior=await page.evaluate(()=>window.qa.previews.length);await block.locator("button").click();await page.waitForFunction(count=>window.qa.previews.length>count,prior);
 const result=await page.evaluate(()=>window.qa.previews.at(-1));assert.equal(result.allowed?result.accessibility:result.reason,expected);charters.push(expected);
 if(expected==="near"){const title=page.locator(".found-form input[maxlength]");await title.fill(lang==="ru"?"Речная слобода":"Riverside");await page.screenshot({path:join(output,name+"-charter.png")});await page.locator(".found-form").evaluate(form=>{form.requestSubmit();form.requestSubmit()});await page.waitForSelector(".found-form [role=alert]");assert.equal(await page.evaluate(()=>window.qa.foundAttempts.length),1);assert.deepEqual(await page.evaluate(()=>Object.keys(window.qa.foundAttempts[0]).sort()),["canonVersion","clientNonce","factionId","lngLat","name"]);assert.equal(await title.inputValue(),lang==="ru"?"Речная слобода":"Riverside");}
 }
 delete setup.cards;
 await page.evaluate(()=>window.qa.market());await page.locator(".rv-book select").first().selectOption(setup.seller);await page.waitForSelector(".rv-book fieldset select option:nth-child(2)",{state:"attached"});
 const goods=page.locator(".rv-book fieldset select").first();await goods.selectOption({index:1});await page.locator(".rv-book fieldset input").first().fill("8");const quote=page.getByRole("button",{name:lang==="ru"?"Рассчитать заказ":"Get quote"});await quote.click();await page.waitForSelector(".rv-quote");
 await page.locator(".rv-book fieldset input").first().fill("9");assert.equal(await page.locator(".rv-quote").count(),0);
 await page.locator(".rv-book fieldset input").first().fill("8");await quote.click();await page.waitForSelector(".rv-quote");
 const before=await page.evaluate(()=>window.qa.stats());await page.screenshot({path:join(output,name+"-quote.png")});
 await page.locator(".rv-quote .btn-primary").click();await page.waitForFunction(()=>window.qa.accepted.length===1);const middle=await page.evaluate(()=>window.qa.stats());assert.equal(middle.shipments,1);assert.ok(middle.reserved>0);assert.equal(before.stock,middle.stock);
 await page.getByRole("button",{name:lang==="ru"?"Караваны":"Caravans"}).click();await page.getByRole("button",{name:lang==="ru"?"Отозвать":"Recall"}).click();
 await page.evaluate(()=>window.qa.advance());const end=await page.evaluate(()=>window.qa.stats());assert.equal(end.shipments,0);assert.equal(end.reserved,0);assert.equal(end.stock,before.stock);
 assert.equal(end.money,before.money);
 await page.getByRole("button",{name:lang==="ru"?"Заказ":"Order",exact:true}).click();
 await page.locator(".rv-book fieldset select").first().selectOption({index:1});await page.locator(".rv-book fieldset input").first().fill("8");
 await quote.click();await page.waitForSelector(".rv-quote");await page.locator(".rv-quote .btn-primary").click();await page.waitForFunction(()=>window.qa.accepted.length===2);
 await page.evaluate(()=>window.qa.advance());const delivered=await page.evaluate(()=>window.qa.stats());assert.equal(delivered.stock,before.stock+8000);assert.equal(delivered.reserved,0);assert.ok(delivered.money<before.money);
 await page.evaluate(()=>window.qa.resourceStats());
 await page.waitForFunction(()=>window.qa.reads.summary===1);
 assert.equal(await page.locator(".rv-stockbook").count(),0);
 assert.equal(await page.evaluate(()=>window.qa.reads.town),0);
 await page.evaluate(()=>window.qa.rev.value++);
 await page.waitForFunction(()=>window.qa.reads.summary===2);
 assert.equal(await page.evaluate(()=>window.qa.reads.town),0);
 await page.locator(".rv-stock-sidebar .rv-all").click();await page.waitForFunction(()=>window.qa.reads.town===1);await page.locator(".rv-stockbook").waitFor();
 await page.locator(".rv-stockbook .rv-detail-close").click();await page.locator(".rv-stockbook").waitFor({state:"detached"});assert.equal(await page.evaluate(()=>window.qa.reads.summary),2);
 await page.evaluate(()=>window.qa.rev.value++);await page.waitForFunction(()=>window.qa.reads.summary===3);
 const reads=await page.evaluate(()=>window.qa.reads);assert.deepEqual(reads,{town:1,summary:3});
 assert.deepEqual(errors,[]);report.cases.push({lang,width,height,...setup,charters,orbit,selectionToPaintMs:elapsed,before,middle,end,delivered,reads,errors});await context.close();
 }
 if(process.env.REBIRTH_FREIGHT_CHECK==="1"){
 const {freightSmoke}=await import("./resource-freight-smoke.mjs");const context=await browser.newContext({viewport:{width:1200,height:800},reducedMotion:"reduce"}),page=await context.newPage();await page.goto(url);await page.waitForFunction(()=>window.__engine&&window.simClient?.loaded.value,null,{timeout:90000});report.freight=await freightSmoke(page,"/@fs/"+dep.replaceAll("\\","/"),output);await context.close();
 }
 await writeFile(join(output,"evidence.json"),JSON.stringify(report,null,2));console.log(JSON.stringify(report));
}finally{await browser?.close();await server.close()}
