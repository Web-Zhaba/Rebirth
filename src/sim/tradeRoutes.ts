import { makeFrame } from "../world/frame";
import { BUILDINGS, MIN_DURABILITY } from "./buildings";
import { makeIdentityCache } from "./memo";
import { lotFront } from "./people";
import type { SimState } from "./types";
import { buildNet, snapToRoad, spotTree, walkMetres } from "./walkNet";

export interface LandTradeRoute {
  mode: "land";
  market: number;
  metres: number;
}

const MARKET_REACH = 12;
const GATE_REACH = 4;
const netOf = makeIdentityCache(buildNet);
// Only finished links can carry a load.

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
  if (!gates.length) return out;
  for (const b of markets) {
    const start = snapToRoad(net, ...lotFront(b));
    if (!start || start.off > MARKET_REACH) continue;
    const tree = spotTree(net, start, Infinity);
    for (const { id, spot } of gates) {
      const metres = walkMetres(tree, start, spot);
      if (!Number.isFinite(metres)) continue;
      const routes = out.get(id) ?? [];
      routes.push({ mode: "land", market: b.id, metres });
      out.set(id, routes);
    }
  }
  for (const routes of out.values()) routes.sort((a, b) => a.metres - b.metres || a.market - b.market);
  return out;
}
