// Real game entry, worker and V5 save in disposable browser storage. No replacement UI/stock adapters.
import {createRequire} from "node:module";
import {createServer} from "vite";
import {mkdir,writeFile,realpath} from "node:fs/promises";
import {join,resolve} from "node:path";
import assert from "node:assert/strict";
const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE||"playwright-core");
const port=Number(process.env.QA_PORT||5659),url="http://127.0.0.1:"+port;
const phase=process.argv[2]||"after", out=resolve(process.env.EVIDENCE_DIR||"perf/bench/ui/out/resource-ledger"), root=process.cwd();
await mkdir(out,{recursive:true});
const server=await createServer({cacheDir:join(out,"vite-cache"),server:{host:"127.0.0.1",port,strictPort:true,fs:{allow:[root,await realpath("node_modules")]}},logLevel:"error"});
await server.listen();let browser;
try{
 browser=await chromium.launch({channel:"msedge",executablePath:process.env.QA_BROWSER,headless:true,args:["--enable-unsafe-webgpu","--ignore-gpu-blocklist","--enable-gpu","--mute-audio"]});
 const report=[];
 for(const [lang,w,h] of [["ru",1440,900],["en",390,844],["ru",800,450]]){
 const c=await browser.newContext({viewport:{width:w,height:h},locale:lang,reducedMotion:"reduce"}),p=await c.newPage(),errors=[];
 p.on("pageerror",e=>errors.push(String(e)));
 await p.addInitScript(l=>{localStorage.setItem("rebirth.welcome.seen","1");localStorage.setItem("rebirth.lang",l)},lang);
 await p.goto(url);await p.waitForFunction(()=>window.simClient?.loaded.value,null,{timeout:90000});
 await p.evaluate(async()=>{
 const [{createResourceGame,packResourceGame,initialResourceWorld},{idbStorageV5}]=await Promise.all([import("/src/sim/resourceRuntime.ts"),import("/src/sim/idbStorage.ts")]);
 const lngLat=[31.2456,-20.41190784910674],r=createResourceGame({name:"Berezovo",lngLat,canonVersion:initialResourceWorld().canonVersion,factionId:"faction.hills",clientNonce:"ledger-qa"},Date.now(),{lngLat,dry:true,buildable:true});if(!r.ok)throw Error(r.reason);
 await idbStorageV5().put(packResourceGame(r.runtime));
 });
 await p.reload();const ledger=p.locator(".topbar .rv-summary"),trigger=ledger.locator(":scope > summary");await trigger.waitFor({timeout:90000});
 await p.evaluate(()=>window.simClient.setSpeed(0));await p.evaluate(()=>document.fonts.ready);
 await p.waitForFunction(()=>document.querySelector(".rv-summary > summary")?.innerText.match(/талер|thaler/));
 const shot=k=>p.screenshot({path:join(out,[phase,lang,w,k].join("-")+".png")});
 await shot("hud");await trigger.click();const book=ledger.locator(".rv-book");await book.locator("details").first().locator("summary").click();
 const last=book.locator("details").last();await last.locator("summary").click();
 await book.evaluate(el=>el.scrollTop=0);await shot("stores");
 const state=await book.evaluate(el=>({visible:el.getBoundingClientRect().toJSON(),scrollable:el.scrollHeight-el.clientHeight,overflow:el.scrollWidth-el.clientWidth,text:el.innerText}));
 console.log(lang,w,JSON.stringify(state).slice(0,320),errors);
 if(phase==="after"){assert.ok(state.visible.left>=0 && state.visible.right<=w+1 && state.visible.bottom<=h+1);assert.ok(state.overflow<=1);}
 await book.evaluate(el=>el.scrollTop=el.scrollHeight);assert.ok(await book.evaluate(el=>el.scrollTop+el.clientHeight>=el.scrollHeight-2));await shot("storage");
 await trigger.click();await book.waitFor({state:"detached"});
 if(phase==="after"){
   const food=lang==="ru"?"Зерно":"Grain", quality=lang==="ru"?"обычное":"normal";
   assert.ok(state.text.includes(food)&&state.text.includes(quality),"real worker stock and quality are visible");
   await trigger.focus();await p.keyboard.press("Enter");await book.waitFor({state:"visible"});await p.keyboard.press("Escape");await book.waitFor({state:"detached"});
   assert.ok(await trigger.evaluate(e=>document.activeElement===e));

 }

 assert.deepEqual(errors,[]);report.push({lang,w,h,...state});await c.close();
 }
 await writeFile(join(out,phase+".json"),JSON.stringify(report,null,2));
}finally{await browser?.close();await server.close()}