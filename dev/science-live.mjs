import {createServer} from 'node:http';
import fs from 'node:fs'; import path from 'node:path'; import {createRequire} from 'node:module'; import assert from 'node:assert/strict';
const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE||'playwright-core');
const dirs={main:path.resolve(process.env.MAIN_DIST||'../Rebirth-science-ref/dist'),before:path.resolve(process.env.BEFORE_DIST||'.capture/before'),fixed:path.resolve('dist')},out=path.resolve('.capture/science-evidence');fs.mkdirSync(out,{recursive:true});
const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.png':'image/png','.jpg':'image/jpeg','.svg':'image/svg+xml','.woff2':'font/woff2'};
const server=createServer((req,res)=>{const [key,...parts]=decodeURIComponent(new URL(req.url,'http://localhost').pathname).slice(1).split('/');if(!dirs[key])return res.end('seed');const file=path.resolve(dirs[key],parts.join('/')||'index.html');if(!file.startsWith(dirs[key]+path.sep)||!fs.existsSync(file)){res.writeHead(404);return res.end()}res.setHeader('content-type',mime[path.extname(file)]||'application/octet-stream');fs.createReadStream(file).pipe(res)});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const url='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch({...(process.env.EDGE_EXE?{executablePath:process.env.EDGE_EXE}:{channel:'msedge'}),headless:true,args:['--enable-unsafe-webgpu','--enable-gpu','--ignore-gpu-blocklist','--mute-audio']});
const errors=[];const test=async(mode,lang)=>{
 const key=mode==='late'?'fixed':mode;
 const ctx=await browser.newContext({locale:lang,viewport:{width:1440,height:900},reducedMotion:'reduce'}),p=await ctx.newPage();p.on('pageerror',e=>errors.push(String(e)));
 p.setDefaultTimeout(20000);
 try{
 const fixture=JSON.parse(fs.readFileSync('.capture/v'+(mode==='late'?'5-late':key==='main'?4:5)+'.json','utf8'));await p.goto(url+'/seed');
 await p.evaluate(async({fixture,lang,key})=>{localStorage.setItem('rebirth.welcome.seen','1');localStorage.setItem('rebirth.lang',lang);(fixture.sim.body||fixture.sim).realTime=Date.now();await new Promise((ok,fail)=>{const req=indexedDB.open(key==='main'?'rebirth':'rebirth-res-v5',1);req.onupgradeneeded=()=>req.result.createObjectStore('save');req.onerror=fail;req.onsuccess=()=>{const db=req.result,tx=db.transaction('save','readwrite');tx.objectStore('save').put(fixture,'current');tx.oncomplete=()=>{db.close();ok()};tx.onerror=fail}})}, {fixture,lang,key});
 await p.goto(url+'/'+key+'/?lang='+lang);const open=p.locator('.tb-research');await open.waitFor({timeout:60000});
 const skip=p.getByText(lang==='ru'?'Пропустить обучение':'Skip tutorial',{exact:true});if(await skip.count())await skip.first().click({timeout:2000}).catch(()=>{});
 if(key==='fixed' && lang==='ru')await p.keyboard.press('3');await open.click();const panel=p.locator('.tech-screen');await panel.waitFor();await p.evaluate(()=>document.fonts.ready);
 const shot=async n=>{await p.waitForTimeout(300);await p.screenshot({path:path.join(out,n+'.png')})};
 if(key==='before'){await panel.locator('.rv-book ul li').first().waitFor();await shot('02-before');return}
 const row=name=>panel.locator('.tl-row').filter({has:panel.page().locator('.tl-name',{hasText:name})}).first();
 if(mode==='late'){
   await panel.locator('.tr-era.sel').filter({hasText:'Town'}).waitFor();
   await row('Engineering').click();await panel.locator('.tl-row.tl-done').filter({hasText:'Engineering'}).waitFor({timeout:60000});
   assert.match(await panel.locator('.tl-facts').innerText(),/Researched/);
   await shot('07-engineering-done-en');
   await p.keyboard.press('p');await p.waitForTimeout(1000);await p.reload();await open.click();
   await panel.locator('.tl-row.tl-done').filter({hasText:'Engineering'}).waitFor();
   console.log('PERSISTED late Engineering');return
 }
 const name=lang==='ru'?'Плотницкое дело':'Carpentry';await row(name).click();await shot(key==='main'?'01-main':'03-fixed-'+lang);
 if(key==='main')return;
 const eras=panel.locator('.tr-era');assert.equal(await eras.count(),5);await eras.nth(4).click();assert.equal(await panel.locator('.tl-row').count(),0);assert.match(await panel.locator('.tl-cond').innerText(),/95/);await eras.nth(2).click();await panel.locator('.tl-row').first().click();assert.match(await panel.locator('.tl-facts').innerText(),/Городское ремесло|Town craft/);assert.equal(await panel.locator('.tl-actions button').count(),0);await shot('04-engineering-'+lang);await eras.first().click();
 const filters=panel.locator('.tr-f');await filters.nth(2).click();assert.equal(await panel.locator('.tl-row.tl-available').count(),0);await filters.nth(1).click();await row(name).click();
 const primary=panel.locator('.tl-actions button').first();await primary.click();await panel.locator('.tf-name').filter({hasText:name}).waitFor();await row(lang==='ru'?'Хранение запасов':'Storing supplies').click();await panel.locator('.tl-actions button').first().click();await panel.locator('.tf-note').waitFor();
 if(lang==='en'){await panel.locator('.tf-note .icon-btn').click();await panel.locator('.tf-note').waitFor({state:'hidden'});await panel.locator('.tf-cancel').click();await panel.locator('.tf-idle').waitFor();await p.setViewportSize({width:390,height:844});await row(name).click();await shot('05-mobile-en');return}
 if(process.env.QUICK==='1')return;console.log('WAIT normal-speed completion', await panel.locator('.tf-name').innerText(), new Date().toISOString());
 await panel.locator('.tf-name').filter({hasText:'Хранение запасов'}).waitFor({timeout:330000});await filters.nth(3).click();await row(name).click();await shot('06-completed');await p.keyboard.press('p');await p.waitForTimeout(1000);await p.reload();await open.click();await filters.nth(3).click();await row(name).waitFor();console.log('PERSISTED',name);
 }catch(e){console.log('FAILED',key,lang,e.message,(await p.locator('body').innerText()).slice(0,1800),errors.slice(-4));throw e}finally{await ctx.close()}
};
try {for(const [key,lang] of (process.argv.slice(2).length?process.argv.slice(2):['main:ru','before:ru','fixed:en','late:en','fixed:ru']).map(s=>s.split(':'))){await test(key,lang);console.log('PASS',key,lang)}assert.deepEqual(errors,[])}finally{await browser.close();server.close()}
