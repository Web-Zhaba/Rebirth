// Node 24 + Edge, isolated component fixture with real domain pricing. No persistent user profile.
import {createServer} from "vite";
import {createRequire} from "node:module";
import {mkdir,realpath,writeFile} from "node:fs/promises";
import {resolve,join} from "node:path";
import assert from "node:assert/strict";
const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE||"playwright-core");
const root=process.cwd(),dep=process.env.QA_DOMAIN_ROOT?resolve(process.env.QA_DOMAIN_ROOT):null,out=resolve(process.env.EVIDENCE_DIR||"perf/bench/ui/out/market-hardening"),baseline=process.env.QA_BASELINE==="1";
await mkdir(out,{recursive:true});
const port=5572,server=await createServer({root,cacheDir:join(out,"cache"),server:{host:"127.0.0.1",port,strictPort:true,fs:{allow:[root,...(dep?[dep]:[]),await realpath(join(root,"node_modules"))]},watch:{ignored:["**/perf/bench/ui/out/**"]}},logLevel:"error"});
await server.listen();let browser;
try{
 browser=await chromium.launch({channel:"msedge",headless:true,args:["--disable-gpu","--mute-audio"]});
 const report={baseline,browser:browser.version(),actualEntryProjection:!!dep,cases:[]};
 for(const [lang,width,height] of [["ru",1440,900],["en",390,844]]){
 const c=await browser.newContext({viewport:{width,height},locale:lang,reducedMotion:"reduce"}),p=await c.newPage(),errors=[];
 p.on("pageerror",e=>errors.push(String(e)));
 await p.goto("http://127.0.0.1:"+port+"/dev/resource-ui-hardening.html?lang="+lang+(dep?"&techSource="+encodeURIComponent("/@fs/"+dep.replaceAll("\\","/")+"/src/sim/resourceCommandWork.ts"):""));await p.waitForFunction(()=>window.qa);
 const by=(ru,en)=>p.getByRole("button",{name:lang==="ru"?ru:en,exact:true});
 const open=p.locator("#open-market"),dialog=p.locator(".mk-market"),inside=()=>p.evaluate(()=>!!document.activeElement?.closest(".mk-market"));
 const focus=()=>p.evaluate(()=>({id:document.activeElement?.id,tag:document.activeElement?.tagName,label:document.activeElement?.getAttribute("aria-label")||document.activeElement?.textContent?.trim().slice(0,40),inside:!!document.activeElement?.closest(".mk-market")}));
 await open.click();await dialog.waitFor();
 const initial=await focus(),seq=[];for(const key of ["Tab","Shift+Tab"]){for(let i=0;i<12;i++){await p.keyboard.press(key);seq.push({key,...await focus()})}}
 const leak=seq.filter(e=>!e.inside);
 await p.screenshot({path:join(out,lang+"-focus-"+(baseline?"before":"after")+".png")});
 await p.keyboard.press("Escape");await dialog.waitFor({state:"hidden"});const restored=await focus();
 await open.click();const partner=await p.evaluate(()=>window.qa.partner);
 await dialog.locator(".rv-book > label select").selectOption(partner);const cargo=dialog.locator(".rv-order fieldset select").first();
 await cargo.locator("option:nth-child(2)").waitFor({state:"attached"});await cargo.selectOption({index:1});
 const amount=dialog.locator(".rv-order fieldset input").first();await amount.fill("8");
 const get=by("Рассчитать заказ","Get quote"),waybill=dialog.locator(".rv-quote");
 const request=async()=>{await get.click();await waybill.waitFor();return await waybill.innerText()};
 const first=await request();await p.screenshot({path:join(out,lang+"-quote-original-"+(baseline?"before":"after")+".png")});
 const quoteCount=await p.evaluate(()=>window.qa.quotes.length);
 for(let i=0;i<5;i++){await p.evaluate(()=>window.qa.tick());await p.waitForTimeout(80)}
 const afterTick=await waybill.count(),quoteAgainCount=await p.evaluate(()=>window.qa.quotes.length);
 const sameAfterTick=!!afterTick&&(await waybill.innerText())===first;await p.screenshot({path:join(out,lang+"-quote-tick-"+(baseline?"before":"after")+".png")});
 if(!afterTick)await request();
 await amount.fill("9");await amount.fill("8");await p.waitForTimeout(150);const resurrected=await waybill.count();if(!resurrected)await request();
 let lateQuoteStable=null;
 if(!baseline){await amount.fill("7");await p.evaluate(()=>window.qa.delayQuote(500));const prior=await p.evaluate(()=>window.qa.quotes.length);await get.click();await p.waitForFunction(n=>window.qa.quotes.length>n,prior);await amount.fill("8");await request();const newer=await waybill.innerText();await p.waitForTimeout(650);lateQuoteStable=(await waybill.innerText())===newer;assert.equal(lateQuoteStable,true)}
 const displayed=await p.evaluate(()=>window.qa.quotes.at(-1)),before=await p.evaluate(()=>window.qa.stock());
 await p.evaluate(()=>window.qa.changeRoute());
 await by("Отправить караван","Dispatch caravan").click();
 await p.waitForFunction(()=>window.qa.calls.length===1);await p.waitForTimeout(150);
 const mismatch=await p.evaluate(()=>window.qa.calls[0]),after=await p.evaluate(()=>window.qa.stock()),staleAlert=await dialog.locator('[role="alert"]').allTextContents();
 const dispatchDisabled=baseline?false:await by("Отправить караван","Dispatch caravan").isDisabled();
 await p.screenshot({path:join(out,lang+"-changed-"+(baseline?"before":"after")+".png")});
 let accepted=null;
 if(!baseline){console.log("candidate-check",JSON.stringify({lang,focus:await focus(),leak:leak.length,restored,sameAfterTick,quoteCount,quoteAgainCount,resurrected,lateQuoteStable,mismatch,before,after,staleAlert,dispatchDisabled}));assert.equal(await inside(),true,"focus after stale dispatch");assert.equal(leak.length,0);assert.equal(restored.id,"open-market");assert.equal(sameAfterTick,true);assert.equal(quoteCount,quoteAgainCount);assert.equal(resurrected,0);assert.deepEqual(mismatch.expected,displayed);assert.equal(mismatch.accepted,false);assert.deepEqual(after,before);assert.ok(dispatchDisabled);assert.ok(staleAlert.length);
 const refreshed=await request();assert.notEqual(refreshed,first);assert.equal(await p.evaluate(()=>window.qa.calls.length),1);await by("Отправить караван","Dispatch caravan").click();await p.waitForFunction(()=>window.qa.calls.length===2);await p.waitForTimeout(150);accepted=await p.evaluate(()=>({call:window.qa.calls[1],stock:window.qa.stock()}));assert.equal(accepted.call.accepted,true);assert.equal(accepted.stock.reserved,accepted.call.current.quoteMinor);
 }else{assert.ok(leak.length>0);assert.equal(sameAfterTick,false);assert.equal(mismatch.expected,null);assert.equal(mismatch.accepted,true);assert.notDeepEqual(after,before)}
 await p.keyboard.press("Escape");await dialog.waitFor({state:"hidden"});let fallback=null;if(!baseline){await p.locator("#transient-opener").click();await dialog.waitFor();await by("Закрыть","Close").click();await dialog.waitFor({state:"hidden"});fallback=await focus();assert.equal(fallback.id,"town-navigation")}
 await p.locator("#open-tech").click();await p.locator(".rv-book .rv-controls button").nth(4).click();
 const tech=await p.locator(".rv-book").innerText();if(!baseline){assert.equal(await p.locator(".rv-book .rv-controls button[aria-current=step]").count(),1);assert.ok(tech.includes(lang==="ru"?"Закрыта":"Locked"));assert.ok(tech.includes(lang==="ru"?"Отдельных исследований":"No separate research")||tech.includes(lang==="ru"?"Отдельных исследований":"no separate research"));assert.ok(tech.includes("95%"))}
 await p.screenshot({path:join(out,lang+"-era-v-"+(baseline?"before":"after")+".png")});
 assert.deepEqual(errors,[]);
 report.cases.push({lang,width,height,initial,leaks:leak,restored,fallback,quoteCount,quoteAgainCount,sameAfterTick,resurrected,lateQuoteStable,displayed,mismatch,before,after,staleAlert,dispatchDisabled,accepted,tech,errors});await c.close();
 }
 const file=join(out,(baseline?"baseline":"candidate")+".json");await writeFile(file,JSON.stringify(report,null,2));console.log(JSON.stringify(report.cases.map(({lang,leaks,restored,sameAfterTick,resurrected,displayed,mismatch,before,after,staleAlert,dispatchDisabled,accepted,tech})=>({lang,leaks:leaks.length,restored,sameAfterTick,resurrected,displayed,mismatch,before,after,staleAlert,dispatchDisabled,accepted,tech}))));
}finally{await browser?.close();await server.close()}
