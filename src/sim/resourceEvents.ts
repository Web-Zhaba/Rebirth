import {navigationRoads} from "./navigationRoads";
import { ITEM_REGISTRY, fullService } from "./goods";
import { createItemLedger, uint, validBatch } from "./itemLedger";
import { freeQ, FOOD_ORDER } from "./resourceNeeds";
import { storePoints, haulMetres, HAUL, type StorePoint } from "./storage";
import type { Batch, ItemLedgerState, OwnerCapacity, QualityId } from "./itemTypes";
import type { SimState, Stock } from "./types";
import type { StoreGroup } from "./buildings";
export interface ResourceLocation {owner:string;metres:number}
export interface ResourceAccess {state:ItemLedgerState;stores:readonly ResourceLocation[];capacity:OwnerCapacity}
export type TownSpace=Pick<SimState,"roads"|"buildings"|"region">;
type AccessGeometry=Pick<ResourceAccess,"stores"|"capacity">;
const accessGeometry=new WeakMap<readonly StorePoint[],WeakMap<TownSpace["roads"],Map<string,AccessGeometry>>>();
export function townAccess(settlementId:string,state:ItemLedgerState,town:TownSpace,at:[number,number]=[0,0]):ResourceAccess {
  // Both storePoints and the constructed road graph are immutable snapshots.
  // Cache only physical access geometry, never ledger, contents or reservations.
  const roads=navigationRoads(town),points=storePoints(town.buildings),key=settlementId+"/"+at[0]+"/"+at[1];
  let byRoad=accessGeometry.get(points);if(!byRoad){byRoad=new WeakMap();accessGeometry.set(points,byRoad);}
  let origins=byRoad.get(roads);if(!origins){origins=new Map();byRoad.set(roads,origins);}
  let geometry=origins.get(key);
  if(!geometry){
    const prefix=settlementId+"/store/",rooms=new Map(points.map(p=>[prefix+p.id,p.room]));
    const stores=points.map(p=>Object.freeze({owner:prefix+p.id,metres:haulMetres(roads,at,p.at)})).sort((a,b)=>a.metres-b.metres||a.owner.localeCompare(b.owner));
    geometry={stores:Object.freeze(stores),capacity:(owner,group)=>rooms.get(owner)?.[group as StoreGroup]??0};
    // First-person/work sites can produce many distinct positions. Bound this
    // short-lived cache; eviction changes no route, stock or price.
    if(origins.size>=1024)origins.delete(origins.keys().next().value!);
    origins.set(key,geometry);
  }
  return {state,stores:geometry.stores,capacity:geometry.capacity};
}
export function batchOf(itemId:string,q:number,quality:QualityId="normal"):Batch{
  const d=ITEM_REGISTRY[itemId];if(!d||!uint(q)||q===0)throw new RangeError("Invalid item or amount");
  return {itemId,q,...(d.category==="food"?{state:"fresh" as const}:{}),...(d.slot?{state:"new" as const,serviceRemaining:fullService(itemId,quality)*q,...(d.qualities?{quality}:{})}:{})};
}
// Aggregate equivalents may be displayed in old panels only; never feed this projection back to stock writes.
export const LEGACY_FAMILIES:Readonly<Record<keyof Stock,readonly string[]>>=Object.freeze({
  food:FOOD_ORDER,logs:["raw.logs"],planks:["mat.planks"],stone:["raw.stone"],dishes:["goods.dishes"],furniture:["goods.furnishings"],
  clothes:Object.keys(ITEM_REGISTRY).filter(id=>id.startsWith("gear.clothing.")),tools:Object.keys(ITEM_REGISTRY).filter(id=>id.startsWith("gear.tool.")),
});
const LEGACY_KEYS=Object.keys(LEGACY_FAMILIES) as (keyof Stock)[];
const LEGACY_ITEM_FAMILY=new Map<string,keyof Stock>();
const LEGACY_SCALES:Partial<Record<keyof Stock,number>>={};
for(const key of LEGACY_KEYS)for(const id of LEGACY_FAMILIES[key]){
  const scale=ITEM_REGISTRY[id].quantaPerUnit;
  if(LEGACY_SCALES[key]!==undefined&&LEGACY_SCALES[key]!==scale)throw Error("Inconsistent projection units");
  LEGACY_SCALES[key]=scale;LEGACY_ITEM_FAMILY.set(id,key);
}
/** Pure presentation of selected physical owners. No access-distance work,
 * and no per-batch scan of every family. Sum integer quanta before division
 * so the same stores display identically regardless of their haul ordering. */
const zeroProjection=():Stock=>({food:0,logs:0,planks:0,stone:0,dishes:0,furniture:0,clothes:0,tools:0});
const emptyProjection=Object.freeze(zeroProjection());
const singleStoreProjection=new WeakMap<readonly Batch[],Readonly<Stock>>();
function countProjection(s:Stock,rows:readonly Batch[]){
  for(const b of rows){
    const family=LEGACY_ITEM_FAMILY.get(b.itemId);if(!family)continue;
    const total=s[family]+b.q;if(!Number.isSafeInteger(total))throw RangeError("Projection exceeds integer range");s[family]=total;
  }
}
function freezeProjection(s:Stock){
  for(const key of LEGACY_KEYS)s[key]/=LEGACY_SCALES[key]??1;
  return Object.freeze(s);
}
export function projectedStoreStock(state:ItemLedgerState,owners:Iterable<string>):Readonly<Stock>{
  // The camp-only case is common. Every authoritative item move replaces the
  // owner row array, so unchanged backing rows can safely reuse a frozen view.
  if(Array.isArray(owners)&&owners.length===1){
    const rows=state.owners[owners[0]];if(!rows)return emptyProjection;
    const cached=singleStoreProjection.get(rows);if(cached)return cached;
    const out=zeroProjection();countProjection(out,rows);const frozen=freezeProjection(out);
    singleStoreProjection.set(rows,frozen);return frozen;
  }
  const s=zeroProjection();
  for(const owner of owners){const rows=state.owners[owner];if(rows)countProjection(s,rows);}
  return freezeProjection(s);
}
export function projectedStock(access:ResourceAccess):Readonly<Stock>{
  return projectedStoreStock(access.state,access.stores.map(s=>s.owner));
}
export type EconomicMove={kind:"debit";ids:readonly string[];q:number}|{kind:"credit";batch:Batch};
export interface MoveResult {ok:boolean;haulHours:number;missing?:string;changes:{owner:string;itemId:string;q:number}[]}
/** All or nothing bundle, deterministic nearest holds/space. No mutation on missing item, room or bad quantity.
 * Substitutes must use the same physical quantum scale; unlike a legacy scalar credit, output is ALWAYS exact. */
export function applyResourceEvent(a:ResourceAccess,moves:readonly EconomicMove[],preview=false):MoveResult{
  const stores=[...new Map(a.stores.map(s=>[s.owner,s])).values()],fail=(id:string):MoveResult=>({ok:false,haulHours:0,missing:id,changes:[]});
  const state:ItemLedgerState={owners:{},reservations:a.state.reservations},l=createItemLedger(state,ITEM_REGISTRY,a.capacity);
  for(const {owner} of stores)if(a.state.owners[owner])state.owners[owner]=a.state.owners[owner];
  const changes:MoveResult["changes"]=[];let haulHours=0;
  const tally=(s:ResourceLocation,id:string,q:number)=>{haulHours+=Math.abs(q)/ITEM_REGISTRY[id].quantaPerUnit*ITEM_REGISTRY[id].massTonnesPerUnit*s.metres/HAUL.tm;changes.push({owner:s.owner,itemId:id,q});};
  // Spend first so same-group transforms can free space for their exact output.
  for(const move of moves){if(move.kind!=="debit")continue;
    const d=ITEM_REGISTRY[move.ids[0]];if(!uint(move.q)||!d||!move.ids.every(i=>ITEM_REGISTRY[i]?.unit===d.unit&&ITEM_REGISTRY[i].quantaPerUnit===d.quantaPerUnit))return fail("quantity");
    let left=move.q;for(const id of move.ids)for(const s of stores)for(const b of l.read(s.owner)){
      if(!left||b.itemId!==id)continue;const q=Math.min(left,freeQ(state,s.owner,b));
      if(q>0&&l.consume({owner:s.owner,...b},q)){left-=q;tally(s,id,-q);}
    }if(left)return fail(move.ids[0]);
  }
  for(const move of moves){if(move.kind!=="credit")continue;
    const b=move.batch;if(!validBatch(b,ITEM_REGISTRY))return fail("quantity");const d=ITEM_REGISTRY[b.itemId];let left=b.q,service=b.serviceRemaining??0;
    for(const s of stores){
      const occ=l.read(s.owner).reduce((n,x)=>{const other=ITEM_REGISTRY[x.itemId];return n+(other.capacityGroup===d.capacityGroup?x.q/other.quantaPerUnit*other.capacityPerUnit:0);},0);
      const q=Math.min(left,Math.floor((a.capacity(s.owner,d.capacityGroup)-occ)*d.quantaPerUnit/d.capacityPerUnit+1e-8));if(q<=0)continue;
      const used=Number(BigInt(service)*BigInt(q)/BigInt(left));if(!l.putProduction(s.owner,{...b,q,...(b.serviceRemaining!==undefined?{serviceRemaining:used}:{})}))continue;
      left-=q;service-=used;tally(s,b.itemId,q);if(!left)break;
    }if(left)return fail("capacity:"+d.capacityGroup);
  }
  if(!preview)for(const s of stores){if(state.owners[s.owner])a.state.owners[s.owner]=state.owners[s.owner];else delete a.state.owners[s.owner];}
  return {ok:true,haulHours,changes};
}
export function takeAvailable(a:ResourceAccess,ids:readonly string[],q:number){
  if(!uint(q))return 0;let have=0;for(const {owner} of a.stores)for(const b of a.state.owners[owner]??[])if(ids.includes(b.itemId))have+=freeQ(a.state,owner,b);
  const n=Math.min(q,have);return n&&applyResourceEvent(a,[{kind:"debit",ids,q:n}]).ok?n:0;
}
export function creditAvailable(a:ResourceAccess,b:Batch){
  if(!validBatch(b,ITEM_REGISTRY))return 0;
  const slice=(q:number):Batch=>({...b,q,...(b.serviceRemaining!==undefined?{serviceRemaining:Number(BigInt(b.serviceRemaining)*BigInt(q)/BigInt(b.q))}:{})});
  if(applyResourceEvent(a,[{kind:"credit",batch:b}]).ok)return b.q;
  let low=0,high=b.q;while(low<high){const n=low+Math.ceil((high-low)/2);if(applyResourceEvent(a,[{kind:"credit",batch:slice(n)}],true).ok)low=n;else high=n-1;}
  return low&&applyResourceEvent(a,[{kind:"credit",batch:slice(low)}]).ok?low:0;
}
