import type { Stock } from "./types";
import type { StoreGroup } from "./buildings";
import { L } from "../i18n";

// Every good of the stock, one row each. Units are the stock's: kg of food, m3 of logs and planks, t of stone, pieces
// of the goods.
export interface GoodInfo {
  label: string; // in a list or a heading ("Брёвна")
  name: string; // in a sentence ("брёвна")
  accusative: string; // as the object of a sentence ("отдаём одежду")
  unit: string;
  store: StoreGroup; // the room of the stores it lies in (sim/buildings.ts)
  mass: number; // t per unit (sim/storage.ts carting)
  load: number; // units in one cart load (sim/life.ts carts)
  trade: { value: number; keep: number; step: number }; // sim/trade.ts: worth per unit, default reserve, panel step
  need?: number; // units a person needs a day (the household goods)
}
export const GOOD_INFO = {
  food: { label: L("Еда", "Food"), name: L("еда", "food"), accusative: L("еду", "food"), unit: L("кг", "kg"), store: "food", mass: 0.001, load: 500, trade: { value: 3, keep: 1500, step: 250 } },
  logs: { label: L("Брёвна", "Logs"), name: L("брёвна", "logs"), accusative: L("брёвна", "logs"), unit: L("м³", "m³"), store: "wood", mass: 0.6, load: 5, trade: { value: 4, keep: 80, step: 20 } },
  planks: { label: L("Доски", "Planks"), name: L("доски", "planks"), accusative: L("доски", "planks"), unit: L("м³", "m³"), store: "wood", mass: 0.5, load: 2, trade: { value: 10, keep: 20, step: 5 } },
  stone: { label: L("Камень", "Stone"), name: L("камень", "stone"), accusative: L("камень", "stone"), unit: L("т", "t"), store: "stone", mass: 1, load: 3, trade: { value: 6, keep: 20, step: 5 } },
  clothes: { label: L("Одежда", "Clothing"), name: L("одежда", "clothing"), accusative: L("одежду", "clothing"), unit: L("шт", "pcs"), store: "goods", mass: 0.003, load: 20, trade: { value: 20, keep: 10, step: 2 }, need: 0.03 },
  dishes: { label: L("Посуда", "Dishes"), name: L("посуда", "dishes"), accusative: L("посуду", "dishes"), unit: L("шт", "pcs"), store: "goods", mass: 0.004, load: 20, trade: { value: 20, keep: 6, step: 2 }, need: 0.015 },
  furniture: { label: L("Утварь", "Furnishings"), name: L("утварь", "furnishings"), accusative: L("утварь", "furnishings"), unit: L("шт", "pcs"), store: "goods", mass: 0.02, load: 6, trade: { value: 35, keep: 4, step: 1 }, need: 0.01 },
  tools: { label: L("Инструменты", "Tools"), name: L("инструменты", "tools"), accusative: L("инструменты", "tools"), unit: L("шт", "pcs"), store: "goods", mass: 0.004, load: 15, trade: { value: 40, keep: 8, step: 2 } },
} satisfies Record<keyof Stock, GoodInfo>;
export const STOCK_KEYS = Object.keys(GOOD_INFO) as (keyof Stock)[];

// A table of every good of the stock from its row.
export const byGood = <T>(f: (info: GoodInfo, g: keyof Stock) => T): Record<keyof Stock, T> =>
  Object.fromEntries(STOCK_KEYS.map((g) => [g, f(GOOD_INFO[g], g)])) as Record<keyof Stock, T>;
// An empty stock: nothing of anything.
export const zeroStock = (): Stock => byGood(() => 0);

// Goods: the workshops' output, in pieces. Clothing, dishes and furnishings are handed out to
// the households by the shops and markets; tools wear out with work.
export const GOODS = ["clothes", "dishes", "furniture", "tools"] as const;
export type Good = (typeof GOODS)[number];

export const GOOD_NAMES: Record<Good, string> = { clothes: GOOD_INFO.clothes.label, dishes: GOOD_INFO.dishes.label, furniture: GOOD_INFO.furniture.label, tools: GOOD_INFO.tools.label };

// Pieces a person needs a day; the goods a household needs grow with the level of its house (a tent counts as level 1).
export const NEED_PER_PERSON: Record<Exclude<Good, "tools">, number> = { clothes: GOOD_INFO.clothes.need, dishes: GOOD_INFO.dishes.need, furniture: GOOD_INFO.furniture.need };
export function needsAt(level: number): Exclude<Good, "tools">[] {
  if (level >= 3) return ["clothes", "dishes", "furniture"];
  if (level >= 2) return ["clothes", "dishes"];
  return ["clothes"];
}
// A family whose goods were served at least this share at the last midnight lets its house be raised.
export const GOODS_UPGRADE = 0.8;

// Tools: pieces worn per worker-hour at the places that use them (rules `usesTools`); without tools such a place works at TOOLLESS of its rate.
export const TOOL_WEAR = 0.002;
export const TOOLLESS = 0.5;

// All the goods in the stock, pieces.
export const goodsTotal = (st: Stock): number => GOODS.reduce((a, g) => a + st[g], 0);

// The household goods a call for settlers or a gift takes, largest piles first (tools are kept for work).
export function takeGoods(st: Stock, n: number): Stock | null {
  const kinds: Good[] = ["clothes", "dishes", "furniture"];
  if (kinds.reduce((a, g) => a + st[g], 0) < n - 1e-9) return null;
  const out = { ...st };
  let left = n;
  while (left > 1e-9) {
    const g = kinds.reduce((p, q) => (out[q] > out[p] ? q : p));
    const take = Math.min(left, out[g], Math.max(1, left / kinds.length));
    out[g] -= take;
    left -= take;
  }
  return out;
}
export const homeGoods = (st: Stock): number => st.clothes + st.dishes + st.furniture;

// Saves from before goods groups carried one `wares` number: it is split by these shares.
export const WARES_SPLIT: Record<Good, number> = { clothes: 0.45, dishes: 0.25, furniture: 0.1, tools: 0.2 };

// V5 catalog. Prices are minor talers per DISPLAY unit, never per quantum.
// Rows below are the sole catalog for local workers, inventories and distant markets.
import type { ItemDef, ItemRegistry, QualityId, SlotId, Unit } from "./itemTypes";
import type { EraId } from "./epochDefs";
type BulkRow = readonly [id:string, ru:string, en:string, era:EraId, unit:Unit, group:StoreGroup,
  price:number, capacity:number, mass:number, cart:number, family:string];
const bulk: readonly BulkRow[] = [
  ["food.grain","Зерно","Grain",1,"kg","food",3,1,.001,500,"staple"],
  ["food.produce","Плоды и дикоросы","Produce",1,"kg","food",3,1,.001,450,"fresh-food"],
  ["food.fish","Рыба","Fish",1,"kg","food",4,1,.001,400,"fresh-food"],
  ["food.meat","Мясо","Meat",1,"kg","food",5,1,.001,400,"fresh-food"],
  ["food.preserved","Заготовки","Preserves",1,"kg","food",7,1,.001,500,"staple"],
  ["food.honey","Мёд","Honey",2,"kg","food",9,1,.001,400,"sweetener"],
  ["raw.logs","Брёвна","Logs",1,"m3","wood",40,1,.6,5,"timber"],
  ["raw.stone","Камень","Stone",1,"t","stone",60,1,1,3,"masonry"],
  ["raw.fibre","Волокно","Fibre",1,"kg","goods",5,.08,.001,240,"fibre"],
  ["raw.hides","Шкуры","Hides",1,"kg","goods",9,.12,.001,200,"hide"],
  ["raw.iron","Годное железо","Iron stock",2,"t","stone",850,1,1,2,"metal"],
  ["mat.planks","Доски","Planks",1,"m3","wood",100,1,.5,2,"timber"],
  ["mat.cloth","Полотно","Cloth",1,"kg","goods",20,.15,.001,180,"textile"],
  ["goods.dishes","Посуда","Dishes",1,"piece","goods",80,1,.004,20,"household"],
  ["goods.furnishings","Утварь","Furnishings",1,"piece","goods",150,1,.02,6,"household"],
  ["food.bread","Хлеб","Bread",3,"kg","food",6,1,.001,400,"staple"],
  ["food.dairy","Молочные продукты","Dairy",3,"kg","food",7,1,.001,300,"fresh-food"],
  ["mat.leather","Выделанная кожа","Leather",3,"kg","goods",28,.16,.001,180,"hide"],
  ["mat.brick","Кирпич","Bricks",3,"t","stone",130,1,1,2,"masonry"],
  ["mat.glass","Стекло","Glass",3,"kg","goods",24,.1,.001,120,"glass"],
  ["goods.paperBooks","Книги и бумага","Books and paper",3,"piece","goods",110,.5,.005,25,"education"],
  ["goods.medicalSupplies","Медицинские припасы","Medical supplies",3,"piece","goods",160,.5,.003,30,"care"],
  ["mat.fittings","Металлическая фурнитура","Fittings",3,"kg","goods",22,.1,.001,300,"hardware"],
  ["raw.coal","Уголь","Coal",4,"t","stone",105,1,1,2,"fuel"],
  ["mat.steel","Сталь","Steel",4,"t","stone",1600,1,1,2,"metal"],
  ["mat.cement","Цемент","Cement",4,"t","stone",210,1,1,2,"masonry"],
  ["mat.machineParts","Машинные узлы","Machine parts",4,"piece","goods",400,2,.035,6,"hardware"],
  ["goods.factoryEquipment","Заводское оборудование","Factory equipment",4,"piece","goods",1900,10,.18,2,"machinery"],
  ["raw.liquidFuel","Жидкое топливо","Liquid fuel",5,"kg","stone",4,.001,.001,400,"fuel"],
  ["mat.electricalGoods","Электротехнические изделия","Electrical goods",5,"piece","goods",520,1,.012,12,"power"],
  ["goods.farmSupplies","Сельскохозяйственные припасы","Farm supplies",5,"piece","goods",200,1,.015,10,"farm"],
  ["goods.massHousehold","Массовые бытовые изделия","Household goods",5,"piece","goods",110,1,.008,20,"household"],
];
const qualities: readonly QualityId[] = Object.freeze(["normal","sturdy","masterwork"] as const);
export const QUALITY_SERVICE = Object.freeze({normal:1,sturdy:1.25,masterwork:1.50});
function serviceForSlot(slot:SlotId):Readonly<Record<QualityId,number>>{
 const base=(slot==="tool"?500:slot==="clothing"?34:100)*100;
 return Object.freeze({normal:Math.round(base*QUALITY_SERVICE.normal),sturdy:Math.round(base*QUALITY_SERVICE.sturdy),masterwork:Math.round(base*QUALITY_SERVICE.masterwork)});
}
type GearRow = readonly [id:string, ru:string, en:string, era:EraId, price:number];
const gear: readonly GearRow[] = [
  ["gear.clothing.shirt","Рубаха","Shirt",1,100],["gear.clothing.warm","Тёплая куртка","Warm coat",1,180],
  ["gear.clothing.work","Рабочая одежда","Work clothes",3,150],["gear.clothing.civic","Городская одежда","Civic clothes",3,220],
  ["gear.clothing.standard","Стандартная одежда","Standard clothing",4,115],["gear.clothing.service","Служебная одежда","Service uniform",5,200],
  ["gear.tool.field.simple","Простой полевой набор","Simple field tools",1,160],["gear.tool.workshop.simple","Простой мастеровой набор","Simple workshop tools",1,170],
  ["gear.tool.field.iron","Железный полевой набор","Iron field tools",2,240],["gear.tool.workshop.iron","Железный мастеровой набор","Iron workshop tools",2,250],
  ["gear.tool.build.standard","Строительный набор","Builders' tools",3,260],["gear.tool.field.steel","Стальной полевой набор","Steel field tools",4,320],
  ["gear.tool.workshop.steel","Стальной мастеровой набор","Steel workshop tools",4,330],["gear.tool.service.standard","Сервисный набор","Service tools",4,350],
  ["gear.tool.service.precise","Точный сервисный набор","Precision service tools",5,480],["gear.tool.workshop.precise","Точный мастеровой набор","Precision workshop tools",5,470],
  ["gear.weapon.close.basic","Базовый ближний класс","Basic close class",1,180],["gear.weapon.ranged.bow","Базовый дистанционный класс","Basic ranged class",1,220],
  ["gear.armor.light.basic","Простая защита","Basic protection",1,200],["gear.weapon.close.crafted","Ремесленный ближний класс","Craft close class",2,290],
  ["gear.weapon.ranged.crafted","Ремесленный дистанционный класс","Craft ranged class",2,320],["gear.armor.light.crafted","Лёгкая защита","Light protection",2,280],
  ["gear.weapon.firearm.early","Ранний класс снабжения","Early issue class",3,490],["gear.armor.medium","Средняя защита","Medium protection",3,440],
  ["gear.armor.heavy","Тяжёлая защита","Heavy protection",3,590],["gear.weapon.firearm.standard","Стандартный класс снабжения","Standard issue class",4,510],
  ["gear.armor.service","Служебная защита","Service protection",4,480],["gear.weapon.firearm.late","Поздний класс снабжения","Late issue class",5,640],
];
const groupCategory = {food:"food",raw:"raw",mat:"intermediate",goods:"consumer"} as const;
function entry(d:ItemDef): readonly [string, ItemDef] { Object.freeze(d.names);return [d.id,Object.freeze(d)]; }
export const ITEM_REGISTRY:ItemRegistry = Object.freeze(Object.fromEntries([
  ...bulk.map(([id,ru,en,era,unit,capacityGroup,basePriceMinor,capacityPerUnit,massTonnesPerUnit,cartLoadUnits,family]) =>
    entry({id,names:{ru,en},era,category:groupCategory[id.split(".")[0] as keyof typeof groupCategory],unit,
      quantaPerUnit:unit==="piece"?1:1000,capacityGroup,basePriceMinor,capacityPerUnit,massTonnesPerUnit,cartLoadUnits,family})),
  ...gear.map(([id,ru,en,era,basePriceMinor])=>{
    const [,slot,purpose]=id.split(".") as [string,SlotId,string];
    const craft=slot==="tool"||slot==="clothing";
    return entry({id,names:{ru,en},era,category:"gear",family:slot,slot,unit:"piece",quantaPerUnit:1,capacityGroup:"goods",
      basePriceMinor,capacityPerUnit:1,massTonnesPerUnit:slot==="tool"?.004:.003,cartLoadUnits:slot==="tool"?15:20,
      servicePerPiece:serviceForSlot(slot),...(craft?{qualities}:{}),tags:Object.freeze([purpose,craft?"craft":"issue"])});
  })
]));
export const catalogAt = (era:EraId) => Object.values(ITEM_REGISTRY).filter(d=>d.era<=era);
export const BULK_IDS:readonly string[]=Object.freeze(bulk.map(r=>r[0]));
export const QUALITY_COST = Object.freeze({normal:1,sturdy:1.30,masterwork:1.65});
export function fullService(id:string,quality:QualityId="normal"):number {
  return ITEM_REGISTRY[id]?.servicePerPiece?.[quality]??0;
}
