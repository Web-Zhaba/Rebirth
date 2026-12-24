// Windows QA: only localhost, a fresh throwaway Edge profile on every run. No user's browser or saves.
import {spawn} from "node:child_process";
import {createServer} from "node:http";
import {readFile,mkdtemp,realpath,rm,writeFile,mkdir} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join,resolve,sep,extname} from "node:path";
const out=resolve("dist/culture-qa");await mkdir(out,{recursive:true});
const sleep=n=>new Promise(r=>setTimeout(r,n));
const find=async(fn,label,max=220)=>{for(let k=0;k<max;k++){try{const x=await fn();if(x)return x;}catch{}await sleep(100)}throw Error("Timed out: "+label)};
async function browser(run){
 const root=await realpath(tmpdir()),dir=await mkdtemp(join(root,"rebirth-culture-")),port=9277;
 const exe=process.env.EDGE_PATH||"C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
 const proc=spawn(exe,["--headless=new","--no-first-run","--no-default-browser-check","--disable-extensions","--disable-background-networking","--enable-unsafe-webgpu","--use-angle=swiftshader","--disable-dev-shm-usage","--remote-debugging-address=127.0.0.1","--remote-debugging-port="+port,"--user-data-dir="+dir,"about:blank"],{stdio:"ignore",windowsHide:true});
 let ws;try{
 const page=await find(async()=> (await (await fetch("http://127.0.0.1:"+port+"/json/list")).json()).find(x=>x.type==="page"),"Edge");
 ws=new WebSocket(page.webSocketDebuggerUrl);await new Promise((r,j)=>{ws.onopen=r;ws.onerror=j});
 const pending=new Map();let seq=0;ws.onmessage=({data})=>{const m=JSON.parse(data);if(m.id){const p=pending.get(m.id);if(!p)return;pending.delete(m.id);m.error?p[1](Error(m.error.message)):p[0](m.result)}};
 const cmd=(method,params={})=>new Promise((r,j)=>{pending.set(++seq,[r,j]);ws.send(JSON.stringify({id:seq,method,params}))});
 const js=async(expression)=>{const a=await cmd("Runtime.evaluate",{expression,returnByValue:true,awaitPromise:true});if(a.exceptionDetails)throw Error(a.exceptionDetails.exception?.description??a.exceptionDetails.text);return a.result.value};
 await cmd("Page.enable");await cmd("Network.enable");await cmd("Network.setCacheDisabled",{cacheDisabled:true});await cmd("Network.setBlockedURLs",{urls:["https://*"]});
 await cmd("Emulation.setDeviceMetricsOverride",{width:1280,height:1010,deviceScaleFactor:1,mobile:false});
 return await run(cmd,js);
 }finally{
 ws?.close();proc.kill();await Promise.race([new Promise(r=>proc.on("exit",r)),sleep(1000)]);
 const target=await realpath(dir).catch(()=>null);
 if(target&&target.startsWith(join(root,"rebirth-culture-"))&&!target.slice(root.length+1).includes(sep))
   await rm(target,{recursive:true,force:true,maxRetries:5,retryDelay:300}).catch(()=>{});
 }
}
if(!process.argv.includes("--cold")){
 const url="http://127.0.0.1:5187";
 const server=spawn(process.execPath,["node_modules/vite/bin/vite.js","--host","127.0.0.1","--port","5187","--strictPort"],{stdio:"ignore",windowsHide:true});
 try{await find(async()=> (await fetch(url+"/dev/culture-atlas.html")).ok,"dev server");
  await browser(async(cmd,js)=>{
   for(const [suffix,filename] of [["","Rebirth-culture-pilots.png"],["?all","Rebirth-culture-19.png"]]){
    await cmd("Page.navigate",{url:url+"/dev/culture-atlas.html"+suffix});
    const ok=await find(()=>js("document.body?.dataset.ready"),"atlas",450);
    if(ok!=="1")throw Error(await js("document.querySelector('#fail').textContent"));
    await sleep(350);
    const h=await js("document.querySelector('main').offsetHeight");
    const s=await cmd("Page.captureScreenshot",{format:"png",captureBeyondViewport:true,clip:{x:0,y:0,width:1280,height:h,scale:1}});
    await writeFile(join(out,filename),Buffer.from(s.data,"base64"));console.log(filename,h);
   }
   const result=await js(`(async()=>{
    const {state}=await import("/src/simClient.ts"),{buildingItems}=await import("/src/view/layers/buildings.ts");
    const {shelterItems}=await import("/src/view/layers/shelters.ts"),{modelOf,keyOf}=await import("/src/map/modelItems.ts");
    const {resolveStyle}=await import("/src/sim/cultureCatalog.ts"),{stampPaidStyle}=await import("/src/sim/cultureStamp.ts");
    const ctx={cultureId:"culture.veche",eraId:2,role:"dwelling",site:{biomeKey:"desert",available:[],localEarth:true}};
    const stamp=stampPaidStyle(resolveStyle(ctx),null),shelter=stampPaidStyle(resolveStyle({...ctx,role:"shelter"}),null);
    const building={...stamp,id:1,state:"active",template:"izba",zone:"res",side:1,lot:{cx:0,cy:0,angle:0,w:2,d:3},footprint:[[-4,-3],[4,-3],[4,3],[-4,3]],height:5,level:1,labor:30,done:30};
    const payload={finds:{foundations:[]},buildings:{1:building},shelters:[{...shelter,id:4,x:12,y:4,angle:0,kind:"tent"}]};
    state.value=payload;const item=buildingItems.peek()[0],tent=shelterItems.peek()[0],mesh=modelOf(item);
    const legacy={...item,styleId:undefined};const saved=JSON.stringify(payload);state.value=JSON.parse(saved);
    const reloaded=buildingItems.peek()[0],same=JSON.stringify(mesh.positions)===JSON.stringify(modelOf(reloaded).positions);
    state.value=null;
    return {frozen:item.styleId===stamp.styleId,shelter:tent.styleId===shelter.styleId&&modelOf(tent).indices.length>0,door:mesh.entries[0].at,same,cacheSplit:keyOf(item,1,1)!==keyOf(legacy,1,1),legacyDiffers:JSON.stringify(mesh.positions)!==JSON.stringify(modelOf(legacy).positions)};
   })()`);
   if(!result.frozen||!result.shelter||!result.same||!result.cacheSplit||!result.legacyDiffers)throw Error(JSON.stringify(result));
   console.log("Snapshot -> view -> production mesh and cache:",JSON.stringify(result));
  });
 }finally{server.kill();}
}else{
 const samples=[];
 for(const name of ["baseline","candidate","candidate","baseline","baseline","candidate"]){
   const src=join(out,name);
   const serv=createServer(async(req,res)=>{try{
     const path=resolve(src,"."+decodeURIComponent(new URL(req.url,"http://local").pathname).replace(/\/$/,"/index.html"));
     if(!path.startsWith(src+sep)){res.writeHead(403).end();return;}
     const data=await readFile(path);res.writeHead(200,{"content-type":({".js":"application/javascript",".css":"text/css",".html":"text/html",".png":"image/png",".svg":"image/svg+xml",".woff2":"font/woff2"})[extname(path)]||"application/octet-stream","cache-control":"no-store"});res.end(data);
   }catch{res.writeHead(404).end()}});
   await new Promise(r=>serv.listen(5197,"127.0.0.1",r));try{
    const s=await browser(async(cmd,js)=>{
     await cmd("Page.addScriptToEvaluateOnNewDocument",{source:"const get=GPUCanvasContext.prototype.getCurrentTexture,sub=GPUQueue.prototype.submit;let acquired=false;GPUCanvasContext.prototype.getCurrentTexture=function(...args){acquired=true;return get.apply(this,args)};GPUQueue.prototype.submit=function(...args){const r=sub.apply(this,args);if(acquired&&!window._submit){window._submit=performance.now();this.onSubmittedWorkDone().then(()=>window._gpu=performance.now())}return r};new MutationObserver(()=>{if(!window._ui&&document.querySelector('#ui')?.textContent?.trim().length>=60)window._ui=performance.now();if(!window._canvas&&document.querySelector('#map canvas'))window._canvas=performance.now()}).observe(document,{subtree:true,childList:true})"});
     await cmd("Page.navigate",{url:"http://127.0.0.1:5197/"});
     await find(()=>js("window._ui&&window._canvas&&window._gpu"),"globe canvas and UI",360);
     const data=await js("({ua:navigator.userAgent,unsupported:!!document.querySelector('.engine-unsupported'),canvas:window._canvas,gpu:window._gpu,ui:window._ui,fcp:performance.getEntriesByName('first-contentful-paint')[0]?.startTime,load:performance.getEntriesByType('navigation')[0]?.loadEventEnd,overview:performance.getEntriesByType('resource').filter(r=>r.name.includes('overview')).map(r=>[r.duration,r.encodedBodySize])})");
     if(data.unsupported)throw Error("No running WebGPU engine");return data;
    });
    samples.push({name,...s});console.log(name,JSON.stringify(s));await writeFile(join(out,"culture-coldstart.json"),JSON.stringify(samples,null,2));
   }finally{await new Promise(r=>serv.close(r));}
 }
}
