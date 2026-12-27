import { createItemLedger } from "./itemLedger";
import { discardBagV2,hasBagV2,inheritBagV2,readBagV2 } from "./inventoryV2";
import { ITEM_REGISTRY, needsAt, NEED_PER_PERSON } from "./goods";
import { BUILDINGS, type Materials } from "./buildings";
import { batchOf,creditAvailable,projectedStoreStock,townAccess,takeAvailable,applyResourceEvent } from "./resourceEvents";
import { crewToolWork,clotheDay,freeQ,serveFood,spoilFoodDay,toolWork } from "./resourceNeeds";
import { heatBuildings,setupWork,workResourceTown,workplaceRecipe, type ResourceTown } from "./resourceTown";
import { RECIPE_BY_ID } from "./resourceRecipes";
import { storePoints,type StorePoint } from "./storage";
import { forageKg, foodPerDay, lotFront } from "./people";
import { shelterDoor } from "./shelters";
import { dayOf } from "./time";
import { residentWorkFactor,MOOD_NEUTRAL } from "./needs";
import { SERVICE } from "./services";
import type { SimState,Building,Stock } from "./types";
import type { Batch,ItemLedgerState } from "./itemTypes";
import type { EraId } from "./epochDefs";
export function siteAccess(v:ResourceTown,s:SimState,at?:[number,number]){return townAccess(v.settlementId,v.ledger,s,at);}
type Projection={settlementId:string;points:readonly StorePoint[];owners:string[];rows:(readonly Batch[]|undefined)[];stock:Readonly<Stock>};
const recentProjection=new WeakMap<ItemLedgerState,Projection>();
export function displayStock(v:Pick<ResourceTown,"settlementId"|"ledger">,s:Pick<SimState,"buildings">):Readonly<Stock>{
  const points=storePoints(s.buildings),prior=recentProjection.get(v.ledger);
  const same=prior?.settlementId===v.settlementId&&prior.points===points;
  // Each authoritative movement replaces owner row arrays, whether local or traded.
  // A new/closed physical store invalidates points; reservations don't change total stock.
  if(same&&prior.rows.every((row,i)=>row===v.ledger.owners[prior.owners[i]]))return prior.stock;
  const owners=same?prior.owners:points.map(p=>v.settlementId+"/store/"+p.id);
  const stock=projectedStoreStock(v.ledger,owners);
  recentProjection.set(v.ledger,{settlementId:v.settlementId,points,owners,rows:owners.map(o=>v.ledger.owners[o]),stock});
  return stock;
}
export function autoStation(v:ResourceTown,b:Building){
  if(v.economy.work[b.id])return v.economy.work[b.id].recipe;
  const first=BUILDINGS[b.template]?.resourceRecipes?.[0];if(!first)return;
  // Wildcard catalog rows never choose an arbitrary item. Start with the workshop's simplest reachable role.
  const id=first==="fittings"?"make.gear.tool.workshop.simple":first;
  return setupWork(v.economy,b,id)?id:undefined;
}
export function residentToolHours(v:ResourceTown,s:SimState,b:Building,roster:readonly number[],effectiveHours:number){
  const access=siteAccess(v,s,lotFront(b)),owners=access.stores.map(s=>s.owner),purpose=b.zone==="craft"?"workshop":"field";
  // Carry sub-centihours between workers/ticks without a per-resident record.
  const k="tools/"+b.id;let carry=v.economy.serviceCarry[k]??0,h=0,missing=false;
  const consume=(work:(id:number,n:number)=>ReturnType<typeof toolWork>)=>{
    for(const id of roster){carry+=effectiveHours*100/roster.length;const n=Math.floor(carry+1e-10);carry=Math.max(0,carry-n);
      const w=work(id,n);h+=w.effectiveHours;missing||=w.uncovered>0;}
  };
  if(roster.length>1)crewToolWork(v.ledger,owners,v.inventory,purpose,consume);
  else consume((id,n)=>toolWork(v.ledger,owners,v.inventory,id,purpose,n));
  v.economy.serviceCarry[k]=carry;return {hours:h,missing};
}
// Called after weather, administrative efficiency, first-person exclusions and the real crew split were computed.
export function actualWork(v:ResourceTown,s:SimState,b:Building,id:string,h:number,season:number,fieldFactor:number,wildFactor:number,ripe:boolean){
  const base=RECIPE_BY_ID.get(id);if(!base)return;
  const r=workplaceRecipe(b,base);
  const rule=BUILDINGS[b.template],site=b.site;
  // Local source conditions for new industrial modes use surveyed ground (or an already-built quarry/garden).
  // An archaeological find/foreign supplier is never required: existing quarries can recover a small iron stream.
  const land=!!site&&site.water<.5;
  const siteOK:Readonly<Record<string,boolean>>={plants:land||rule.resourceSite==="plants",fruit:ripe,water:(site?.water??0)>=(rule.needs?.water??.05),
    forest:(site?.forest??0)>0,flowers:land||rule.resourceSite==="flowers",earth:land,mineral:land,stone:land||rule.resourceSite==="stone",salvage:land||rule.resourceRecipes?.includes("stone")===true,pasture:land};
  const sourceCycles:Record<string,number>={};if(r.site&&siteOK[r.site])sourceCycles[r.site]=1_000_000;
  // Timber/fish and forager deplete the real plot. Stock harvest and game landings are handled in production's existing branches.
  const factor=(r.site==="forest"?(site?.forest??0):1)*fieldFactor*wildFactor;
  return workResourceTown(v,s,b,{era:s.progress.era as EraId,techs:s.progress.techs,season:season as 0|1|2|3,hours:Math.max(0,h*factor),sourceCycles,interval:Math.floor(s.gameMinutes/60)});
}
export function householdResources(v:ResourceTown,s:SimState,heat:ReadonlyMap<number,number>,brushM3:number){
  const camp=siteAccess(v,s),day=dayOf(s.gameMinutes),ids=Object.keys(s.households).map(Number).sort((a,b)=>a-b);
  const served=new Map<number,number>(),coats=new Map<number,number>(),cold=new Set<number>();let spoiledQ=0;
  if(day<=v.economy.lastDay)throw new Error("Resource midnight already settled");
  v.economy.lastDay=day;
  const forage=Math.round(forageKg(s)*1000),wood=Math.round(brushM3*1000);if(forage>0)creditAvailable(camp,batchOf("food.produce",forage));if(wood>0)creditAvailable(camp,batchOf("raw.logs",wood));
  const foodQ=Math.round(foodPerDay(s.residents,s.gameMinutes,s.levers,s.weather)*1000),totalPop=ids.reduce((n,id)=>n+s.households[id].members.length,0);
  const available=camp.stores.reduce((n,st)=>n+(v.ledger.owners[st.owner]??[]).reduce((a,b)=>a+(ITEM_REGISTRY[b.itemId].category==="food"?freeQ(v.ledger,st.owner,b):0),0),0),target=Math.min(foodQ,available);
  let eaten=0,head=0,quota=0,shops=0;
  for(const r of Object.values(s.residents)){const b=r.job&&s.buildings[r.job];if(b&&b.state==="active"&&b.zone==="trade")shops+=12*(1+SERVICE.literateBoost*r.school/100)*residentWorkFactor(r,s.households[r.household]?.mood??MOOD_NEUTRAL);}
  for(let k=0;k<ids.length;k++){const id=ids[(k+day)%ids.length],h=s.households[id],home=h.home===null?undefined:s.buildings[h.home];
    const a=siteAccess(v,s,home?lotFront(home):shelterDoor(h)??[0,0]),owners=a.stores.map(x=>x.owner);
    head+=h.members.length;const cumulative=totalPop?Math.round(target*head/totalPop):0;eaten+=serveFood(v.ledger,owners,cumulative-quota).servedQ;quota=cumulative;
    const heatQ=Math.round((heat.get(id)??0)*1000);if(heatQ&&heatBuildings(a,heatQ)<1)cold.add(id);
    const access=k<Math.floor(shops),level=home?.level??1;let supplied=0;
    for(const person of h.members){
      // People on their own meals still wear clothing; only the needs update skips an active avatar.
      const clothes=clotheDay(v.ledger,access?owners:[],v.inventory,person,cold.has(id));supplied+=clothes.served;
      if(clothes.coatShare)coats.set(person,clothes.coatShare);
    }
    const sought=needsAt(level);let ratio=h.members.length?supplied/h.members.length:0;
    for(const g of sought){if(g==="clothes")continue;
      const key=id+"/"+g,acc=(v.economy.serviceCarry[key]??0)+h.members.length*NEED_PER_PERSON[g],due=Math.floor(acc+1e-10);
      v.economy.serviceCarry[key]=Math.max(0,acc-due);
      const accepted=g==="dishes"?["goods.dishes","goods.massHousehold"]:["goods.furnishings","goods.massHousehold"];
      const has=owners.some(o=>v.ledger.owners[o]?.some(b=>accepted.includes(b.itemId)&&freeQ(v.ledger,o,b)>0));
      ratio+=access?(due?takeAvailable(a,accepted,due)/due:Number(has)):0;
    }
    served.set(id,ratio/sought.length);
  }
  for(const p of storePoints(s.buildings)){const keeps=BUILDINGS[s.buildings[p.id]?.template??""]?.keeps;
    spoiledQ+=spoilFoodDay(v.ledger,v.settlementId+"/store/"+p.id,s.weather,keeps==="cool"?"cool":keeps==="dry"?"dry":"open",v.economy.rotCarry);}
  return {fed:foodQ?eaten/foodQ:1,cold,served,coats,spoiledQ,region:undefined,tradedRegion:undefined};
}
export function townPhysicalPorts(v:ResourceTown,s:SimState){
  const toQ=(n:number)=>Math.max(0,Math.round(n*1000));
  return {
    estate:(resident:number,heir:number|null,reason:"death"|"departure")=>{
      const inv=v.inventory;if(!hasBagV2(inv,resident))return;
      if(heir!==null&&inheritBagV2(inv,resident,heir))return;
      if(reason==="death"){
        // Unclaimed property remains a physical estate, never minted into spendable stock.
        const items=readBagV2(inv,resident),owner=v.settlementId+"/service/estates",tmp={owners:{[owner]:v.ledger.owners[owner]??[]},reservations:v.ledger.reservations},l=createItemLedger(tmp,ITEM_REGISTRY);
        for(const x of [...items.entries,...Object.values(items.worn??{}).map(g=>({...g,q:1}))])if(!l.putProduction(owner,x))throw new Error("Cannot settle resident estate");
        v.ledger.owners[owner]=tmp.owners[owner];
      }
      // A departing family physically leaves the economy with its own possessions.
      discardBagV2(inv,resident);
    },
    chargeStone:(e:SimState["roads"]["edges"][number],t:number)=>{
      const p=s.roads.nodes[e.a],z=s.roads.nodes[e.b];if(!p||!z)return false;
      return applyResourceEvent(siteAccess(v,s,[(p.x+z.x)/2,(p.y+z.y)/2]),[{kind:"debit",ids:["raw.stone"],q:Math.ceil(t*1000-1e-10)}]).ok;
    },
    creditWood:(at:[number,number],m3:number)=>{
      const k="clearing/"+at.join("/"),n=(v.economy.serviceCarry[k]??0)+m3*1000,q=Math.floor(n);
      v.economy.serviceCarry[k]=n-q;if(q)creditAvailable(siteAccess(v,s,at),batchOf("raw.logs",q));
    },
    repair:(b:Building,m:Materials)=>{
      const a=siteAccess(v,s,lotFront(b)),out=[["raw.logs",m.logs],["mat.planks",m.planks],["raw.stone",m.stone]] as const;
      let fraction=1;
      for(const [id,n] of out)if(n>0){const free=a.stores.reduce((v,p)=>v+(a.state.owners[p.owner]??[]).reduce((v,b)=>v+(b.itemId===id?freeQ(a.state,p.owner,b):0),0),0);fraction=Math.min(fraction,free/(n*1000));}
      if(!fraction)return 0;
      const ok=applyResourceEvent(a,out.map(([id,n])=>({kind:"debit",ids:[id],q:Math.ceil(n*1000*fraction-1e-9)}))).ok;
      return ok?fraction:0;
    },
    provisions:(kind:"leave"|"arrive",kg:number,at:[number,number])=>{
      const a=siteAccess(v,s,at),q=toQ(kg);
      if(q>0){if(kind==="arrive")creditAvailable(a,batchOf("food.preserved",q));else serveFood(v.ledger,a.stores.map(s=>s.owner),q);}
      return displayStock(v,s);
    },
  };
}


export function eveningResourceWork(v:ResourceTown,s:SimState,progressPieces:number){
  // Residents already supplied evening labour. An actual shirt requires cloth, just like a workshop does.
  if(!(progressPieces>0)||!Number.isFinite(progressPieces))return s;const a=siteAccess(v,s),k="evening/shirt";
  const cloth=a.stores.some(p=>a.state.owners[p.owner]?.some(b=>b.itemId==="mat.cloth"&&freeQ(a.state,p.owner,b)>0));if(!cloth)return s;
  const n=(v.economy.serviceCarry[k]??0)+progressPieces;const ready=Math.floor(n);v.economy.serviceCarry[k]=n-ready;
  if(!ready)return s;
  let done=0;for(;done<ready;done++){const ok=applyResourceEvent(a,[{kind:"debit",ids:["mat.cloth"],q:1000},{kind:"credit",batch:batchOf("gear.clothing.shirt",1)}]);if(!ok.ok)break;}
  return done?{...s,stock:displayStock(v,s),prod:{...s.prod,today:{...s.prod.today,0:(s.prod.today[0]??0)+done}}}:s;
}

