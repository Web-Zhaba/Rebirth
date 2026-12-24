import { makeFrame } from "../world/frame";
import { BUILDINGS, MIN_DURABILITY } from "./buildings";
import { makeIdentityCache } from "./memo";
import { lotFront } from "./people";
import type { SimState } from "./types";
import { regionalHaul, type Reach } from "./regionalHaul";
import type { Region } from "./region";
import { buildNet, snapToRoad, spotTree, walkMetres } from "./walkNet";

export interface LandTradeRoute {
  mode: "land";
  market: number;
  metres: number;
  haulMetres?: number; // grade-adjusted effort; metres stays the physical distance
}

const MARKET_REACH = 12;
const GATE_REACH = 4;
const netOf = makeIdentityCache(buildNet);
// Reuse surveyed geometry when only stocks or staff change.
const haulCache = new WeakMap<NonNullable<Region["links"]>, WeakMap<ReturnType<typeof buildNet>, { key: string; plan: ReturnType<typeof regionalHaul> }>>();
function haul(region: Region, frame: ReturnType<typeof makeFrame>, net: ReturnType<typeof buildNet>) {
  if (!region.links?.length) return null;
  let cache = haulCache.get(region.links);
  if (!cache) { cache = new WeakMap(); haulCache.set(region.links,cache); }
  const key = region.origin + ":" + region.neighbors.map(n=>[n.id,n.lng,n.lat].join(",")).join(";");
  const cached = cache.get(net);
  if (cached?.key === key) return cached.plan;
  const plan = regionalHaul(region.links,region.neighbors,frame,net);
  cache.set(net,{key,plan});return plan;
}

export function landTradeRoutes(s: Pick<SimState, "region" | "roads" | "buildings">): ReadonlyMap<string, LandTradeRoute[]> {
  const out = new Map<string, LandTradeRoute[]>();
  if (!s.region?.origin || !s.region.neighbors.length) return out;
  const markets = Object.values(s.buildings).filter((b) => b.state === "active" && (b.durability ?? 100) >= MIN_DURABILITY && BUILDINGS[b.template]?.trades);
  if (!markets.length) return out;
  const net = netOf(s.roads);
  if (!net.edges.length) return out;
  const [lng, lat] = s.region.origin;
  const frame = makeFrame(lat, lng);
  const gates = s.region.neighbors.flatMap((n) => {
    const spot = snapToRoad(net, ...frame.toLocal(n.lng, n.lat));
    return spot && spot.off <= GATE_REACH ? [{ id: n.id, spot }] : [];
  });
  const network = haul(s.region, frame, net);
  if (!gates.length && !network) return out;
  for (const b of markets) {
    const start = snapToRoad(net, ...lotFront(b));
    if (!start || start.off > MARKET_REACH) continue;
    const tree = spotTree(net, start, Infinity);
    const direct = new Map<string,Reach>();
    for (const { id, spot } of gates) {
      const metres = walkMetres(tree, start, spot);
      if (!Number.isFinite(metres)) continue;
      direct.set(id,{metres,haulMetres:metres});
    }
    for(const [id, reach] of network?.(tree,start.off,direct) ?? direct){
      const routes = out.get(id) ?? [];
      routes.push({ mode: "land", market: b.id, ...reach });
      out.set(id, routes);
    }
  }
  for (const routes of out.values()) routes.sort((a, b) => (a.haulMetres ?? a.metres) - (b.haulMetres ?? b.metres) || a.market - b.market);
  return out;
}
