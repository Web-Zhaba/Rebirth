import type {ItemDef,ItemRegistry,StockView,Unit} from "../sim/itemTypes";
import type {IconName} from "./icons";

const HUD_GROUPS = [
  ["food","food","Еда","Food","kg"],
  ["wood","log","Древесина","Timber","m3"],
  ["bulk","stone","Тяжёлые материалы","Heavy materials","t"],
  ["materials","cloth","Материалы","Materials","kg"],
  ["goods","wares","Товары","Goods","piece"],
  ["clothing","shirt","Одежда","Clothing","piece"],
  ["tool","toolbox","Инструменты","Tools","piece"],
  ["issue","equipment","Снаряжение","Equipment","piece"],
] as const satisfies readonly (readonly [string,IconName,string,string,Unit])[];

const ESSENTIALS=new Set(["food.grain","raw.logs","mat.planks","raw.stone"]);

// Group by physical unit first. Catalog categories such as raw and intermediate mix units.
function hudGroup(d:ItemDef):typeof HUD_GROUPS[number][0]{
  switch(d.unit){
    case "kg":return d.category==="food"?"food":"materials";
    case "m3":return "wood";
    case "t":return "bulk";
    case "piece":
      if(d.category!=="gear")return "goods";
      return d.slot==="clothing"||d.slot==="tool"?d.slot:"issue";
  }
}

/** Current-era catalog rows include zero stock and acquired future-era goods stay visible.
 * A partial read can identify known items, but cannot establish a group total. */
export function hudGroups(registry:ItemRegistry,era:number,stock:StockView){
  const sums=new Map(stock.rows.map(x=>[x.itemId,x.q]));
  const catalog=Object.values(registry).filter(d=>d.era<=era||sums.has(d.id));
  return HUD_GROUPS.map(([id,icon,ru,en,unit])=>{
    const rows=catalog.filter(d=>hudGroup(d)===id).map(d=>{
      const q=sums.get(d.id)??(stock.truncated?null:0);
      return {d,q,missing:q===0&&ESSENTIALS.has(d.id)};
    });
    const total=stock.truncated?null:rows.reduce((n,{d,q})=>n+(q??0)/d.quantaPerUnit,0);
    return {id,icon,ru,en,unit,total,rows};
  }).filter(g=>g.rows.length);
}
export type HudGroup=ReturnType<typeof hudGroups>[number];
