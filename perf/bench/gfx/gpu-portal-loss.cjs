// Actual CrazyGames adapter in a disposable local SDK mock. No external API or ad.
const {chromium}=require('playwright-core'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const out=path.resolve(process.argv[2]),fixture=JSON.parse(fs.readFileSync(process.env.QA_FIXTURE,'utf8'));
(async()=>{const {createServer}=await import('vite');const s=await createServer({mode:'crazygames-full',server:{host:'127.0.0.1',port:0,strictPort:false},logLevel:'error'});await s.listen();let b;try{
 const base='http://127.0.0.1:'+s.httpServer.address().port;
 b=await chromium.launch({executablePath:process.env.QA_CHROMIUM,headless:true,args:['--enable-unsafe-webgpu','--ignore-gpu-blocklist','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--enable-features=Vulkan','--use-vulkan=swiftshader','--disable-vulkan-surface','--mute-audio']});
 const c=await b.newContext({viewport:{width:512,height:288}}); const p=await c.newPage(),errors=[];p.on('pageerror',e=>errors.push(String(e)));
 await c.route('**/*',r=>new URL(r.request().url()).origin===base?r.continue():r.abort());await c.route(base+'/qa-blank',r=>r.fulfill({contentType:'text/html',body:'<title>QA only</title>'}));
 await p.addInitScript(()=>{
  for(const [k,v] of Object.entries({'rebirth.lang':'en','rebirth.shadows':'off','rebirth.antialias':'1','rebirth.renderScale':'0.75','rebirth.forest3d':'0'}))localStorage.setItem(k,v);
  window.__events=[];const ev=name=>()=>window.__events.push(name);const data={getItem:k=>localStorage.getItem('mock/sdk/'+k),setItem:(k,v)=>localStorage.setItem('mock/sdk/'+k,v),removeItem:k=>localStorage.removeItem('mock/sdk/'+k)};
  window.CrazyGames={SDK:{init:async()=>{},environment:'local',data,user:{systemInfo:{locale:'en-US'}},game:{settings:{muteAudio:false},addSettingsChangeListener:()=>{},loadingStart:ev('loadingStart'),loadingStop:ev('loadingStop'),gameplayStart:ev('gameplayStart'),gameplayStop:ev('gameplayStop'),happytime:ev('happytime')},ad:{requestAd:(_type,cb)=>{window.__ad=cb;cb.adStarted?.();}}}};
 });
 await p.goto(base+'/qa-blank');await p.evaluate(async fixture=>{const data=CrazyGames.SDK.data,{crazyGamesStorageV5}=await import('/src/platform/crazygamesStorage.ts');data.setItem('rebirth.town','QA legacy V4');data.setItem('rebirth.town.v5','QA archived V5');await crazyGamesStorageV5(data).put(fixture);},fixture);
 await p.goto(base+'/');await p.waitForFunction(()=>window.__engine?.engine&&simClient?.loaded.value&&simClient.city.value?.name==='Five Eras - Independent Settlement',null,{timeout:90000}); await p.evaluate(()=>simClient.setSpeed(4));let start=await p.evaluate(()=>simClient.state.value.gameMinutes);
 await p.waitForFunction(start=>simClient.state.value.gameMinutes>start,start,{timeout:30000});
 const state=()=>p.evaluate(async()=>({minute:simClient.state.value.gameMinutes,speed:simClient.speed.value,clock:simClient.gameNow(),soundPaused:(await import('/src/ui/sound.ts')).soundPaused.value,events:[...window.__events]}));
 const pre=await state();await p.evaluate(async()=>{const {platform}=await import('/src/platform/index.ts');if(!platform.rewarded)throw Error('Missing local ad adapter');window.__reward=platform.rewarded();});await p.waitForFunction(()=>window.__ad&&simClient.speed.value===0);const ad=await state();
 await p.evaluate(()=>__engine.engine.device.destroy());const dialog=p.getByRole('dialog',{name:'Graphics device lost'});await dialog.waitFor({timeout:30000});await p.waitForTimeout(600);const lost=await state();
 await p.evaluate(async()=>{window.__ad.adFinished();await window.__reward;});await p.waitForTimeout(3000);const late=await state();
 assert.equal(late.speed,0);assert.equal(late.minute,lost.minute);assert.ok(Math.abs(late.clock-lost.clock)<1e-6);assert.equal(late.soundPaused,true);assert.equal(late.events.at(-1),'gameplayStop');
 const archived=await p.evaluate(()=>['rebirth.town','rebirth.town.v5'].map(k=>CrazyGames.SDK.data.getItem(k)));assert.deepEqual(archived,['QA legacy V4','QA archived V5']);await p.screenshot({path:out+'.png'});
 const button=dialog.getByRole('button',{name:'Reload game'});await button.focus();await Promise.all([p.waitForEvent('framenavigated'),p.keyboard.press('Enter')]);await p.waitForFunction(()=>window.__engine?.engine&&simClient?.loaded.value&&simClient.city.value?.name==='Five Eras - Independent Settlement',null,{timeout:90000});assert.equal(await p.locator('.engine-recovery').count(),0);const restored=await state();assert.ok(restored.minute>=lost.minute);
 const again=await p.evaluate(()=>['rebirth.town','rebirth.town.v5'].map(k=>CrazyGames.SDK.data.getItem(k)));assert.deepEqual(again,archived);assert.deepEqual(errors,[]);
 const rows={pre,ad,lost,late,restored,archived,errors};fs.writeFileSync(out+'.json',JSON.stringify(rows,null,2));console.log(JSON.stringify(rows));
}finally{await b?.close();await s.close();}})().catch(e=>{console.error(e);process.exitCode=1;});
