import { L } from "../i18n";
import type { FpResourcePort } from "./firstPerson";
import { landFieldCrop, type ResourceTown } from "./resourceTown";
import {assignFields,fieldCentroid} from "./fields";
import {actualWork,autoStation,siteAccess,displayStock} from "./resourceLocal";
import {applyResourceEvent,batchOf,creditAvailable,LEGACY_FAMILIES} from "./resourceEvents";
import {ITEM_REGISTRY} from "./goods";
import {RECIPE_BY_ID} from "./resourceRecipes";
import {payConstructionBill,type PhysicalConstruction} from "./resourceConstruction";
import {describeMissing} from "./resourceViews";
import {serveFood} from "./resourceNeeds";
import type {SimState} from "./types";
export class ResourceRefusal extends Error {}
export type StylePort=Pick<PhysicalConstruction,"materialFor"|"stamp">;
export function resourcePlayerPort(t:ResourceTown,style?:StylePort):FpResourcePort {
  return {
    store:(s,output)=>({
      get stock(){return displayStock(t,s)}, stores:Object.freeze({}),
      put:(family,amount,at)=>{
        if(!output||!LEGACY_FAMILIES[family].includes(output))throw new ResourceRefusal(L("Не определён вид продукции","Output item not identified"));
        const scale=ITEM_REGISTRY[output].quantaPerUnit,q=Math.floor(amount*scale+1e-8);
        return {stored:q>0?creditAvailable(siteAccess(t,s,at),batchOf(output,q))/scale:0,haul:0};
      },
      take:(family,amount,at)=>{
        const ids=LEGACY_FAMILIES[family],scale=ITEM_REGISTRY[ids[0]].quantaPerUnit,q=Math.ceil(amount*scale-1e-8),a=siteAccess(t,s,at);
        if(family==="food"){if(!takePlayerMeal(t,s,at,amount))throw new ResourceRefusal(L("Нет свободной порции","No unreserved portion"));return {taken:q/scale,haul:0};}
        const r=applyResourceEvent(a,[{kind:"debit",ids,q}]);if(!r.ok)throw new ResourceRefusal(L("Припасы недоступны","Supplies unavailable"));
        return {taken:q/scale,haul:r.haulHours};
      },
    }),
    reap:(s,f,kg)=>{
      const farm=assignFields(s.zones.fields,s.buildings).get(f.id);
      return landFieldCrop(t,siteAccess(t,s,fieldCentroid(f)),farm===undefined?undefined:s.buildings[farm],kg);
    },
    construction:(s,b,m)=>{const bill=payConstructionBill({resources:t,town:s,...style},b,m);return bill?{b:bill.styled&&style?.stamp?style.stamp(b,bill.paidItem):b,hand:bill.hand,haul:bill.haul}:null;},
    work:(s,b,h,season,field,wild,ripe)=>{
      const id=autoStation(t,b),mixed=id&&RECIPE_BY_ID.get(id)?.outputs.some(o=>o.byproduct);
      // The optional fibre lot can be clipped by goods capacity. Report the actual storage delta.
      const fibre=()=>siteAccess(t,s).stores.reduce((n,x)=>n+(t.ledger.owners[x.owner]??[]).reduce((m,b)=>m+(b.itemId==="raw.fibre"?b.q:0),0),0);
      const before=mixed?fibre():0,out=id&&actualWork(t,s,b,id,h,season,field,wild,ripe);
      if(!id||!out)return {ok:false,detail:L("Нет доступной работы","No work available"),made:0};
      if(out.missing&&out.missing.code!=="labor")return {ok:false,detail:describeMissing(out.missing),made:0};
      const o=RECIPE_BY_ID.get(id)!.outputs[0],d=o&&ITEM_REGISTRY[o.itemId],made=d?out.cycles*o.q/d.quantaPerUnit:out.cycles;
      const delta=mixed&&made?fibre()-before:0;
      const detail=made&&d?L(d.names.ru,d.names.en)+": +"+made:L("Часы работы учтены","Work hours recorded");
      return {ok:true,made:id==="fibre"?0:made,detail:delta?detail+L(` · Волокно: +${delta/1000} кг`,` · Fibre: +${delta/1000} kg`):detail};},
  };
}
export function takePlayerMeal(t:ResourceTown,s:SimState,at:[number,number],kg:number){
  const a=siteAccess(t,s,at),q=Math.ceil(kg*1000-1e-8);
  if(!applyResourceEvent(a,[{kind:"debit",ids:LEGACY_FAMILIES.food,q}],true).ok)return false;
  return serveFood(t.ledger,a.stores.map(p=>p.owner),q).servedQ===q;
}
// The uncollected fraction stays on the animal. Never derive hides for meat rejected by a full store.
export function landPlayerCatch(t:ResourceTown,s:SimState,kg:number,at:[number,number]){
  const a=siteAccess(t,s,at),q=Math.floor(kg*1000+1e-7);if(!q)return 0;
  const got=creditAvailable(a,batchOf("food.meat",q)),hides=Math.floor(got/10);
  if(hides)creditAvailable(a,batchOf("raw.hides",hides));return got/1000;
}
