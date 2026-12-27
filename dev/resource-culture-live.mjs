// Four real production V5 starts, user-facing controls and READ-ONLY inspection of their isolated saves.
// Run with Node 24, Edge, playwright-core, a private production build, and a synthetic V4 fixture.
import fs from 'node:fs/promises';
import {existsSync,createReadStream,statSync} from 'node:fs';
import {join,resolve,sep,extname} from 'node:path';
import {createServer} from 'node:http';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE||'playwright-core');
const root=resolve(process.argv[2]||'dist/resource-m2-qa'),out=resolve(process.env.EVIDENCE_DIR||'perf/bench/ui/out/m2-live'),port=Number(process.env.QA_PORT||19861);
const legacy=JSON.parse(await fs.readFile(process.env.LEGACY_FIXTURE,'utf8')),sha=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex'),legacyHash=sha(legacy);
const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.png':'image/png','.jpg':'image/jpeg','.svg':'image/svg+xml','.woff2':'font/woff2','.wasm':'application/wasm','.webp':'image/webp','.bin':'application/octet-stream'};
const server=createServer((req,res)=>{try {const name=decodeURIComponent(new URL(req.url,'http://127.0.0.1').pathname);if(name==='/qa-blank'){res.setHeader('content-type','text/html');return res.end('<title>QA legacy fixture only</title>')}
 let file=resolve(root,'.'+name);if(!file.startsWith(root+sep)&&file!==root){res.statusCode=404;return res.end()}if(existsSync(file)&&statSync(file).isDirectory())file=join(file,'index.html');
 if(!existsSync(file)){res.statusCode=404;return res.end()}res.setHeader('content-type',mime[extname(file)]||'application/octet-stream');createReadStream(file).pipe(res);
 }catch(e){res.statusCode=500;res.end(String(e))}});
const scenarios=[
 {id:'veche',style:'jade',lang:'ru',climate:'temperate',points:[[44.10,56.26],[43.8,56.24],[44.13,56.4]],size:[1440,900]},
 {id:'north',style:'north',lang:'en',climate:'cold',points:[[10.65,63.41],[10.65,63.25],[13.9,64.16]],size:[1440,900]},
 {id:'nile',style:'nile',lang:'ru',climate:'dry-hot',points:[[31.43,27.3],[31.45,27.32],[31.46,27.35]],size:[1440,900]},
 {id:'mekong',style:'veche',lang:'en',climate:'humid-hot',points:[[104.82,11.68],[104.82,11.7],[104.7,11.7],[104.55,11.8]],size:[390,844],touch:true}
];
const selected=scenarios.filter(x=>!process.env.PILOT||process.env.PILOT.split(',').includes(x.id));
await fs.mkdir(out,{recursive:true});await new Promise((ok,fail)=>{server.once('error',fail);server.listen(port,'127.0.0.1',ok)});
let browser;
try{
 browser=await chromium.launch({executablePath:process.env.EDGE_EXE||'C:/Program Files (x86)/Microsoft/EdgeCore/159.0.4402.78/msedge.exe',headless:true,args:['--enable-unsafe-webgpu','--enable-gpu','--ignore-gpu-blocklist','--mute-audio']});
 const report={browser:browser.version(),build:process.env.QA_SHA||null,legacyHash,cases:[]},url='http://127.0.0.1:'+port+'/';
 const write=()=>fs.writeFile(join(out,'report'+(process.env.PILOT?'-'+process.env.PILOT:'')+'.json'),JSON.stringify(report,null,2));
 for(const test of selected){
 const r={...test,checks:[],errors:[],localErrors:[]};report.cases.push(r);
 const c=await browser.newContext({viewport:{width:test.size[0],height:test.size[1]},locale:test.lang,hasTouch:!!test.touch,deviceScaleFactor:1,acceptDownloads:true,reducedMotion:'reduce'}),p=await c.newPage();
 const shot=async label=>{await p.waitForTimeout(1400);await p.screenshot({path:join(out,test.id+'-'+label+'.png')})};
 const wait=async(fn,ms=30000)=>{const end=Date.now()+ms;while(Date.now()<end){const v=await fn();if(v)return v;await p.waitForTimeout(900)}return null};
 const check=(name,value)=>{r.checks.push({name,pass:!!value});console.log(test.id,name,!!value);return !!value};
 const read=()=>p.evaluate(async()=>{const dbNames=(await indexedDB.databases()).map(x=>x.name);async function get(name){if(!dbNames.includes(name))return null;return new Promise((ok,fail)=>{const a=indexedDB.open(name);a.onerror=fail;a.onsuccess=()=>{const db=a.result,q=db.transaction('save','readonly').objectStore('save').get('current');q.onerror=fail;q.onsuccess=()=>{ok(q.result);db.close()}}})}
 return {save:await get('rebirth-independent-v5'),legacy:await get('rebirth'),localLegacy:localStorage.getItem('rebirth.save')}});
 const snap=s=>{const pid=s.world.playerSettlementId,t=s.world.settlements[pid],stock={};
 for(const batches of Object.values(s.sim.ledger.owners))for(const b of batches)stock[b.itemId]=(stock[b.itemId]||0)+b.q;
 return {city:s.city,culture:t.cultureId,owner:t.ownerId,grant:s.world.money.balances[pid+'/trade'],factions:Object.keys(s.world.factions).length,towns:Object.keys(s.world.settlements).length,biome:s.sim.body.weather?.site,
 minutes:s.sim.gameMinutes,households:Object.values(s.sim.body.households).map(h=>({id:h.id,home:h.home,shelter:h.shelter})),buildings:Object.values(s.sim.body.buildings).map(b=>({id:b.id,template:b.template,state:b.state,paid:b.paid,styleId:b.styleId,materialProfileId:b.materialProfileId,lot:b.lot})),
 stock,roadNodes:Object.values(s.sim.body.roads.nodes),roadHousing:s.roadHouses??[],roads:Object.values(s.sim.body.roads.edges).map(e=>({a:e.a,b:e.b,kind:e.kind,length:e.length,labor:e.labor,done:e.done})),details:Object.keys(s.sim.details||{}).length}};
 const by=(ru,en)=>p.getByRole('button',{name:test.lang==='ru'?ru:en,exact:true});
 p.on('pageerror',e=>r.errors.push(String(e)));p.on('console',m=>{if(/WGSL error|WebGPU error|invalid ShaderModule|device lost|sim worker:|GPUValidationError/i.test(m.text()))r.errors.push(m.text())});
 p.on('response',m=>{if(m.url().startsWith(url)&&m.status()>=400)r.localErrors.push([m.status(),m.url().split('?')[0]])});
 try{
 await p.goto(url+'qa-blank');await p.evaluate(async fixture=>{await new Promise((ok,fail)=>{const a=indexedDB.open('rebirth',1);a.onerror=fail;a.onupgradeneeded=()=>a.result.createObjectStore('save');a.onsuccess=()=>{const db=a.result,tx=db.transaction('save','readwrite');tx.objectStore('save').put(fixture,'current');tx.oncomplete=()=>{db.close();ok()};tx.onerror=fail}});localStorage.setItem('rebirth.save','isolated legacy sentinel')},legacy);
 await p.goto(url+'?lang='+test.lang);await p.locator('#map canvas').waitFor({timeout:60000});
 const welcome=p.locator('dialog.welcome-dialog[open]');await welcome.waitFor({timeout:60000});
 const choose=by('Выбрать место','Choose a site').first();await choose.click();await welcome.waitFor({state:'hidden',timeout:15000});
 await p.locator('.independent-start').waitFor({timeout:60000});
 check('no political markers or selector',await p.locator('.realm-name,.rv-picker-trigger,.political-drape').count()===0);await shot('neutral-globe');
 const cityName='M2 '+test.id;
 const found=by('Основать','Found');
 let first=null;
 for(const point of test.points){
 const block=p.locator('.independent-start');await block.locator('summary').click();await block.locator('input').nth(0).fill(String(point[1]));await block.locator('input').nth(1).fill(String(point[0]));await block.getByRole('button',{name:test.lang==='ru'?'Проверить участок':'Check site',exact:true}).click();
 await p.locator('.found-form .rv-charter').waitFor({timeout:30000});const select=p.locator('.independent-style select');check('19 architecture styles',await select.locator('option').count()===20);await select.selectOption('culture.'+test.style);await p.locator('.found-form input[maxlength]').fill(cityName);await p.waitForTimeout(1500);
 const preview=await p.locator('.found-form .rv-charter').innerText();r.attempts??=[];r.attempts.push({point,preview});
 if(!await wait(async()=>await found.isEnabled().catch(()=>false),8000))continue;
 await shot('charter');await found.click();
 if(!await wait(async()=>await p.locator('.found-form').isHidden(),80000)){r.attempts.at(-1).rejection=await p.locator('.found-form').innerText();continue;}
 first=(await read()).save;if(first){r.point=point;break}
 }
 assert.ok(first,'No actual founded world');
 await p.getByText(cityName,{exact:true}).first().waitFor({timeout:60000});
 const pause=by('Пауза','Pause');await pause.click();await p.waitForTimeout(1100);
 const firstRead=await read();r.founded=snap(firstRead.save);
 check('isolated old save exact',sha(firstRead.legacy)===legacyHash&&firstRead.localLegacy==='isolated legacy sentinel');
 check('independent game grants 100 thaler and exact selected style',r.founded.grant===10000&&r.founded.owner===null&&r.founded.factions===0&&r.founded.culture==='culture.'+test.style);
 await shot('initial');
 await p.keyboard.press('3'); // ordinary user speed selection; every tick is the real simulation
 const settled=await wait(async()=>{const v=(await read()).save;if(v&&Object.values(v.sim.body.households).some(h=>h.shelter?.styleId))return v},100000);
 if(!settled)throw Error('No paid styled camp after 100 real seconds');
 await pause.click();await p.waitForTimeout(1000);
 r.camp=snap((await read()).save);const styles=r.camp.households.filter(h=>h.shelter?.styleId);
 check('actual paid camp and surveyed climate',styles.length&&styles.every(h=>h.shelter.styleId.includes('/'+test.climate+'/')&&h.shelter.styleId.includes('/'+test.style+'/')));
 const cost={timber:['raw.logs','mat.planks'],stone:['raw.stone']},foundQuantity={'raw.logs':100000,'mat.planks':12000,'raw.stone':12000};
 const materials=new Set(styles.map(h=>h.shelter.materialProfileId));r.paidMaterialDelta=Object.fromEntries([...materials].map(material=>[material,(cost[material]||[]).map(id=>[id,foundQuantity[id]-(r.camp.stock[id]||0)])]));
 check('structural material actually debited',[...materials].every(material=>(r.paidMaterialDelta[material]||[]).some(([id,q])=>q>0)));
 // The player-facing map controls move only the camera; all displayed buildings originate from the normal worker.
 await shot('camp-overview');const zoom=by('Приблизить','Zoom in');if(await zoom.count()){for(let i=0;i<5;i++){await zoom.click();await p.waitForTimeout(650)}}
 await shot('camp-close');
 const canvas=p.locator('#map canvas');
 const b=await canvas.boundingBox();
 const focusMap=async()=>{await p.evaluate(()=>document.activeElement?.blur());};
 if(process.env.BUILD_PILOTS==="1"){
   // Normal road tool with automatic houses; center is the founding camp marker.
   const zoomOut=by('Отдалить','Zoom out');for(let i=0;i<(test.touch?3:2);i++){await zoomOut.click();await p.waitForTimeout(600)}
   const tutorial=p.getByText(test.lang==='ru'?'Пропустить обучение':'Skip guide',{exact:true});if(await tutorial.count())await tutorial.first().click();
   await focusMap();
   if(test.touch){
     // The left HUD covers the map centre. Pan the actual camp into the clear column before drawing a connected road.
     await p.keyboard.press('Escape');const cdp=await c.newCDPSession(p),x=b.x+b.width*.68,y=b.y+b.height*.57;
     await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]});
     for(let i=1;i<=12;i++){await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:x+i*b.width*.30/12,y}]});await p.waitForTimeout(40)}
     await p.waitForTimeout(350);await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await cdp.detach();await p.waitForTimeout(1000);await shot('camp-panned');
   }
   await p.keyboard.press('F1');await p.keyboard.press('q');await p.waitForTimeout(500);
   const auto=p.getByRole('radio').filter({hasText:test.lang==='ru'?'С домами':'With houses'});if(await auto.count()){await auto.click();r.autoHousing=await auto.getAttribute('aria-checked')==='true';}
   const x=b.x+b.width*(test.touch?.80:.50),y=b.y+b.height*.51,length=test.touch?90:235;
   for(const [dx,dy] of (test.touch?[[0,90],[0,-90],[-45,70],[-45,-70]]:[[length,0],[0,length*.7],[-length,0],[0,-length*.7]])){
     if(test.touch){await p.touchscreen.tap(x,y);await p.touchscreen.tap(x+dx,y+dy);}else{await p.mouse.move(x,y);await p.mouse.down();await p.mouse.move(x+dx,y+dy,{steps:10});await p.mouse.up();}
     if(await wait(async()=>Object.keys((await read()).save.sim.body.roads.edges).length,10000)){r.roadScreen={x,y,dx,dy};break;}
   }
   await p.keyboard.press('Escape');
   r.roadOrder=snap((await read()).save);if(!r.roadOrder.roads.length)r.roadErrors=await p.locator('.road-msg').allTextContents();check('placed actual road through UI',r.roadOrder.roads.length>0);
   if(r.roadOrder.roads.length){
     await focusMap();await p.keyboard.press('3');
     if(!await wait(async()=>Object.values((await read()).save.sim.body.roads.edges).some(e=>e.done>=e.labor),35000))throw Error('The placed road remains unfinished; check that it connects to the camp.');
     await pause.click();await p.waitForTimeout(1000);
     if(!Object.values((await read()).save.sim.body.buildings).some(x=>x.template?.startsWith('izba'))){
       await focusMap();await p.keyboard.press('F2');await p.keyboard.press('q');await p.waitForTimeout(700);
       const {x,y,dx,dy}=r.roadScreen,len=Math.hypot(dx,dy);
       for(const side of [1,-1]){
        for(const offset of [28,48,70]){
         const hx=x+dx*.5-dy/len*offset*side,hy=y+dy*.5+dx/len*offset*side;
         if(test.touch)await p.touchscreen.tap(hx,hy);else await p.mouse.click(hx,hy);
         await p.keyboard.press('Enter');
         if(await wait(async()=>Object.keys((await read()).save.sim.body.buildings).length,3000))break;
         (r.houseReasons??=[]).push(await p.locator('.road-msg').allTextContents());
        }
        if(Object.keys((await read()).save.sim.body.buildings).length)break;
       }
       await p.keyboard.press('Escape');
     }
     r.houseOrder=snap((await read()).save);
     await focusMap();await p.keyboard.press('3');await wait(async()=>Object.values((await read()).save.sim.body.buildings).some(x=>x.paid&&x.styleId?.includes('/dwelling/')),35000);
     if(process.env.COMPLETE_HOMES==="1")await wait(async()=>Object.values((await read()).save.sim.body.buildings).some(x=>x.state==="active"&&x.styleId?.includes("/dwelling/")),90000);
     await pause.click();await p.waitForTimeout(1200);r.construction=snap((await read()).save);
     check('actual house material paid',r.construction.buildings.some(x=>x.paid&&x.styleId?.includes('/dwelling/')&&x.styleId.includes('/'+test.climate+'/')));
     if(process.env.COMPLETE_HOMES==="1")check("house completed under normal clock",r.construction.buildings.some(x=>x.state==="active"&&x.styleId?.includes("/dwelling/")));
     await shot('construction');
     if(process.env.COMPLETE_HOMES==="1"){
       const home=r.construction.buildings.find(x=>x.state==="active"&&x.styleId?.includes('/dwelling/'));
       if(home){
         const {x,y,dx,dy}=r.roadScreen,edge=r.roadOrder.roads[0],nodes=r.roadOrder.roadNodes,
         a=nodes.find(n=>n.id===edge.a),b=nodes.find(n=>n.id===edge.b),mpp=Math.max(.04,Math.hypot(b.x-a.x,b.y-a.y)/Math.hypot(dx,dy));
         const hx=Math.max(45,Math.min(test.size[0]-45,x+home.lot.cx/mpp)),hy=Math.max(125,Math.min(test.size[1]-160,y-home.lot.cy/mpp));
         await focusMap();await p.mouse.move(hx,hy);await p.mouse.down();await p.mouse.move(x,y,{steps:10});await p.mouse.up();await p.waitForTimeout(900);
         await zoom.click();await p.waitForTimeout(650);
         await focusMap();for(let i=0;i<5;i++){await p.keyboard.press('Shift+ArrowUp');await p.waitForTimeout(260)}
         await shot('completed-dwelling');
         for(const offset of [[0,0],[0,-25],[0,25],[20,0],[-20,0]]){
           if(test.touch)await p.touchscreen.tap(x+offset[0],y+offset[1]);else await p.mouse.click(x+offset[0],y+offset[1]);
           const panel=p.locator('.rs-panel.inspector');if(await panel.count()){const caption=await panel.innerText();r.completedInspector=caption;if(caption.includes(test.lang==='ru'?'Климат':'Climate')){await shot('completed-inspector');break}}
         }
         await p.keyboard.press('Escape');
       }
     }else for(let i=0;i<(test.touch?3:2);i++){await zoom.click();await p.waitForTimeout(500)}
   }
 }
 await focusMap();for(let i=0;i<5;i++){await p.keyboard.press('Shift+ArrowUp');await p.waitForTimeout(250)}
 await shot('camp-perspective');
 const supplies=p.locator('.topbar .rv-ledger');if(await supplies.count()){const trigger=supplies.locator('.rv-all'),book=p.locator('.rv-stockbook');if(await book.isVisible()){await book.locator('.rv-detail-close').click();await book.waitFor({state:'detached'})}if(test.touch)await trigger.tap();else await trigger.click();await book.waitFor();const summaryBox=await trigger.boundingBox(),bookBox=await book.boundingBox();r.supplyGeometry={summary:summaryBox,book:bookBox};check("supply popup fits the viewport",bookBox&&bookBox.x>=0&&bookBox.y>=0&&bookBox.x+bookBox.width<=test.size[0]+1&&bookBox.y+bookBox.height<=test.size[1]+1);r.supplies=await book.innerText();await shot('supplies');if(test.touch)await book.locator('.rv-detail-close').tap();else await book.locator('.rv-detail-close').click();await book.waitFor({state:'detached'});check('supply popup closes normally',await book.count()===0)}
 const town=p.locator('button[aria-controls="town-panel"]');const townBtn=await town.count()?town.first():by('Город','Town').first();if(await townBtn.count()){await townBtn.click();const places=p.getByRole('tab',{name:test.lang==='ru'?'Места':'Places',exact:true});if(await places.count())await places.click();const section=p.getByRole('region',{name:test.lang==='ru'?'Соседние поселения':'Neighboring settlements'});check('real neighboring settlements list',await section.count()===1);check('no diplomacy or realm atlas',await p.getByText(/Realm and treaties|Держава и договоры|Realm atlas|Атлас держав/).count()===0);await shot('neighbors')}
 await p.keyboard.press('Escape');await focusMap();await p.keyboard.press('n');const era=p.locator('.tech-screen');if(await era.count()||await wait(()=>era.count(),6000)){r.eras=await era.locator('.tr-eras .tr-era').allTextContents();check('five actual era tabs',r.eras.length===5);await shot('eras')}
 await p.keyboard.press('Escape');
 await p.reload();await p.getByText(cityName,{exact:true}).first().waitFor({timeout:60000});await p.waitForTimeout(1200);
 const reload=await read();r.reload=snap(reload.save);
 const beforeReload=r.construction||r.camp, campBefore=beforeReload.households.filter(h=>h.shelter?.styleId);
 check('style and owner survive reload',r.reload.grant===10000&&r.reload.owner===beforeReload.owner&&campBefore.every(h=>r.reload.households.some(x=>x.id===h.id&&x.shelter?.styleId===h.shelter.styleId&&x.shelter?.materialProfileId===h.shelter.materialProfileId))&&beforeReload.buildings.filter(b=>b.styleId).every(b=>r.reload.buildings.some(x=>x.id===b.id&&x.styleId===b.styleId&&x.materialProfileId===b.materialProfileId)));
 check('legacy still unchanged after reload',sha(reload.legacy)===legacyHash&&reload.localLegacy==='isolated legacy sentinel');
 await shot('reload');check('no browser/WebGPU/local HTTP failures',!r.errors.length&&!r.localErrors.length);
 }catch(e){r.failure=String(e);console.error(test.id,r.failure);await p.screenshot({path:join(out,test.id+'-failure.png')}).catch(()=>{});r.current=await read().then(x=>x.save?snap(x.save):null).catch(()=>null)}
 finally{await write();await c.close()}
 }
 console.log(JSON.stringify(report.cases.map(({id,point,checks,errors,localErrors,failure,camp,paidMaterialDelta})=>({id,point,checks,errors,localErrors,failure,biome:camp?.biome,styles:camp?.households?.map(x=>x.shelter?.styleId),paidMaterialDelta}))));
 if(report.cases.some(x=>x.failure||x.checks.some(c=>!c.pass)))process.exitCode=1;
}finally{await browser?.close();await new Promise(ok=>server.close(ok))}
