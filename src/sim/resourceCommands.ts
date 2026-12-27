import {L} from "../i18n";
import type {Cmd} from "./protocol";
import type {ResourceTown} from "./resourceTown";
import {evacuateResourceSite} from "./resourceTown";
import {displayStock,siteAccess} from "./resourceLocal";
import {applyResourceEvent,batchOf,LEGACY_FAMILIES} from "./resourceEvents";
import {startResourceResearch} from "./resourceCampaign";
import {callSettlers,setFormCmd} from "./leverCmds";
import {useFind} from "./items";
import {museumDaily} from "./museum";
import {applyCmd,type CmdOutcome} from "./commands";
import {applyFpTalk} from "./dialogue";
import {performFpNeed,performFpWork,finishFpSleep} from "./firstPerson";
import {burningStructures} from "./people";
import {playerWildlife} from "./wildlifeFight";
import {landPlayerCatch,resourcePlayerPort,ResourceRefusal,takePlayerMeal,type StylePort} from "./resourcePlayerPort";
import {applyGear,resourceBagRead} from "./resourceCommandGear";
import {setResourceWork} from "./resourceCommandWork";
import type {QualityId} from "./itemTypes";
import type {GearOp} from "./resourceRead";
import type {SimState,RoadHouses} from "./types";
import {uint} from "./itemLedger";
import {forkResourceTown} from "./resourceDraft";
import {reveal} from "./admin";
import {grantResourceStock,nextResourceEra,unlockResourceAll} from "./resourceAdmin";
export {resourceBagRead};
export {resourceWorkRead,resourceTechRead} from "./resourceCommandWork";
export type ResourceDirectCommand={type:"resourceGear";op:GearOp}|{type:"resourceWork";id:number;recipeId:string;quality?:QualityId;mode?:string}|{type:"resourceResearch";id:string};
export type StagedResourceCmd={handled:false}|{handled:true;ok:false;reason:string}|({handled:true;resources:ResourceTown}&Extract<CmdOutcome,{ok:true}>);
export interface ResourceCommandOptions extends StylePort {firstPersonEnabled?:boolean;roadHouses?:RoadHouses[];
  stepSleep?:(t:ResourceTown,s:SimState)=>{resources:ResourceTown;sim:SimState}}
const bad=(reason=L("Действие недоступно: проверьте свободные припасы и условия","Action unavailable: check free supplies and prerequisites")):StagedResourceCmd=>({handled:true,ok:false,reason});
// Only geometry, history, appointments and preferences in this allow-list can reach applyCmd outside our transaction.
const ordinary=new Set(["placeBuilding","placeOnFoundation","placeStroke","digFoundation","digStreet","setPriority","callToloka","setSchedule","setFireResponse","setFireDepotRadius","setFirePriority","setRations","setAdultSchool","chooseHead","setGovForm","setTerm","setStaff","setJobPriority","nameStall","recordFinds","addArticles","returnFind","setExhibition","arrangeExhibitions","addClearing","removeClearing","fpEnter","fpExit","fpMove","fpDoor"]);
const geometry=new Set(["addRoad","removeRoad","claimRegionalRoad","removeRegionalRoad","upgradeRoad","addField","removeField","demolish","cancelStroke"]);
const finite=(x:unknown)=>typeof x==="number"&&Number.isFinite(x);
const noStores=Object.freeze({});
function view(t:ResourceTown,s:SimState):SimState{const {inventory:_v1,...fields}=s;return {...fields,stock:displayStock(t,s),stores:noStores};}
function oldGear(t:ResourceTown,s:SimState,op:Extract<Cmd,{type:"inventory"}>["op"]):GearOp|null {
  if(!op)return null;const read=resourceBagRead(t,s,op.id);if(!read)return null;
  if(op.kind==="unequip")return {kind:"unequip",id:op.id,slot:op.slot};
  if(op.kind==="equip")return null; // V1 slot-only selection is ambiguous. Explicit item/state/grade is required.
  if(!("pocket" in op)||!Object.hasOwn(LEGACY_FAMILIES,op.pocket))return null;
  const ids=LEGACY_FAMILIES[op.pocket as keyof typeof LEGACY_FAMILIES];
  const choices=(op.kind==="issue"?read.issuer:read.bag.entries).filter(b=>ids.includes(b.itemId));
  if(choices.length!==1)return null;return {kind:op.kind,id:op.id,item:{...choices[0],q:op.quanta},...(op.kind==="transfer"?{to:op.to}:{})};
}
export function stageResourceCommand(t:ResourceTown,s:SimState,cmd:Cmd|ResourceDirectCommand,opt:ResourceCommandOptions={}):StagedResourceCmd{
  if(!cmd||typeof cmd.type!=="string")return bad();
  if(ordinary.has(cmd.type))return {handled:false};
  if(cmd.type==="setCityIdentity"||cmd.type==="admin"&&cmd.op?.k==="firstPerson")return {handled:false}; // session-level, no resource rewards
  // Dev-only admin operations apply against a detached V5 draft so saves stay valid.
  if(import.meta.env.DEV&&cmd.type==="admin"){
    const op=cmd.op;
    if(!op||typeof op!=="object")return bad(L("Некорректная команда","Invalid command"));
    if(op.k==="finish"||op.k==="free"&&typeof op.on==="boolean")
      return {handled:true,ok:true,resources:forkResourceTown(t),sim:s};
    const v=forkResourceTown(t);
    if(op.k==="stock"){
      if(!grantResourceStock(s,v))return bad(L("Не удалось выдать ресурсы","Could not grant resources"));
      return {handled:true,ok:true,resources:v,sim:view(v,s)};
    }
    if(op.k==="unlock")return {handled:true,ok:true,resources:v,sim:view(v,unlockResourceAll(s))};
    if(op.k==="era")return {handled:true,ok:true,resources:v,sim:view(v,nextResourceEra(s))};
    if(op.k==="form"){
      if(!s.gov)return bad(L("Сначала постройте ратушу","Build a town hall first"));
      const r=setFormCmd(s,s.gov.form==="monarchy"?"republic":"monarchy",true);
      if(!r.ok)return bad(r.reason);
      return {handled:true,ok:true,resources:v,sim:view(v,r.sim)};
    }
    if(op.k==="reveal"){
      const r=reveal(s,op.x,op.y,op.r);
      if(!r.ok)return bad(r.reason);
      return {handled:true,ok:true,resources:v,sim:view(v,r.sim)};
    }
    return bad(L("Неизвестная команда","Unknown command"));
  }
  if(cmd.type==="admin"||cmd.type==="grantSupplies")return bad(L("В этой кампании нет бесплатных припасов или ускоренной стройки","No free supplies or instant construction in this campaign"));
  if(cmd.type==="setTrade"||cmd.type==="recallCaravan")return bad(L("Используйте рынок физических партий","Use the physical batch market"));
  if(cmd.type.startsWith("fp")&&(!import.meta.env.DEV||!opt.firstPersonEnabled))return bad();
  const gp=cmd.type==="resourceGear"?cmd.op:cmd.type==="inventory"?oldGear(t,s,cmd.op):null;
  let v=forkResourceTown(t),sim=view(v,s);
  const done=(r:CmdOutcome):StagedResourceCmd=>r.ok?{...r,handled:true,resources:v,sim:view(v,r.sim)}:{handled:true,...r};
  try{
    if(geometry.has(cmd.type)){
      const r=applyCmd(sim,cmd as Cmd,opt.roadHouses,opt.firstPersonEnabled);if(!r.ok)return done(r);
      // A road reconcile can orphan several sites. Remove each from subsequent destination candidates.
      let bmap=sim.buildings;
      for(const b of Object.values(sim.buildings))if(!r.sim.buildings[b.id]){
        if(!evacuateResourceSite(v,{...sim,buildings:bmap},b))return bad(L("Склад занят: освободите место или завершите поставку","Store occupied: free space or complete delivery first"));
        bmap={...bmap};delete bmap[b.id];}
      return done(r);
    }
    if(cmd.type==="resourceGear"||cmd.type==="inventory")return gp&&applyGear(v,sim,gp)?done({ok:true,sim}):bad(L("Выберите конкретную доступную партию и количество","Choose an available item batch and quantity"));
    if(cmd.type==="resourceWork")return setResourceWork(v,sim,cmd.id,cmd.recipeId,cmd.quality,cmd.mode)?done({ok:true,sim}):bad();
    if(cmd.type==="startResearch"||cmd.type==="queueResearch"||cmd.type==="resourceResearch"){
      const next=startResourceResearch(sim,cmd.type==="resourceResearch"?cmd.id:cmd.techId);return next?done({ok:true,sim:next}):bad();}
    if(cmd.type==="cancelResearch"){const p=sim.progress,r=p.research,id=cmd.techId;if(r.active?.techId!==id&&!r.queue.includes(id))return bad();
      return done({ok:true,sim:{...sim,progress:{...p,research:{active:r.active?.techId===id?null:r.active,queue:r.queue.filter(x=>x!==id)}}}});}
    if(cmd.type==="callSettlers"){const a=siteAccess(v,sim);
      return done(callSettlers(sim,(kg,pieces)=>applyResourceEvent(a,[{kind:"debit",ids:LEGACY_FAMILIES.food,q:Math.ceil(kg*1000)},{kind:"debit",ids:["goods.dishes","goods.furnishings",...LEGACY_FAMILIES.clothes],q:pieces}]).ok));}
    if(cmd.type==="useFind"){const r=useFind(sim,cmd.id,at=>applyResourceEvent(siteAccess(v,sim,at),[{kind:"credit",batch:batchOf("raw.iron",100)}]).ok);return done(r.ok?{ok:true,sim:museumDaily(r.sim)}:r);}
    const port=()=>resourcePlayerPort(v,opt);
    if(cmd.type==="fpWildlife"){if(!Number.isInteger(cmd.animalId)||!["attack","collect"].includes(cmd.action))return bad();
      return done(playerWildlife(sim,cmd.animalId,cmd.action,(kg,at)=>landPlayerCatch(v,sim,kg,at)));}
    if(cmd.type==="fpTalk"){if(!Number.isInteger(cmd.targetId)||!["life","work","news","favor","turnin","cheer"].includes(cmd.topic))return bad();
      return done(applyFpTalk(sim,cmd.targetId,cmd.topic,cmd.acceptFavor===true,(kg,at)=>takePlayerMeal(v,sim,at,kg)));}
    if(cmd.type==="fpWork"){const x=cmd.target;if(!x||!finite(cmd.quality))return bad();
      const valid=x.kind==="forage"||x.kind==="fieldTend"?Number.isInteger(x.patchId):x.kind==="brushwood"?[x.x,x.y,x.hitX,x.hitY].every(finite):x.kind==="fieldExtract"?Number.isInteger(x.buildingId)&&finite(x.x)&&finite(x.y):["field","road","building","clearing"].includes(x.kind)&&"id" in x&&Number.isInteger(x.id);
      if(!valid)return bad();return done(performFpWork(sim,x,cmd.quality,port()));}
    if(cmd.type==="fpNeed"){
      const a=cmd.action;if(!a||!["eat","sleep","rest","warm","socialize"].includes(a.kind)||(a.kind==="socialize"||a.buildingId!==undefined)&&!Number.isInteger(a.buildingId))return bad();
      const r=performFpNeed(sim,a,port());if(!r.ok||!r.sleepTicks)return done(r);
      if(!opt.stepSleep)return bad(L("Сон требует действующих часов кампании","Sleeping requires the campaign clock"));
      // Sleeping runs normal V5 days. Detach sparse bags as the clock may issue or inherit on any page.
      v=forkResourceTown(v);sim=r.sim;for(let i=0;i<r.sleepTicks;i++){const tick=opt.stepSleep(v,sim);v=tick.resources;sim=tick.sim;
        if(a.buildingId&&burningStructures(sim.weather.fire)?.has(a.buildingId))return done({ok:true,sim,detail:L("Пожар! Пора выйти из дома","Fire! Leave the house")});}
      return done({ok:true,...finishFpSleep(view(v,sim),a.buildingId)});
    }
    return bad(L("Для команды нет физического правила","No physical rule is available for this command"));
  }catch(e){if(e instanceof ResourceRefusal)return bad(e.message);throw e;}
}
