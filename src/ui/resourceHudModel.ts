import type {ItemDef,ItemRegistry,StockView} from "../sim/itemTypes";
import type {IconName} from "./icons";

/** Order follows the old bar: food, timber, stone, other materials, finished goods.
 * Group by catalog identity, not warehouse slot equivalents or mixed physical units. */
export const HUD_GROUPS = [
  ["food","food","Еда","Food"],
  ["raw","log","Сырьё","Raw materials"],
  ["intermediate","planks","Материалы","Materials"],
  ["consumer","wares","Бытовые изделия","Household goods"],
  ["clothing","shirt","Одежда","Clothing"],
  ["tool","toolbox","Инструменты","Tools"],
  ["issue","layers","Оснащение","Equipment"],
] as const satisfies readonly (readonly [string,IconName,string,string])[];
export const hudGroup=(d:ItemDef)=>d.category==="gear"?(d.slot==="clothing"||d.slot==="tool"?d.slot:"issue"):d.category;

/** Current-era catalog rows include zero stock; any acquired future-era article also remains visible.
 * When a response is truncated, absence is unknown rather than zero. */
export function hudGroups(registry:ItemRegistry,era:number,stock:StockView){
  const sums=new Map(stock.rows.map(x=>[x.itemId,x.q]));
  return HUD_GROUPS.map(([id,icon,ru,en])=>({
    id,icon,ru,en,rows:Object.values(registry)
      .filter(d=>hudGroup(d)===id&&(d.era<=era||sums.has(d.id)))
      .map(d=>({d,q:sums.get(d.id)??(stock.truncated?null:0)}))
  })).filter(g=>g.rows.length);
}
export function hudTotals(registry:ItemRegistry,stock:StockView){
  const byId=new Map(stock.rows.map(b=>[b.itemId,b.q]));
  const known=(id:string)=>byId.get(id)??(stock.truncated?null:0);
  let food=0,pieces=0;
  for(const [id,q] of byId){const d=registry[id];if(!d)continue;
    if(d.category==="food"&&d.unit==="kg")food+=q/d.quantaPerUnit;
    if((d.category==="consumer"||d.category==="gear")&&d.unit==="piece")pieces+=q/d.quantaPerUnit;
  }
  return {food:stock.truncated?null:food,pieces:stock.truncated?null:pieces,logs:known("raw.logs"),planks:known("mat.planks"),stone:known("raw.stone")};
}

// The on-map rail is an inventory, not the catalog: all holdings stay immediately available,
// and the essential building inputs still show a literal zero when they run out.
const SIDEBAR_ICONS:Readonly<Record<string,IconName>>={"raw.logs":"log","raw.stone":"stone","mat.planks":"planks","goods.dishes":"wares","goods.furnishings":"chair"};
const ALWAYS_VISIBLE=new Set(["food.grain","raw.logs","mat.planks","raw.stone"]);
export function hudSidebarRows(registry:ItemRegistry,era:number,stock:StockView){
  return hudGroups(registry,era,stock).flatMap(g=>g.rows.filter(({d,q})=>
    (q!==null&&q>0)||ALWAYS_VISIBLE.has(d.id)).map(row=>({...row,icon:SIDEBAR_ICONS[row.d.id]??g.icon})));
}