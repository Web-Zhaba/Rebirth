import { L } from "../i18n";
import { ITEM_REGISTRY } from "./goods";
import type { Batch } from "./itemTypes";
import { consumptionPlan, type DemandPopulation } from "./resourceNeeds";
import type { MissingReason } from "./resourceRecipes";
export function stockFoodDays(s:DemandPopulation,batches:readonly Batch[]):number|null{
  const c=consumptionPlan(s);if(!c.foodQ)return null;return batches.reduce((n,x)=>n+(c.accepted.includes(x.itemId)?x.q:0),0)/c.foodQ;
}
export function describeMissing(reason:MissingReason):string{
  const d=reason.id?ITEM_REGISTRY[reason.id]:null,what=d?L(d.names.ru,d.names.en):"";
  switch(reason.code){
    case "input":return what?L("Не хватает: "+what,"Missing: "+what):L("Не хватает сырья","Missing ingredients");
    case "era":return L("Нужна следующая эпоха","A later era is required");case "research":return L("Не изучена технология","Knowledge not yet researched");
    case "capacity":return L("Нет места на подходящем складе","No room in a suitable store");case "quality":return L("Этот ранг пока недоступен","This quality is unavailable");
    case "site":return L("Нет подходящего местного источника","No suitable local source");case "role":return L("Нужна другая профессия","A different profession is needed");
    case "season":return L("Не сезон","Out of season");case "labor":return L("Работа ещё идёт","Work in progress");
    case "power":return L("Не хватает мощности","Insufficient power");case "machine":return L("Не установлено оборудование","Equipment not installed");
    case "maintenance":return L("Требуется исправное оборудование","Working equipment is required");case "invalid":return L("Недопустимый заказ","Invalid order");
  }
}
