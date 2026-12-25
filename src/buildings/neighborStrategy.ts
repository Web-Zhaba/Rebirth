import { RULES } from "./rules";
import type {Materials} from "../sim/buildings";
import type { Building } from "../sim/types";

export const NEIGHBOR_BUILD = {
  house: RULES.izba.id,
  garden: RULES.garden.id,
  sawmill: RULES.sawpit.id,
  quarry: RULES.quarry.id,
  stoneStore: RULES.stoneyard.id,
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
export function canFundQuarry(stock:Materials):boolean {
  const bill=RULES.quarry.materials;
  return stock.logs>=bill.logs && stock.planks>=bill.planks && stock.stone>=bill.stone;
}

// Aggregate towns have a bounded visual housing and service pattern. This is
// the pre-existing built environment represented by the aggregate economy,
// not a second registry of construction costs or local resource owners.
export function aggregateHousing(era:number){
 return era>=2?{residence:RULES.izba5.id,small:RULES.izba.id,occupancy:8,serviceEvery:20,services:["townhall","market","warehouse","tavern","school","chapel","carpentry","smithy"]}:
  {residence:RULES.izba.id,small:RULES.izba.id,occupancy:4,serviceEvery:12,services:["market","barn","well","gumno"]};
}
