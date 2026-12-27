import { RULES } from "./rules";
import type {Materials} from "../sim/buildings";
import type { Building } from "../sim/types";

export const NEIGHBOR_BUILD = {
  house: RULES.izba.id,
  largeHouse: RULES.izba5.id,
  garden: RULES.garden.id,
  orchard: RULES.orchard.id,
  apiary: RULES.apiary.id,
  woodcutter: RULES.woodcutter.id,
  forager: RULES.forager.id,
  hunter: RULES.hunter.id,
  sawmill: RULES.sawpit.id,
  quarry: RULES.quarry.id,
  barn: RULES.barn.id,
  cellar: RULES.cellar.id,
  logyard: RULES.logyard.id,
  stoneStore: RULES.stoneyard.id,
  warehouse: RULES.warehouse.id,
  well: RULES.well.id,
  shop: RULES.shop.id,
  tavern: RULES.tavern.id,
  smithy: RULES.smithy.id,
  weaver: RULES.weaver.id,
  pottery: RULES.pottery.id,
  carpentry: RULES.carpentry.id,
  chapel: RULES.chapel.id,
  healer: RULES.healer.id,
  townhall: RULES.townhall.id,
  school: RULES.school.id,
  fireDepot: RULES.fireDepot.id,
  office: RULES.office.id,
} as const;

// A village's prehistory and initial workforce are a building strategy, not
// a second building registry. All later work uses the ordinary sim rules.
export function starterBuildings(specialty:string|undefined,forest:number,population:number):string[]{
  const out:string[]=["barn","warehouse","market","well"];
  if(forest>=0.1)out.push("woodcutter");
  if(forest>=0.2&&specialty==="farm")out.push("forager");
  for(let i=0;i<Math.ceil(population/16);i++)out.push("garden");
  if(specialty==="crafts")out.push("pottery");
  return out;
}
export function starterStaff(b:Building,population:number):number|undefined {
  if(b.template==="market")return Math.min(RULES.market.crew,Math.max(1,Math.floor(population/14)));
  if(b.template==="garden")return Math.min(RULES.garden.crew,4);
  if(b.template==="woodcutter")return Math.min(RULES.woodcutter.crew,2);
}

// Consult the same material bill that the builders pay; the decision never advances production by itself.
export function canFundBuilding(stock:Materials,template:string,reserve?:Partial<Materials>):boolean {
  const bill=RULES[template as keyof typeof RULES]?.materials;
  if(!bill)return false;
  return stock.logs>=bill.logs+(reserve?.logs??0)-1e-9 &&
    stock.planks>=bill.planks+(reserve?.planks??0)-1e-9 &&
    stock.stone>=bill.stone+(reserve?.stone??0)-1e-9;
}
export function canFundQuarry(stock:Materials):boolean {
  return canFundBuilding(stock,NEIGHBOR_BUILD.quarry);
}

// Realistic town development milestones: ordered workshops & civic services a growing AI town builds
// once population, tech unlocks, and stock support them.
export interface DevelopmentGoal {
  template: string;
  minPop: number;
  maxCount: (pop: number) => number;
  reserve?: Partial<Materials>;
}
export const DEVELOPMENT_GOALS: readonly DevelopmentGoal[] = [
  { template: RULES.well.id, minPop: 24, maxCount: pop => Math.max(1, Math.floor(pop / 45)) },
  { template: RULES.smithy.id, minPop: 32, maxCount: pop => Math.max(1, Math.floor(pop / 110)) },
  { template: RULES.weaver.id, minPop: 36, maxCount: pop => Math.max(1, Math.floor(pop / 100)) },
  { template: RULES.pottery.id, minPop: 42, maxCount: pop => Math.max(1, Math.floor(pop / 120)) },
  { template: RULES.shop.id, minPop: 44, maxCount: pop => Math.max(1, Math.floor(pop / 85)) },
  { template: RULES.carpentry.id, minPop: 48, maxCount: pop => Math.max(1, Math.floor(pop / 120)) },
  { template: RULES.chapel.id, minPop: 45, maxCount: () => 1 },
  { template: RULES.healer.id, minPop: 52, maxCount: pop => Math.max(1, Math.floor(pop / 140)) },
  { template: RULES.townhall.id, minPop: 65, maxCount: () => 1 },
  { template: RULES.tavern.id, minPop: 58, maxCount: pop => Math.max(1, Math.floor(pop / 140)) },
  { template: RULES.orchard.id, minPop: 46, maxCount: pop => Math.max(1, Math.floor(pop / 70)) },
  { template: RULES.school.id, minPop: 75, maxCount: pop => Math.max(1, Math.floor(pop / 140)) },
  { template: RULES.fireDepot.id, minPop: 85, maxCount: pop => Math.max(1, Math.floor(pop / 180)) },
  { template: RULES.apiary.id, minPop: 80, maxCount: pop => Math.max(1, Math.floor(pop / 120)) },
  { template: RULES.office.id, minPop: 150, maxCount: pop => Math.floor(pop / 130) },
];

export function preferredHouseTemplate(pop:number,stock:Materials):string {
  if(pop>=55 && canFundBuilding(stock,RULES.izba5.id,{logs:10}))return RULES.izba5.id;
  return RULES.izba.id;
}

// Aggregate towns have a bounded visual housing and service pattern. This is
// the pre-existing built environment represented by the aggregate economy,
// not a second registry of construction costs or local resource owners.
export function aggregateHousing(era:number){
 return era>=2?{residence:RULES.izba5.id,small:RULES.izba.id,occupancy:8,serviceEvery:20,services:["townhall","market","warehouse","tavern","school","chapel","carpentry","smithy"]}:
  {residence:RULES.izba.id,small:RULES.izba.id,occupancy:4,serviceEvery:12,services:["market","barn","well","gumno"]};
}
