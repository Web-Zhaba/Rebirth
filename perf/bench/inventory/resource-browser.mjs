// Real browser storage smoke, no existing profile or service contacted. Run from repo root.
import {build} from "esbuild";
import {createServer} from "node:http";
import {spawn} from "node:child_process";
import {mkdtemp,readFile,realpath,rm} from "node:fs/promises";
import os from "node:os";import path from "node:path";
const bundle=await build({stdin:{contents:`
  import {idbStorageV5,readLegacyIdbV5} from "./src/sim/idbStorage";
  import {withResourceSessionV5} from "./src/sim/saveNamespace";
  import {coreFixtureV5,CORE_TEST_POLICY} from "./src/sim/resourceCore.fixture";
  window.probe={slot:idbStorageV5(),prior:readLegacyIdbV5,fixture:coreFixtureV5,run:fn=>withResourceSessionV5({
    enabled:true,locks:navigator.locks,platform:"standalone",storage:idbStorageV5(),readLegacyRaw:readLegacyIdbV5,policy:CORE_TEST_POLICY},fn)};
  `,resolveDir:process.cwd()},define:{"import.meta.env.MODE":'"test"'},bundle:true,format:"iife",write:false});
const server=createServer((req,res)=>{if(req.url==="/probe.js"){res.writeHead(200,{"content-type":"text/javascript"});res.end(bundle.outputFiles[0].contents);}else{res.writeHead(200,{"content-type":"text/html"});res.end("<!doctype html><title>Isolated V5 smoke</title><script src=/probe.js></script>");}});
await new Promise(r=>server.listen(0,"127.0.0.1",r));const url="http://127.0.0.1:"+server.address().port;
const temp=await realpath(os.tmpdir()),profile=await mkdtemp(path.join(temp,"rebirth-v5-smoke-")),sleep=ms=>new Promise(r=>setTimeout(r,ms));
const binary=process.env.BROWSER_EXE??"C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
const child=spawn(binary,["--headless=new","--disable-sync","--no-first-run","--disable-background-networking","--disable-gpu","--remote-debugging-address=127.0.0.1","--remote-debugging-port=0","--user-data-dir="+profile,"about:blank"],{stdio:"ignore",windowsHide:true});
const sockets=[];
async function until(fn){for(let i=0;i<200;i++){try{const v=await fn();if(v)return v;}catch{}await sleep(50);}throw Error("Browser timeout");}
try{
 const port=await until(async()=>(await readFile(path.join(profile,"DevToolsActivePort"),"utf8")).split("\n")[0]);
 async function newTab(){
   const tab=await(await fetch("http://127.0.0.1:"+port+"/json/new?"+encodeURIComponent(url),{method:"PUT"})).json(),ws=new WebSocket(tab.webSocketDebuggerUrl);sockets.push(ws);
   await new Promise((ok,no)=>{ws.onopen=ok;ws.onerror=no;});let id=0;const inflight=new Map();
   ws.onmessage=e=>{const m=JSON.parse(e.data);if(m.id){inflight.get(m.id)?.(m);inflight.delete(m.id);}};
   const send=(method,params={})=>new Promise((resolve,reject)=>{const n=++id;inflight.set(n,m=>m.error?reject(Error(m.error.message)):resolve(m.result));ws.send(JSON.stringify({id:n,method,params}));});
   const ev=async expression=>{const q=await send("Runtime.evaluate",{expression,returnByValue:true,awaitPromise:true});if(q.exceptionDetails)throw Error(q.exceptionDetails.exception?.description??q.exceptionDetails.text);return q.result.value;};
   await until(()=>ev("!!window.probe"));return {ev,send};
 }
 const a=await newTab(),b=await newTab();
 const expect=(value,message)=>{if(!value)throw Error(message);};
 expect(await a.ev("(async()=>{await probe.prior();return !(await indexedDB.databases()).some(x=>x.name==='rebirth')})()"),"archive read created old db");
 await a.ev(`new Promise((ok,no)=>{const r=indexedDB.open('rebirth',1);r.onupgradeneeded=()=>r.result.createObjectStore('save');r.onsuccess=()=>{const db=r.result,tx=db.transaction('save','readwrite');tx.objectStore('save').put({version:4,sentinel:'ARCHIVE'},'current');tx.oncomplete=()=>{db.close();localStorage.setItem('rebirth.save','raw-legacy-text');ok(true)};tx.onerror=()=>no(tx.error)}})`);
 await a.ev(`(()=>{window.finished=probe.run(async s=>{if((await s.load()).kind!=='legacy')throw Error('missing archive');await s.start(probe.fixture(),true);window.session=s;await new Promise(r=>window.release=r)});return true})()`);
 await until(()=>a.ev("!!window.session"));
 expect(await b.ev("probe.run(async()=>{throw Error('double writer')})")==="locked","lock did not refuse second tab");
 await a.ev("release(); finished");
 const after=await b.ev(`(async()=>{let result;await probe.run(async s=>{const before=await s.load();if(before.kind!=='loaded')throw Error('load failed');
 const bad=structuredClone(before.save);bad.world.money.balances['account.test']=-1;let rejected=false;try{await s.put(bad)}catch{rejected=true}
 const intact=JSON.stringify(await s.exportCurrent())===JSON.stringify(before.save);await s.reset(true);result={rejected,intact,kind:(await s.load()).kind,archive:await s.exportLegacy(),legacyText:localStorage.getItem('rebirth.save')};});return result})()`);
 expect(after.rejected&&after.intact&&after.kind==="legacy"&&after.archive.sentinel==="ARCHIVE"&&after.legacyText==="raw-legacy-text","archive/candidate failure");
 const browser=(await(await fetch("http://127.0.0.1:"+port+"/json/version")).json()).Browser;
 console.log(JSON.stringify({browser,contexts:2,legacyReadDoesNotCreateDB:true,deniedSecondWriter:true,roundtrip:true,...after},null,2));
 await Promise.race([a.send("Browser.close").catch(()=>{}),sleep(600)]);
}finally{
 for(const ws of sockets)ws.close();child.kill();server.close();
 const target=await realpath(profile);if(path.dirname(target)===temp && path.basename(target).startsWith("rebirth-v5-smoke-"))await rm(target,{recursive:true,force:true,maxRetries:5,retryDelay:300}).catch(()=>{});
}
