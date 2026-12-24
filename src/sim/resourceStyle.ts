import type {WorldSettlement} from "./worldTypes";
import type {Building,SimState} from "./types";
import type {ResourceTown} from "./resourceTown";
import {cultureRole} from "../buildings/cultureRole";
import {planLocalStyle,stampPaidStyle,isStyleStamp} from "./cultureStamp";
import type {StyleVariant} from "./cultureCatalog";
import {freeQ} from "./resourceNeeds";
import {siteAccess,displayStock} from "./resourceLocal";
import {applyResourceEvent} from "./resourceEvents";
import {ITEM_REGISTRY} from "./goods";
import {qkey} from "./zones";
import {isEraId} from "./epochDefs";

export type LocalCulture=Pick<WorldSettlement,"cultureId"|"eraId"|"lngLat">;
function available(v:ResourceTown,s:SimState,at:[number,number]){
  const access=siteAccess(v,s,at);
  const items=[...new Set(access.stores.flatMap(({owner})=>(v.ledger.owners[owner]??[]).filter(x=>freeQ(v.ledger,owner,x)>0).map(x=>x.itemId)))];
  return {access,items};
}
/** A single plan per bill: stock changes during payment must not change its
 * material/visual identity. Upgrades and historic foundations retain old forms. */
export function physicalStyle(v:ResourceTown,town:SimState,culture:LocalCulture){
  const plans=new Map<number,StyleVariant|null>();
  function planFor(b:Building){
    if(plans.has(b.id))return plans.get(b.id)!;
    const role=cultureRole(b.template),biomeKey=town.weather.site?.biome;
    if(!biomeKey||!role||!isEraId(town.progress.era)||b.styleId||b.foundationId){plans.set(b.id,null);return null;}
    const {items}=available(v,town,[b.lot.cx,b.lot.cy]);
    const cells=[[b.lot.cx,b.lot.cy],...b.footprint];
    const localEarth=cells.every(([x,y])=>{const t=town.zones.terrain[qkey(x,y)];return !!t&&Number.isFinite(t.slope)&&t.slope>=0&&t.slope<=10&&(t.land==="meadow"||t.land==="forest");});
    const plan=planLocalStyle({...culture,eraId:town.progress.era},role,{biomeKey,localEarth,available:items,elevationM:town.weather.site?.elev});
    plans.set(b.id,plan);return plan;
  }
  return {materialFor:(b:Building)=>planFor(b)?.materials??null,
    stamp:(b:Building,paidItem:string|null)=>{const plan=planFor(b);return plan?{...b,...stampPaidStyle(plan,paidItem)}:b;}};
}
/** Existing tents can be moved by their household without rebuying the frame.
 * New frames cost 0.02 tonnes of real structural material. No unmeasured earth
 * or fake purchased shelter: if even that is unavailable the family waits. */
export function resourceShelters(v:ResourceTown,previous:SimState,town:SimState,culture:LocalCulture):SimState {
  const biomeKey=town.weather.site?.biome;
  if(!biomeKey||!isEraId(town.progress.era)||previous.households===town.households&&previous.weather.site?.biome===biomeKey)return town;
  let households=town.households;
  for(const [key,h] of Object.entries(town.households)){
    const shelter=h.shelter,old=previous.households[Number(key)]?.shelter;
    if(!shelter||shelter===old&&!!shelter.styleId&&!!shelter.materialProfileId||isStyleStamp(shelter))continue;
    let stamp=old&&old.kind===shelter.kind&&isStyleStamp(old)?{styleId:old.styleId,materialProfileId:old.materialProfileId}:null;
    if(!stamp){
      const {access,items}=available(v,town,[shelter.x,shelter.y]);
      const plan=planLocalStyle({...culture,eraId:town.progress.era},"shelter",{biomeKey,localEarth:false,available:items,elevationM:town.weather.site?.elev});
      if(plan)for(const id of plan.materials.options){
        const d=ITEM_REGISTRY[id],q=Math.ceil(.02/d.massTonnesPerUnit*d.quantaPerUnit);
        if(applyResourceEvent(access,[{kind:"debit",ids:[id],q}]).ok){stamp=stampPaidStyle(plan,id);break;}
      }
    }
    if(households===town.households)households={...households};
    households[h.id]=stamp?{...h,shelter:{...shelter,...stamp}}:{...h,shelter:undefined};
  }
  return households===town.households?town:{...town,households,stock:displayStock(v,town)};
}
