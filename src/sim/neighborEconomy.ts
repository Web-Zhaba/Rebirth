import { playerBuildPolicy,playerLandMask } from './neighborCollision';
import { DAY_MIN } from './time';
import type { SimState } from './types';
import { advanceNeighborTick } from "./neighborLocal";
import { byGood, STOCK_KEYS } from "./goods";
import type { Neighbor, Region } from "./region";
import type { Stock } from "./types";

export const SPECIALTIES = ["farm", "timber", "crafts"] as const;
export type Specialty = (typeof SPECIALTIES)[number];
export interface NeighborEconomy {
  specialty: Specialty;
  stock: Stock;
}

const EXPORTS: Record<Specialty, readonly (keyof Stock)[]> = {
  farm: ["food", "clothes"],
  timber: ["logs", "planks", "stone"],
  crafts: ["tools", "dishes", "furniture"],
};

function want(n: Neighbor, g: keyof Stock): number {
  return Math.max(1, n.population / 40) * Math.max(2, TARGET[g]);
}

const TARGET = byGood((g) => g.trade.keep * 0.6);

export function startNeighborEconomy(n: Neighbor, specialty: Specialty): NeighborEconomy {
  return { specialty, stock: byGood((_, g) => want(n, g) * (EXPORTS[specialty].includes(g) ? 1.8 : 0.4)) };
}

export function offers(n: Neighbor, economy: NeighborEconomy): { buys: Stock; sells: Stock } {
  return {
    buys: byGood((_, g) => Math.max(0, want(n, g) - economy.stock[g])),
    sells: byGood((_, g) => Math.max(0, economy.stock[g] - want(n, g))),
  };
}

export function neighborTick(region:Region,home?:Pick<SimState,'roads'|'buildings'|'zones'>):Region {
  if(!region.neighbors.some(n=>n.local))return region;
  let mask:ReturnType<typeof playerLandMask>|undefined;
  const neighbors=region.neighbors.map(n=>{
    if(!n.local||!n.economy)return n;
    const policy=home&&region.origin&&n.local.gameMinutes%DAY_MIN===0?playerBuildPolicy(region.origin,n,()=>mask??=playerLandMask(home)):undefined;
    const local=advanceNeighborTick(n.local,n.expansion,policy);
    return {...n,local,population:Object.keys(local.residents).length,economy:{...n.economy,stock:local.stock}};
  });
  return {...region,neighbors};
}

// A day's local production and consumption are separate from transport. No exchange creates stock.
export function neighborDay(region: Region): Region {
  let changed = false;
  const neighbors = region.neighbors.map((n) => {
    const e = n.economy;
    if(n.local)return n; // physical stores already advanced this tick
    if (!e) return n;
    const stock = { ...e.stock };
    for (const g of STOCK_KEYS) {
      const target = want(n, g);
      const uses = Math.min(e.stock[g], target * 0.035);
      const makes = EXPORTS[e.specialty].includes(g) ? Math.min(target * 0.095, Math.max(0, target * 2 - e.stock[g] + uses)) : 0;
      stock[g] = e.stock[g] - uses + makes;
    }
    if (STOCK_KEYS.every((g) => stock[g] === e.stock[g])) return n;
    changed = true;
    return { ...n, economy: { ...e, stock } };
  });
  return changed ? { ...region, neighbors } : region;
}
