import {it,expect} from "vitest";
import {Handler} from "../sim/handler";
import {ResourceController} from "../sim/resourceController";
import {withResourceSessionV5} from "../sim/saveNamespace";
import {resourceSavePolicy,initialResourceWorld} from "../sim/resourceRuntime";
import {canonicalRegion,foundingPreview} from "../sim/worldSeed";
import {factionForNumber} from "../sim/worldCanon";
import {CANON_VERSION,type SaveV5,type FoundRequest} from "../sim/worldTypes";
import {dayOf} from "../sim/time";
import type {Cmd,FromWorker} from "../sim/protocol";
import type {ResourceRequest} from "../sim/resourceProtocol";
import type {SaveV4,SimState,Site,TerrainInfo} from "../sim/types";
import {BUILDINGS,homesOf} from "../sim/buildings";
import {freeHomes,foodPerDay} from "../sim/people";
import {segmentCost} from "../sim/roads";
import {makeFrame} from "../world/frame";
import {terrainAt} from "../world/terrain";
import {landAt,forestGrid} from "../world/landcover";
import {sampleSite} from "../world/site";
import {surveyFoundSite} from "../sim/canonRegionSurvey";
import {surveyMapRegion} from "../world/regionalTiles";
import {makeWildland,WILD_SIDE,WILD_STEP} from "../sim/wildland";
import {validateField} from "../sim/zones";
import {canPlace,previewBuilding} from "../sim/growth";
import {lockReason} from "../sim/tech";
import {RESOURCE_KNOWLEDGE} from "../sim/resourceProgress";
import type {ResourceTownEconomy} from "../sim/resourceTown";
import {readBagV2} from "../sim/inventoryV2";
import {siteAccess} from "../sim/resourceLocal";
import {ITEM_REGISTRY,homeGoods} from "../sim/goods";
import {moneySupply} from "../sim/marketDomain";
import {parseSaveV5} from "../sim/saveV5";
// @ts-expect-error The Node-only pace runner uses built-ins without adding Node globals to the browser tsconfig.
import {writeFileSync,mkdirSync,readFileSync} from "node:fs";
// @ts-expect-error Node-only rejected-save diagnostic retains aliases and undefined.
import {serialize} from "node:v8";
declare const process:{env:Record<string,string|undefined>};
const OUT=process.env.RES_PACE_OUT??"node_modules/.cache/res-b-proof/fresh";
const T0=1800000000000+Number(process.env.RES_PACE_SEED??0);
const CAP=Number(process.env.RES_PACE_DAYS??500);
const REAL=process.env.RES_PACE_REAL==="1";
const point=REAL?[41.85804955468058,56.26828050287832] as const:[31.2456,-20.41190784910674] as const;
const angle=REAL?3.9269908169872414:0,turn=(x:number,y:number):[number,number]=>[x*Math.cos(angle)-y*Math.sin(angle),x*Math.sin(angle)+y*Math.cos(angle)],along=(x:number,y:number)=>x*Math.cos(angle)+y*Math.sin(angle);
const frame=makeFrame(point[1],point[0]),dem=new Map<string,Promise<Float32Array>>(),sampleCache=new Map<string,Promise<TerrainInfo&{elev:number}>>();
const actual=async(x:number,y:number)=>{const k=x.toFixed(5)+"/"+y.toFixed(5);let q=sampleCache.get(k);if(!q){q=(async()=>{const p=frame.toLngLat(x,y),[land,t]=await Promise.all([landAt(...p,true),terrainAt(...p,dem)]);if(t.incomplete||!Number.isFinite(t.slope)||!Number.isFinite(t.elevation))throw Error("Incomplete measured geography");return {land,slope:t.slope,elev:t.elevation};})();sampleCache.set(k,q);}return q;};
const faction=Array.from({length:19},(_,i)=>factionForNumber(i+1)!).find(id=>foundingPreview(initialResourceWorld(),id,point).allowed)!;
const INITIAL_SUPPLY=moneySupply(initialResourceWorld().money);
const request:FoundRequest={canonVersion:CANON_VERSION,name:"Five Eras - New Charter",lngLat:point,factionId:faction,clientNonce:"fresh.era.pace"};
// Explicit deterministic terrain fixture, NOT satellite observations. No buildings/resources/people are seeded.
// A gentle river below the road, trees on its near bank, open fields uphill; all placement/road rules run normally.
const terrain=(_x:number,y:number):TerrainInfo=>({land:y<-55?"water":y<-13?"forest":"meadow",slope:0});
function siteAt(x:number,y:number):Site {
 let forest=0,water=0,n=0;for(let i=-80;i<=80;i+=16)for(let j=-80;j<=80;j+=16){if(i*i+j*j>80**2)continue;n++;const a=terrain(x+i,y+j).land;forest+=Number(a==="forest");water+=Number(a==="water");}
 return {forest:forest/n,water:water/n,rock:.15};
}
const locked={request:async(_name:string,_options:unknown,run:(lock:unknown)=>Promise<unknown>)=>run({})} as unknown as Pick<LockManager,"request">;
it("fresh I-V campaign (public Handler messages, measured virtual time)",async()=>{
 mkdirSync(OUT,{recursive:true});let raw:SaveV5|null=null;let controller!:ResourceController;const records:unknown[]=[];let days:unknown[]=[];let now=T0,seq=0, h!:Handler;let roadEnd=0;const msg=new Map<number,FromWorker>();
 const storage={get:async()=>raw,put:async(s:SaveV5)=>{raw=structuredClone(s)},clear:async()=>{raw=null}};
 const blocked=async():Promise<never>=>{throw Error("V4 storage used");};
 const started=performance.now();let allTicks=0, lastDay=-1, lastEra=0, reloads=0, failSaves=0;
 let electricProof=false,fallbackProof=false,offMinute=0,liquidMinute=0,liquidBefore=0;
 let tool:{id:number;item:import("../sim/itemTypes").BatchKey;day:number;service:number}|null=null,toolFinished=false;
 const read=()=>h["save"]!.sim as SimState; // read-only geometry, identical to the UI projection; no writes to the save/runtime
 function start(session:ConstructorParameters<typeof ResourceController>[0]){
  const c=new ResourceController({...session,put:async v=>{const frozen=structuredClone(v),direct=!!parseSaveV5(frozen,resourceSavePolicy);try{await session.put(v);}catch(e){const name=OUT+"/rejected-"+v.sim.gameMinutes;writeFileSync(name+".json",JSON.stringify(frozen));writeFileSync(name+".bin",serialize(frozen));writeFileSync(name+".reason.json",JSON.stringify({direct,after:!!parseSaveV5(frozen,resourceSavePolicy),liveAfter:!!parseSaveV5(v,resourceSavePolicy),error:String(e),gameMinutes:v.sim.gameMinutes,seq}));throw e;}}},REAL?surveyFoundSite:async p=>({lngLat:p,dry:true,buildable:true}),async(w,origin)=>canonicalRegion(w,origin),async()=>undefined);
  controller=c;
  h=new Handler({get:blocked,put:blocked,clear:blocked},m=>{
    if("id" in m&&(m.t==="cmdResult"||m.t==="resourceResult"))msg.set(m.id,m);
    if(m.t==="saveStatus"&&m.failed)failSaves++;
    if(m.t==="error")throw Error(m.message);
  },REAL?async(_f,x,y)=>actual(x,y):async(_f,x,y)=>terrain(x,y),REAL?async()=> (await actual(0,0)).elev:async()=>180,async()=>REAL?"broadleaf":"savanna",REAL?async f=>makeWildland(await forestGrid(f,WILD_SIDE,WILD_STEP,true,true),true):undefined,undefined,false,c);
 }
 const log=(row:Record<string,unknown>)=>{records.push({minute:read()?.gameMinutes??0,wall:now-T0,...row})};
 async function send(cmd:Cmd){const id=++seq;await h.handle({t:"cmd",id,cmd});await h.idle();const r=msg.get(id);msg.delete(id);const ok=r?.t==="cmdResult"&&r.ok;log({kind:"cmd",cmd,ok,reason:r?.t==="cmdResult"&&!r.ok?r.reason:undefined});return !!ok;}
 async function resource(req:ResourceRequest){const id=++seq;await h.handle({t:"resource",id,request:req});await h.idle();const r=msg.get(id);msg.delete(id);const data=r?.t==="resourceResult"&&r.ok?r.data:null;log({kind:"resource",request:req,reply:data});return data as {ok?:boolean;reason?:string}|null;}
 const count=(tpl:string,active=false)=>Object.values(read().buildings).filter(b=>b.template===tpl&&(!active||b.state==="active")).length;
 const active=(tpl:string)=>Object.values(read().buildings).filter(b=>b.template===tpl&&b.state==="active");
 const pop=()=>Object.keys(read().residents).length,home=()=>Object.values(read().buildings).filter(b=>b.zone==="res");
 const pending=()=>Object.values(read().buildings).filter(b=>b.state!=="active").length;
 const foodDays=()=>read().stock.food/Math.max(1,foodPerDay(read().residents,read().gameMinutes,read().levers,read().weather));
 const free=()=>freeHomes(read().buildings,read().households,read().incoming,read().weather.fire).length;
 const wall=async()=>{now+=read().progress.era===5?2500:40000;const before=read().gameMinutes;h.tick(now);await h.idle();allTicks+=(read().gameMinutes-before)/10;};
 let realMap:Awaited<ReturnType<typeof surveyMapRegion>>|undefined;
 async function road(add:number){const pts:[number,number][]=[];for(let x=roadEnd;x<roadEnd+add;x+=50)pts.push(turn(x,0));pts.push(turn(roadEnd+add,0));const labor:number[]=[];
  if(REAL){realMap??=await surveyMapRegion({lng:point[0],lat:point[1]});if(!realMap.complete)throw Error("Incomplete vector road survey");const crossing=await realMap.refineCrossing([pts]);for(let i=1;i<pts.length;i++){const a=pts[i-1],b=pts[i],len=Math.hypot(b[0]-a[0],b[1]-a[1]);if(crossing(a,b,"path").kind!=="land"){log({kind:"road-refused",a,b});return false;}const n=Math.ceil(len/10),samples=await Promise.all(Array.from({length:n+1},(_,j)=>actual(a[0]+(b[0]-a[0])*j/n,a[1]+(b[1]-a[1])*j/n)));
    const mids=await Promise.all(Array.from({length:n},(_,j)=>actual(a[0]+(b[0]-a[0])*(j+.5)/n,a[1]+(b[1]-a[1])*(j+.5)/n)));
    const c=segmentCost({length:len,land:mids.map(p=>p.land),elev:samples.map(p=>p.elev),ends:[samples[0].land,samples[n].land]},"path");if(!c.ok){log({kind:"road-refused",a,b});return false;}labor.push(c.labor);}}
  else for(let i=1;i<pts.length;i++){const len=Math.hypot(pts[i][0]-pts[i-1][0],pts[i][1]-pts[i-1][1]),n=Math.ceil(len/10);labor.push(segmentCost({length:len,land:Array<"meadow">(n).fill("meadow"),elev:Array<number>(n+1).fill(180)},"path").labor);}
  if(await send({type:"addRoad",kind:"path",pts,snapTol:4,labor})){roadEnd+=add;return true;}return false;
 }
 async function place(tpl:string,preferred:1|-1=1){const s=read(),t=BUILDINGS[tpl];if(!t||lockReason(s,t.zone)||lockReason(s,t.id))return false;
  const cells=s.zones.cells.filter(c=>c.depth===0).sort((a,b)=>Number(b.side===preferred)-Number(a.side===preferred)||along(a.cx,a.cy)-along(b.cx,b.cy));
  for(const c of cells){if(REAL&&!canPlace(s,t,c.edge,c.side,c.i,{forest:1,water:1,rock:0}).ok)continue;const bb=previewBuilding(t,c),center=bb.lot;const site=REAL?await sampleSite(center.cx,center.cy,t.reach??100,async(x,y)=>(await actual(x,y)).land):siteAt(c.cx,c.cy);if(!canPlace(s,t,c.edge,c.side,c.i,site).ok)continue;return send({type:"placeBuilding",template:tpl,edge:c.edge,side:c.side,i:c.i,site});}
  return false;
 }
 async function ensure(tpl:string,n:number,side:1|-1=1){if(count(tpl)>=n)return true;return place(tpl,side);}
 async function staff(tpl:string,n:number){let changed=false;for(const b of active(tpl)){const jobs=BUILDINGS[tpl].jobs;if(jobs>0&&(b.staff??jobs)!==Math.min(jobs,n)){changed=await send({type:"setStaff",id:b.id,staff:Math.min(jobs,n)})||changed;}}return changed;}
 const live=()=>controller.rebase(h["save"]! as SaveV4).player;
 const econ=()=>live().economy;
 function room(group:string){const a=siteAccess(live(),read());let total=0;for(const p of a.stores){total+=a.capacity(p.owner,group);for(const b of a.state.owners[p.owner]??[]){const d=ITEM_REGISTRY[b.itemId];if(d.capacityGroup===group)total-=b.q/d.quantaPerUnit*d.capacityPerUnit;}}return total;}
 async function choose(tpl:string,recipeId:string,mode="hand",idx=0,quality:"normal"|"sturdy"|"masterwork"="normal"){const b=active(tpl)[idx];if(!b)return false;const st=econ().work[b.id];if(st?.recipe===recipeId&&st.mode===mode&&st.quality===quality)return true;const res=await resource({kind:"setWork",id:b.id,recipeId,mode,quality});return res?.ok===true;}
 function batches(id:string){const s=live();return Object.entries(s.ledger.owners).filter(([owner])=>owner.startsWith(s.settlementId+"/store/")).flatMap(([,rows])=>rows).reduce((sum,b)=>sum+(b.itemId===id?b.q:0),0);}
 async function flush(){await h.handle({t:"flush"});await h.idle();if(!raw||!parseSaveV5(raw,resourceSavePolicy))throw Error("Invalid campaign checkpoint");expect(moneySupply(raw.world.money)).toBe(INITIAL_SUPPLY);}
 const rows=()=>({day:dayOf(read().gameMinutes),era:read().progress.era,pop:pop(),stock:read().stock,tech:read().progress.techs,active:read().progress.research.active,sites:Object.values(read().buildings).map(b=>[b.id,b.template,b.state,b.staff??null]),freeHomes:free(),roster:Object.values(read().residents).reduce((r,x)=>{const key=x.job===null?"free":String(x.job);r[key]=(r[key]??0)+1;return r;},{} as Record<string,number>),activity:(raw!.sim as SaveV5["sim"]&{economy:unknown}).economy,attraction:read().attraction,field:read().prod.fields});
 const dump=()=>{writeFileSync(OUT+"/commands.json",JSON.stringify(records,null,2));writeFileSync(OUT+"/days.json",JSON.stringify(days,null,2));};
 async function checkpoint(tag:string){await flush();writeFileSync(OUT+"/"+tag+".json",JSON.stringify(raw));console.log(tag,JSON.stringify({pop:pop(),day:dayOf(read().gameMinutes),stock:read().stock,era:read().progress.era}));}
 function fingerprint(v:SaveV5){const x=v.sim as SaveV5["sim"]&{body:SimState;economy:unknown};return JSON.stringify({minute:v.sim.gameMinutes,ledger:x.ledger,inventory:x.inventory,economy:x.economy,progress:x.body.progress,money:v.world.money});}
 async function play(session:ConstructorParameters<typeof ResourceController>[0],fresh:boolean){
  const prior=!fresh&&raw?fingerprint(raw):null;start(session);await h.handle({t:"load",legacy:null,now});await h.idle();if(prior){await flush();expect(fingerprint(raw!)).toBe(prior);}
  if(fresh){const r=await resource({kind:"found",request,now,confirmed:true});expect(r?.ok).toBe(true);expect(Object.keys(read().buildings)).toHaveLength(0);await checkpoint("I-founded");}
  else {reloads++;expect(raw).not.toBeNull();log({kind:"reload",era:read().progress.era});
    if(process.env.RES_PACE_STOP_AFTER_ERA&&Number(process.env.RES_PACE_STOP_AFTER_ERA)===read().progress.era){await checkpoint("boundary-reloaded");return "boundary";}}
  await h.handle({t:"speed",speed:4,now});await h.idle();
  while(dayOf(read().gameMinutes)<CAP){
   const s=read(),d=dayOf(s.gameMinutes),era=s.progress.era;
   if(era!==lastEra){lastEra=era;await checkpoint("era-"+era);if(era>1){dump();return "reload";}}
   const newDay=d!==lastDay;
   if(newDay){lastDay=d;await flush();days.push(rows());if(d%5===0){dump();console.log("day",d,"era",era,"pop",pop(),"food",s.stock.food.toFixed(1),"log",s.stock.logs.toFixed(1),"sites",Object.keys(s.buildings).length,"unfinished",pending(),"free",free(),"tech",s.progress.techs.length);}}
   const rs=s.progress.research;
   if(!rs.active&&rs.queue.length===0||rs.queue.length<2){const order=["carpentry","storage","fishing","foraging","crafts","stonework","trade","governance","guildwork","faith","gardening","healing","townCraft","letters","engineering","districts","electrification","housing"];
    const rank=(id:string)=>{const i=order.indexOf(id);return i<0?100:i};
    const next=[...RESOURCE_KNOWLEDGE].sort((a,b)=>rank(a.id)-rank(b.id)).find(k=>k.era<=era&&!s.progress.techs.includes(k.id)&&rs.active?.techId!==k.id&&!rs.queue.includes(k.id)&&k.requires.every(x=>s.progress.techs.includes(x)));if(next)await resource({kind:"research",id:next.id});}
   if(s.gameMinutes===0&&roadEnd===0){await road(100);}
   // Plans are dispatched through real lots, not injected mature buildings. Keep spare labour for settlers and builders.
   if(Object.values(read().roads.edges).some(e=>e.done<e.labor)&&Object.keys(s.buildings).length===0){await wall();continue;}
   if(pending()<3){
    if(count("woodcutter")<1&&await ensure("woodcutter",1,-1)){}
    else if(home().length<2)await ensure("izba",2);
    else if(!lockReason(s,"fisher")&&count("fisher")<Math.ceil(pop()/14)&&await ensure("fisher",Math.ceil(pop()/14),-1)){}
    else if(count("gumno")<Math.ceil(pop()/45)&&await ensure("gumno",Math.ceil(pop()/45))){}
    else if(count("barn")<Math.ceil(pop()/55)&&!lockReason(s,"barn")&&await ensure("barn",Math.ceil(pop()/55))){}
    else if(!count("sawpit")&&!lockReason(s,"sawpit"))await ensure("sawpit",1,-1);
    else if(!count("quarry")&&!lockReason(s,"quarry"))await ensure("quarry",1,-1);
    else if(count("woodcutter")<1+Math.ceil(pop()/20)&&s.stock.logs<125&&await ensure("woodcutter",count("woodcutter")+1,-1)){}
    else if(REAL&&foodDays()<28&&count("garden")<Math.ceil(pop()/13)&&!lockReason(s,"garden")&&await ensure("garden",Math.ceil(pop()/13))){}
    else if(home().reduce((n,b)=>n+homesOf(b),0)<Object.keys(s.households).length+3&&pop()<(era>=3?185:116)&&(!REAL||pop()<100||foodDays()>=28)&&await ensure(lockReason(s,"izba5")?"izba":"izba5",count(lockReason(s,"izba5")?"izba":"izba5")+1)){}
    else if(count("garden")<Math.ceil(pop()/25)&&!lockReason(s,"garden")&&await ensure("garden",Math.ceil(pop()/25))){}
    else if(era>=3&&room("goods")<40&&!Object.values(s.buildings).some(b=>b.template==="warehouse"&&b.state!=="active")&&await ensure("warehouse",count("warehouse")+1)){}
    else if(era>=3&&count("quarry")<3&&await ensure("quarry",3,-1)){}
    else if(era>=3&&count("smithy")<5&&await ensure("smithy",5)){}
    else if(!count("market")&&!lockReason(s,"market")&&await ensure("market",1)){}
    else {for(const tpl of ["shop","smithy","forager","carpentry","pottery","warehouse","stoneyard","logyard","weaver","townhall","school"])if(!count(tpl)&&!lockReason(s,tpl)&&await ensure(tpl,1))break;}
   }
   if(active("gumno").length&&s.zones.fields.length<Math.ceil(pop()/(REAL?7:12))){
    const k=s.zones.fields.length,x=20+92*k,y=45;
    if(!REAL){const pts:[number,number][]=[[x,y],[x+86,y],[x+86,150],[x,150]];await send({type:"addField",pts});}
    else {let laid=false;for(let x0=0;x0<roadEnd+300&&!laid;x0+=72)for(const y0 of [48,-114,120,-186]){const pts=[turn(x0,y0),turn(x0+68,y0),turn(x0+68,y0+64),turn(x0,y0+64)];if(!validateField(pts,s.roads,s.zones.fields,Object.values(s.buildings).map(b=>b.footprint)).ok)continue;const samples=await Promise.all(Array.from({length:5},(_,i)=>Array.from({length:5},(_,j)=>actual(...turn(x0+i*17,y0+j*16)))).flat());if(samples.some(p=>p.land!=="meadow"||p.slope>10))continue;if(await send({type:"addField",pts})){laid=true;break;}}}
   }
   if(pending()<2&&roadEnd<Math.max(100,100+Object.keys(s.buildings).length*15)&&Object.values(read().roads.edges).every(e=>e.done>=e.labor))await road(100);
   // Limit early cutters and stores; a minimal workforce and operating farms leave builders available.
   if(newDay){if(d<6)await staff("woodcutter",2);
     if(REAL&&pop()<70){await staff("woodcutter",read().stock.logs<60?2:1);await staff("sawpit",read().stock.planks<50?1:0);await staff("quarry",1);await staff("smithy",pop()<50?0:1);await staff("pottery",pop()<50?0:1);await staff("carpentry",0);await staff("weaver",0);await staff("fisher",2);await staff("garden",1);await staff("forager",1);await staff("shop",1);await staff("market",1);await staff("townhall",1);if(read().levers.jobs.food!==3)await send({type:"setJobPriority",group:"food",priority:3});if(read().levers.jobs.materials!==3)await send({type:"setJobPriority",group:"materials",priority:3});}
     if(active("barn").length)await staff("barn",0);
     if(pop()>=70){await staff("fisher",REAL?foodDays()<35?4:3:2);await staff("garden",REAL?foodDays()<35?3:2:1);await staff("woodcutter",REAL&&read().stock.logs>250?1:2);await staff("sawpit",REAL&&read().stock.planks>100?1:2);await staff("quarry",era>=3?3:2);await staff("smithy",era>=3?2:1);await staff("market",2);await staff("shop",1);await staff("townhall",2);await staff("pottery",era>=3?3:1);await staff("weaver",1);await staff("carpentry",1);
       if(read().levers.jobs.services!==3)await send({type:"setJobPriority",group:"services",priority:3});
       if(read().levers.jobs.food!==3)await send({type:"setJobPriority",group:"food",priority:3});
       if(read().levers.jobs.trade!==3)await send({type:"setJobPriority",group:"trade",priority:3});
       const supplyShort=REAL&&foodDays()<18;const matPriority=supplyShort?2:3,craftPriority=era>=3&&!supplyShort?3:2;
       if(read().levers.jobs.materials!==matPriority)await send({type:"setJobPriority",group:"materials",priority:matPriority});
       if(read().levers.jobs.crafts!==craftPriority)await send({type:"setJobPriority",group:"crafts",priority:craftPriority});}
     if(!toolFinished){if(tool&&d>tool.day){const worn=readBagV2(raw!.sim.inventory,tool.id).worn?.tool;
       if(worn&&worn.serviceRemaining<tool.service){log({kind:"gear-wear",before:tool.service,after:worn.serviceRemaining,id:tool.id});await resource({kind:"gear",op:{kind:"unequip",id:tool.id,slot:"tool"}});
         toolFinished=(await resource({kind:"gear",op:{kind:"return",id:tool.id,item:{...worn,q:1}}}))?.ok===true;}}
       else if(!tool){const resident=Object.values(s.residents).find(r=>r.job!==null&&s.buildings[r.job]?.template==="woodcutter");
         const part=Object.entries(raw!.sim.ledger.owners).filter(([owner])=>owner.startsWith(raw!.sim.settlementId+"/store/")).flatMap(([,b])=>b).find(b=>ITEM_REGISTRY[b.itemId].slot==="tool"&&b.q>0&&(b.serviceRemaining??0)>100);
         if(resident&&part&&(await resource({kind:"gear",op:{kind:"issue",id:resident.id,item:{...part,q:1}}}))?.ok&&(await resource({kind:"gear",op:{kind:"equip",id:resident.id,item:part,slot:"tool"}}))?.ok){const worn=readBagV2(raw!.sim.inventory,resident.id).worn?.tool;if(worn)tool={id:resident.id,item:part,day:d,service:worn.serviceRemaining};}} }
   }
   if(free()>0&&homeGoods(read().stock)>=10&&read().stock.food>=600&&read().incoming.length<2)await send({type:"callSettlers"});
   if(era>=3&&newDay){await choose("quarry","iron","hand",1);}
   if(era>=3&&newDay){
    await choose("sawpit","saw","manufacture");await choose("pottery","brick","manufacture");await choose("smithy",era>=4&&batches("mat.fittings")>10000?"parts":"fittings","manufacture",0);
    if(era>=4){
      await choose("quarry","coal","hand",2);
      await choose("smithy","parts","hand",2);
      const gen=active("smithy")[3],industrial=active("smithy")[1],farm=active("gumno")[0];
      if(industrial&&econ().machineHours[industrial.id]===undefined)await choose("smithy","steel","hand",1);
      if(gen&&econ().machineHours[gen.id]===undefined)await choose("smithy","equipment","hand",3);
      if(industrial&&econ().machineHours[industrial.id]===undefined&&batches("goods.factoryEquipment")>0)await resource({kind:"setWork",id:industrial.id,recipeId:"@install"});
      if(gen&&econ().machineHours[gen.id]===undefined&&batches("goods.factoryEquipment")>0)await resource({kind:"setWork",id:gen.id,recipeId:"@install"});
      if(gen&&econ().machineHours[gen.id]!==undefined){if(!liquidMinute)await choose("smithy","coalPower","hand",3);if(era<5)await choose("smithy",farm&&econ().machineHours[farm.id]===undefined&&batches("goods.factoryEquipment")<2?"equipment":"parts","hand",4);}
      if(era<5&&industrial&&econ().machineHours[industrial.id]>0)await choose("smithy","steel","mechanical",1);
      if(farm&&econ().machineHours[farm.id]===undefined&&batches("goods.factoryEquipment")>0)await resource({kind:"setWork",id:farm.id,recipeId:"@install"});
      if(era<5&&farm&&econ().machineHours[farm.id]>0)await choose("gumno","bake","mechanical",0);
      if(era===5&&farm)await choose("gumno","bake","hand",0);
      for(const b of era===5?[gen,industrial]:[gen,industrial,farm])if(b&&econ().machineHours[b.id]!==undefined&&econ().machineHours[b.id]<80&&batches("mat.machineParts")>0)await resource({kind:"setWork",id:b.id,recipeId:"@service"});
      if(era===5&&industrial){await choose("smithy","electricGoods","hand",4);const wired=live().ledger.owners[live().settlementId+"/installed/"+industrial.id]?.some(b=>b.itemId==="mat.electricalGoods");
        if(!wired&&batches("mat.electricalGoods")>0)await resource({kind:"setWork",id:industrial.id,recipeId:"@wire"});
        if(wired)await choose("smithy","steel","electric",1);
        }
      if(era===5){await choose("quarry","fuel","hand",0);}
    }
   }
   if(era===5){const gen=active("smithy")[3],industrial=active("smithy")[1],p=econ().power;
     if(gen&&industrial&&econ().work[industrial.id]?.mode==="electric"&&p.interval===Math.floor(read().gameMinutes/60)&&Object.values(p.suppliedBy).reduce((a,b)=>a+4*b,0)>p.remaining){if(!electricProof){electricProof=true;log({kind:"electric-proven",power:p,service:econ().machineHours[industrial.id],steelQ:batches("mat.steel")});await checkpoint("electric-delivery");if(await send({type:"setStaff",id:gen.id,staff:0}))offMinute=read().gameMinutes;}}
     if(electricProof&&offMinute&&read().gameMinutes>offMinute+60&&!fallbackProof&&gen&&industrial){const reply=await resource({kind:"workplace",id:industrial.id}) as unknown as import("../sim/resourceRead").WorkRead|null;
       if(reply?.fallback){fallbackProof=true;log({kind:"fallback-proven",reply:reply.fallback,minute:read().gameMinutes});await send({type:"setStaff",id:gen.id,staff:2});}}
     if(fallbackProof&&gen&&!liquidMinute&&batches("raw.liquidFuel")>=1600&&econ().machineHours[gen.id]>0){if(await choose("smithy","liquidPower","hand",3)){liquidMinute=read().gameMinutes;liquidBefore=batches("raw.liquidFuel");}}
     if(gen&&liquidMinute&&read().gameMinutes>=liquidMinute+60&&econ().work[gen.id]?.recipe==="liquidPower"&&p.interval===Math.floor(read().gameMinutes/60)&&p.suppliedBy[gen.id]>0&&batches("raw.liquidFuel")<liquidBefore){log({kind:"liquid-power-proven",before:liquidBefore,after:batches("raw.liquidFuel"),power:p});await checkpoint("V-complete");return "complete";}

    }
   await wall();
  }
  await checkpoint("cap");return "cap";
 }
 let outcome="reload";
 const resume=process.env.RES_PACE_RESUME;
 if(resume){raw=JSON.parse(readFileSync(resume,"utf8")) as SaveV5;const checked=parseSaveV5(raw,resourceSavePolicy);if(!checked)throw Error("Invalid saved intermediate replay");const body=(raw.sim as SaveV5["sim"]&{body:SimState}).body;now=body.realTime;roadEnd=Math.max(0,...Object.values(body.roads.nodes).map(n=>along(n.x,n.y)));lastEra=body.progress.era;
  records.push({kind:"resume-checkpoint",path:resume,minute:raw.sim.gameMinutes});}
 // In a real browser the worker remains open; a test simulates a reload by closing its session.
 // Drain a pending corridor probe before this artificial teardown (it may persist its cursor).
 const drain=async()=>{await h.idle();while(h["corridorTask"])await h["corridorTask"];await h.idle();};
 const sessionOptions={enabled:true,locks:locked,platform:"standalone",storage,readLegacyRaw:async()=>null,policy:resourceSavePolicy};
 try{for(let pass=0;pass<6&&outcome==="reload";pass++)await withResourceSessionV5(sessionOptions,async session=>{outcome=await play(session,pass===0&&!resume);await drain();});
  if(outcome==="complete"){const prior=fingerprint(raw!);await withResourceSessionV5(sessionOptions,async session=>{start(session);await h.handle({t:"load",legacy:null,now});await h.idle();await flush();expect(fingerprint(raw!)).toBe(prior);reloads++;await checkpoint("V-reloaded");await drain();});}
 }finally{dump();console.log("summary",JSON.stringify({outcome,allTicks,reloads,failSaves,seconds:(performance.now()-started)/1000,pop:pop(),era:read().progress.era,day:dayOf(read().gameMinutes)}));}
 expect(failSaves).toBe(0);expect(outcome).toBe(process.env.RES_PACE_STOP_AFTER_ERA?"boundary":"complete");if(!resume&&!process.env.RES_PACE_STOP_AFTER_ERA)expect(toolFinished).toBe(true);
},600000);
