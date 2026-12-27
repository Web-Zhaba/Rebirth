import {describe,expect,it} from "vitest";
import {stageResourceCommand,resourceBagRead,resourceWorkRead,resourceTechRead,type ResourceDirectCommand} from "./resourceCommands";
import {foundResourceEconomy,type ResourceTown} from "./resourceTown";
import {siteAccess} from "./resourceLocal";
import {applyResourceEvent,batchOf} from "./resourceEvents";
import {createItemLedger} from "./itemLedger";
import {ITEM_REGISTRY} from "./goods";
import {emptyGrowth} from "./growth";
import {emptyRoads} from "./roads";
import {emptyZones} from "./zones";
import {makeWildland,WILD_SIDE} from "./wildland";
import {enterFirstPerson} from "./firstPerson";
import {BUILDINGS,CAMP_STORE} from "./buildings";
import {fullNeeds} from "./needs";
import type {SimState,Building} from "./types";
import type {Cmd} from "./protocol";
const owner="s/store/0",options={firstPersonEnabled:true};
function sim():SimState{return {...emptyGrowth(198,180),realTime:1000,gameMinutes:180,roads:emptyRoads(),zones:emptyZones()};}
function building(id:number,template:string):Building{const d=BUILDINGS[template];return {id,template,zone:d.zone,lot:{cx:0,cy:0,angle:0,w:d.w,d:d.d},side:1,footprint:[],height:d.height,state:"active",labor:1,done:1,created:0,paid:true,level:1,streak:0,site:{forest:.7,rock:.3,water:.1}};}
function ok(t:ResourceTown,s:SimState,c:Cmd|ResourceDirectCommand){const r=stageResourceCommand(t,s,c,options);if(!r.handled||!r.ok)throw Error(r.handled?r.reason:"not handled");return r;}
function q(t:ResourceTown,id:string){return (t.ledger.owners[owner]??[]).reduce((a,b)=>a+(b.itemId===id?b.q:0),0);}
function fp(s:SimState){const out=enterFirstPerson(s);if(!out.ok)throw Error(out.reason);return out.sim;}
describe("authoritative V5 command boundary",()=>{
 it("describes every locked era's real entry conditions without claiming progress in it",()=>{
  const s=sim(),t=foundResourceEconomy("s",s),read=resourceTechRead(t,s);
  expect(read.current).toBe(1);expect(read.eras[0].gate?.[1]).toContain("0/7");
  for(const [i,era] of read.eras.entries()){
   if(i===0){expect(era.entryGate).toBeUndefined();continue;}
   expect(era.entryGate?.[1]).toContain("95% fed");expect(era.entryGate?.[1]).toContain(i<3?"7 consecutive days":"10 consecutive days");
   expect(era.gate).toBeUndefined();expect(era.knowledge.every(k=>!k.canStart)).toBe(true);
  }
  expect(read.eras[4].entryGate?.[1]).toContain("mechanized output");
 });
 it("issue, dress, undress, transfer and return preserve an exact grade and its remaining use; failed multi-store issue rolls back",()=>{
  const s=sim(),t=foundResourceEconomy("s",s);const [id,to]=Object.values(s.residents).map(x=>x.id);
  const a=siteAccess(t,s),lot={...batchOf("gear.clothing.shirt",2,"sturdy"),state:"used" as const,serviceRemaining:101};
  expect(applyResourceEvent(a,[{kind:"credit",batch:lot}]).ok).toBe(true);
  const key={itemId:lot.itemId,state:lot.state,quality:lot.quality},g=(data:Parameters<typeof stageResourceCommand>[2])=>stageResourceCommand(t,s,data);
  const before=JSON.stringify(t);expect(g({type:"resourceGear",op:{kind:"issue",id,item:{...key,q:3}}})).toMatchObject({handled:true,ok:false});expect(JSON.stringify(t)).toBe(before);
  let r=ok(t,s,{type:"resourceGear",op:{kind:"issue",id,item:{...key,q:2}}});expect(JSON.stringify(t)).toBe(before);expect(r.sim.stores).toEqual({});
  r=ok(r.resources,r.sim,{type:"resourceGear",op:{kind:"equip",id,slot:"clothing",item:key}});
  expect(resourceBagRead(r.resources,r.sim,id)?.bag.worn?.clothing?.serviceRemaining).toBe(50);
  r=ok(r.resources,r.sim,{type:"resourceGear",op:{kind:"unequip",id,slot:"clothing"}});
  r=ok(r.resources,r.sim,{type:"resourceGear",op:{kind:"transfer",id,to,item:{...key,q:2}}});
  r=ok(r.resources,r.sim,{type:"resourceGear",op:{kind:"return",id:to,item:{...key,q:2}}});expect(r.resources.ledger.owners[owner].find(b=>b.quality==="sturdy")).toEqual(lot);
  expect(resourceBagRead(r.resources,r.sim,id)?.bag.entries).toHaveLength(0);
 });
 it("rejects ambiguous legacy baskets and free reward; accepts exact old stone transfer in 1kg quanta",()=>{
  const s=sim(),t=foundResourceEconomy("s",s),id=Object.values(s.residents)[0].id;
  expect(stageResourceCommand(t,s,{type:"inventory",op:{kind:"issue",id,pocket:"food",quanta:200}})).toMatchObject({handled:true,ok:false});
  expect(stageResourceCommand(t,s,{type:"grantSupplies"})).toMatchObject({handled:true,ok:false});
  const granted=ok(t,s,{type:"admin",op:{k:"stock"}});
  expect(granted.sim.stock.logs).toBe(s.stock.logs+1000);
  expect(stageResourceCommand(t,s,{type:"setRations",rations:"normal"})).toEqual({handled:false});
  const r=ok(t,s,{type:"inventory",op:{kind:"issue",id,pocket:"stone",quanta:1}});expect(q(r.resources,"raw.stone")).toBe(q(t,"raw.stone")-1);
 });
 it("venues pay whole family portions plus exactly ten physical goods or create no arrival",()=>{
  const s=sim();s.buildings={1:building(1,"izba5")};const t=foundResourceEconomy("s",s),old=JSON.stringify(t);
  const r=ok(t,s,{type:"callSettlers"});expect(r.sim.incoming.length).toBe(s.incoming.length+1);expect(r.sim.stock.food).toBe(s.stock.food-300);
  expect(r.sim.stock.clothes+r.sim.stock.dishes+r.sim.stock.furniture).toBe(s.stock.clothes+s.stock.dishes+s.stock.furniture-10);
  expect(JSON.stringify(t)).toBe(old);const l=createItemLedger(t.ledger,ITEM_REGISTRY);for(const b of l.read(owner))if(b.itemId==="goods.dishes"||b.itemId==="goods.furnishings"||b.itemId.includes("clothing"))expect(l.reserve("r"+b.itemId,{...b,owner},b.q)).toBe(true);
  const held=JSON.stringify(t);expect(stageResourceCommand(t,s,{type:"callSettlers"})).toMatchObject({handled:true,ok:false});expect(JSON.stringify(t)).toBe(held);
 });
 it("uses physical item and era filters on worker and technology commands",()=>{
  const s=sim(),t=foundResourceEconomy("s",s);s.buildings={1:building(1,"smithy")};
  const r=ok(t,s,{type:"resourceResearch",id:"carpentry"});expect(resourceTechRead(t,r.sim).eras[0].knowledge.find(k=>k.id==="carpentry")).toMatchObject({status:["Исследуется","In progress"],canStart:false});
  expect(stageResourceCommand(t,s,{type:"resourceWork",id:1,recipeId:"steel"})).toMatchObject({ok:false});
  s.progress={...s.progress,era:4,techs:["engineering"]};expect(applyResourceEvent(siteAccess(t,s),[{kind:"credit",batch:batchOf("goods.factoryEquipment",1)}]).ok).toBe(true);
  const installed=ok(t,s,{type:"resourceWork",id:1,recipeId:"@install"}),work=ok(installed.resources,s,{type:"resourceWork",id:1,recipeId:"steel",mode:"mechanical"});
  expect(work.resources.ledger.owners["s/installed/1"]).toEqual([{itemId:"goods.factoryEquipment",q:1}]);expect(resourceWorkRead(work.resources,s,1)).toMatchObject({current:"steel"});
  expect(work.resources.economy.work[1].mode).toBe("mechanical");expect(t.economy.work).toEqual({});
 });
 it("demolition refuses reserved stores and does not lose goods after a released reservation",()=>{
  const s=sim();s.buildings={3:building(3,"barn")};const t=foundResourceEconomy("s",s),l=createItemLedger(t.ledger,ITEM_REGISTRY),src="s/store/3";
  expect(applyResourceEvent(siteAccess(t,s),[{kind:"debit",ids:["food.grain"],q:5000}]).ok).toBe(true);
  expect(l.putProduction(src,batchOf("food.fish",2000))).toBe(true);expect(l.reserve("hold",{owner:src,itemId:"food.fish",state:"fresh"},1)).toBe(true);
  const before=JSON.stringify(t);expect(stageResourceCommand(t,s,{type:"demolish",id:3})).toMatchObject({ok:false});expect(JSON.stringify(t)).toBe(before);
  l.release("hold");const r=ok(t,s,{type:"demolish",id:3});expect(r.sim.buildings[3]).toBeUndefined();expect(r.resources.ledger.owners[src]).toBeUndefined();expect(q(r.resources,"food.fish")).toBe(2000);
 });
 it("one museum rail fate recovers iron instead of tools; repeated use cannot duplicate it",()=>{
  const s=sim();s.finds={...s.finds,foundations:[{id:"arch",area:4,at:0,digId:1,ring:[[0,0],[2,0],[2,2],[0,2]]}],features:[{id:"rail-one",kind:"rails",x:1,y:1,digId:1}]};
  const t=foundResourceEconomy("s",s),r=ok(t,s,{type:"useFind",id:"feat:rail-one"});expect(q(r.resources,"raw.iron")).toBe(100);expect(r.sim.stock.tools).toBe(s.stock.tools);expect(stageResourceCommand(r.resources,r.sim,{type:"useFind",id:"feat:rail-one"})).toMatchObject({ok:false});
 });
 it("a shared meal and personal meal debit distinct fresh portions, never from reserved batches",()=>{
  let s=fp(sim());const t=foundResourceEconomy("s",s),id=s.fp!.residentId,to=Object.values(s.residents).find(x=>x.id!==id)!.id;
  s={...s,residents:{...s.residents,[id]:{...s.residents[id],needs:{...fullNeeds(),food:12}},[to]:{...s.residents[to],needs:{...fullNeeds(),food:17}}}};
  expect(applyResourceEvent(siteAccess(t,s),[{kind:"debit",ids:["food.grain"],q:1000},{kind:"credit",batch:batchOf("food.fish",1000)}]).ok).toBe(true);
  let r=ok(t,s,{type:"fpTalk",targetId:to,topic:"cheer"});expect(q(r.resources,"food.fish")).toBe(650);expect(r.sim.residents[to].needs!.food).toBe(47);
  r=ok(r.resources,r.sim,{type:"fpNeed",action:{kind:"eat"}});expect(q(r.resources,"food.fish")).toBe(300);expect(q(t,"food.fish")).toBe(1000);
  expect(stageResourceCommand(r.resources,r.sim,{type:"fpNeed",action:{kind:"eat"}},options)).toMatchObject({ok:false});
 });
 it("a nearly full store accepts only part of measured game; re-collect cannot create extra hides",()=>{
  let s=fp(sim());s={...s,wildland:makeWildland(new Uint8Array(WILD_SIDE**2).fill(2),true),fp:{...s.fp!,x:120,y:120,heading:90},wildlifeLoot:{1:{id:1,kind:"deer",x:121,y:120,kg:5,heading:0,until:1000}}};
  const t=foundResourceEconomy("s",s);t.ledger.owners[owner]=[batchOf("food.grain",CAMP_STORE.food*1000-1100)];
  const r=ok(t,s,{type:"fpWildlife",animalId:1,action:"collect"});expect(q(r.resources,"food.meat")).toBe(1100);expect(q(r.resources,"raw.hides")).toBe(110);expect(r.sim.wildlifeLoot![1].kg).toBeCloseTo(3.9);
  expect(stageResourceCommand(r.resources,r.sim,{type:"fpWildlife",animalId:1,action:"collect"},options)).toMatchObject({ok:false});
 });
});
it("a first-person fisher lands fish, not generic grain; the pond remains depleted",()=>{
 let s=sim();const b=building(4,"fisher");b.lot={...b.lot,cx:60};s=fp({...s,buildings:{4:b}});const crew=Object.values(s.residents).find(x=>x.id!==s.fp!.residentId)!;
 s={...s,residents:{...s.residents,[crew.id]:{...crew,job:4}}};const t=foundResourceEconomy("s",s);
 expect(applyResourceEvent(siteAccess(t,s),[{kind:"debit",ids:["food.grain"],q:500000}]).ok).toBe(true);
 const c:Cmd={type:"fpWork",target:{kind:"fieldExtract",buildingId:4,x:60,y:40},quality:1.1};
 const r=ok(t,s,c);expect(q(r.resources,"food.fish")).toBeGreaterThan(0);expect(q(r.resources,"food.grain")).toBe(q(t,"food.grain"));
 expect(r.sim.fieldPatches).toHaveLength(1);expect(r.sim.fieldPatches[0]).toMatchObject({kind:"fishing",phase:"depleted"});
 const r2=stageResourceCommand(r.resources,r.sim,c,options);if(r2.handled&&r2.ok){expect(r2.sim.fieldPatches).toHaveLength(2);expect([r2.sim.fieldPatches[0].x,r2.sim.fieldPatches[0].y]).not.toEqual([r2.sim.fieldPatches[1].x,r2.sim.fieldPatches[1].y]);}
});
it("manually building charges the selected material before progress, preserves its stamp, and refuses an unsupplied dry site",()=>{
 const raw=sim(),b:Building={...building(9,"izba5"),paid:false,state:"building",done:0,labor:100};const s=fp({...raw,buildings:{9:b}});
 const t=foundResourceEconomy("s",s),c:Cmd={type:"fpWork",target:{kind:"building",id:9},quality:1};
 const before=JSON.stringify(t);const denied=stageResourceCommand(t,s,c,{...options,materialFor:()=>({climate:"dry-hot",options:[],localEarth:false})});
 expect(denied).toMatchObject({handled:true,ok:false});expect(JSON.stringify(t)).toBe(before);
 let paid:string|null=null;const r=stageResourceCommand(t,s,c,{...options,materialFor:()=>({climate:"temperate",options:["raw.logs"],localEarth:false}),stamp:(b,id)=>{paid=id;return b}});
 if(!r.handled||!r.ok)throw Error(r.handled?r.reason:"not handled");expect(paid).toBe("raw.logs");expect(r.sim.buildings[9].paid).toBe(true);expect(q(r.resources,"raw.logs")).toBeLessThan(q(t,"raw.logs"));
 const n=ok(r.resources,r.sim,c);expect(q(n.resources,"raw.logs")).toBe(q(r.resources,"raw.logs"));
});
import {BASE_TICK,step} from "./clock";
import {sleepTicksFor} from "./firstPerson";
it("sleep crosses a real V5 midnight exactly once per BASE_TICK and leaves the original stores alone",()=>{
 const s=fp({...sim(),gameMinutes:1070}),t=foundResourceEconomy("s",s);t.gameMinutes=s.gameMinutes;const saved=JSON.stringify(t),total=sleepTicksFor(s.gameMinutes);let ticks=0;
 const r=stageResourceCommand(t,s,{type:"fpNeed",action:{kind:"sleep"}},{...options,stepSleep:(v,x)=>{ticks++;const sim=step(x,true,v);v.gameMinutes=sim.gameMinutes;return {resources:v,sim}}});
 if(!r.handled||!r.ok)throw Error(r.handled?r.reason:"not handled");expect(ticks).toBe(total);expect(r.sim.gameMinutes).toBe(s.gameMinutes+total*BASE_TICK);
 expect(r.resources.economy.lastDay).toBeGreaterThan(t.economy.lastDay);expect(JSON.stringify(t)).toBe(saved);
});

import {produceStep} from "./production";
it("storage-only barns and cellars never offer fake work; employed gardeners actually dry a batch",()=>{
 let s=sim();
 s={...s,buildings:{1:building(1,"barn"),2:building(2,"cellar"),3:building(3,"garden")},progress:{...s.progress,techs:["storage","gardening"]}};
 const t=foundResourceEconomy("s",s);
 expect(resourceWorkRead(t,s,1)).toBeNull();expect(resourceWorkRead(t,s,2)).toBeNull();
 expect(stageResourceCommand(t,s,{type:"resourceWork",id:1,recipeId:"dry"})).toMatchObject({handled:true,ok:false});
 s={...s,residents:Object.fromEntries(Object.values(s.residents).map(r=>[r.id,{...r,job:3,commute:1}])),weather:{...s.weather,now:{...s.weather.now,temp:15}}};
 expect(applyResourceEvent(siteAccess(t,s),[{kind:"debit",ids:["food.grain"],q:10000},{kind:"credit",batch:batchOf("food.fish",10000)}]).ok).toBe(true);
 const r=ok(t,s,{type:"resourceWork",id:3,recipeId:"dry"}),total=(id:string)=>Object.entries(r.resources.ledger.owners).filter(([owner])=>owner.startsWith("s/store/")).flatMap(([,rows])=>rows).reduce((n,b)=>n+(b.itemId===id?b.q:0),0),before=total("food.preserved");
 expect(total("food.fish")).toBe(10000);produceStep(r.sim,10,1,r.resources);
 expect(total("food.fish")).toBe(0);expect(total("food.preserved")).toBe(before+8000);
});
import {FIELD} from "./fields";
import {validResourceEconomy} from "./resourceValidation";
describe("physical crop specialisation",()=>{
 function plot(template:string){
  const s=sim();
  s.gameMinutes=16*1440+180;
  s.progress={...s.progress,techs:["foraging","gardening"]};
  s.buildings={1:building(1,template)};
  s.zones={...s.zones,fields:[{id:2,pts:[[0,0],[100,0],[100,100],[0,100]],area:10000}]};
  s.prod={...s.prod,fields:{2:{year:1,sowH:FIELD.sowHoursHa,harvH:0,reaped:0}}};
  s.weather={...s.weather,now:{...s.weather.now,temp:15}};
  s.residents=Object.fromEntries(Object.values(s.residents).map(r=>[r.id,{...r,job:1,commute:1}]));
  const t=foundResourceEconomy("s",s);
  t.ledger.owners[owner]=[];
  return {s,t};
 }
 it.each([["garden","garden"],["forager","forage"],["gumno","grain"]])("%s defaults to 80/20 and respects explicit and restored orders",(template,food)=>{
  const {s,t}=plot(template),mixed=food+"Mixed";
  const v=resourceWorkRead(t,s,1)!;
  expect(v.current).toBe(mixed);
  expect(v.choices.find(c=>c.id===mixed)?.outputs.map(o=>o.q)).toEqual([800,200]);
  const foodId=food==="grain"?"food.grain":"food.produce";
  for(const order of [mixed,food,"fibre"]){
   const town=order===mixed?structuredClone(t):ok(t,s,{type:"resourceWork",id:1,recipeId:order}).resources;
   const loaded:ResourceTown=JSON.parse(JSON.stringify(town));
   const next=produceStep(s,10,1,loaded),foodQ=q(loaded,foodId),fibreQ=q(loaded,"raw.fibre");
   expect(resourceWorkRead(loaded,next,1)?.current).toBe(order);
   expect(validResourceEconomy(loaded.economy,loaded.ledger,"s",id=>id===1)).toBe(true);
   expect(foodQ+fibreQ).toBeGreaterThan(0);
   expect(next.prod.today[1]??0).toBeCloseTo(foodQ/1000);
   if(order===mixed)expect(Math.abs(foodQ-4*fibreQ)).toBeLessThan(5);
   else expect(order===food?fibreQ:foodQ).toBe(0);
   if(food==="grain"){
    expect(foodQ+fibreQ).toBe(Math.floor(next.prod.fields[2].reaped*1000+1e-8));
    expect(next.prod.flags.rot).toBe(0);
    expect(v.choices.find(c=>c.id==="fibre")?.hours).toBe(1/FIELD.reapKgHour);
   }
   const winter={...s,gameMinutes:25*1440};
   produceStep(winter,10,1,loaded);
   expect(q(loaded,foodId)+q(loaded,"raw.fibre")).toBe(foodQ+fibreQ);
  }
 });
 it("refuses unassigned farm orders and does not gather fibre from an unsown field",()=>{
  const {s,t}=plot("gumno");
  const bare={...s,zones:emptyZones()};
  expect(stageResourceCommand(t,bare,{type:"resourceWork",id:1,recipeId:"fibre"})).toMatchObject({ok:false});
  const v=ok(t,s,{type:"resourceWork",id:1,recipeId:"fibre"}).resources;
  produceStep({...s,prod:{...s.prod,fields:{}}},20,1,v);
  expect(q(v,"raw.fibre")).toBe(0);
 });
 it.each(["garden","gumno"])("keeps the %s food share with no goods space",template=>{
  const {s,t}=plot(template);
  t.ledger.owners[owner]=[batchOf("raw.fibre",CAMP_STORE.goods*1000/ITEM_REGISTRY["raw.fibre"].capacityPerUnit)];
  const before=q(t,"raw.fibre");
  produceStep(s,10,1,t);
  expect(q(t,"food.produce")+q(t,"food.grain")).toBeGreaterThan(0);
  expect(q(t,"raw.fibre")).toBe(before);
 });
 it.each(["field","building"] as const)("uses the same measured harvest for first-person %s work",kind=>{
  const {s,t}=plot("gumno"),active=fp(s);
  const target=kind==="field"?{kind,id:2}:{kind,id:1};
  const r=ok(t,active,{type:"fpWork",target,quality:1});
  const mass=r.sim.prod.fields[2].reaped;
  expect(mass).toBeGreaterThan(0);
  expect(q(r.resources,"raw.fibre")).toBeCloseTo(mass*200,0);
  expect(q(r.resources,"food.grain")+q(r.resources,"raw.fibre")).toBe(Math.floor(mass*1000+1e-8));
  expect(q(t,"raw.fibre")).toBe(0);
 });
});
