import { lotFront } from "./people";
import { marketStrength } from "./production";
import { Ledger } from "./storage";
import type { SimState, Stock } from "./types";
import { byGood, GOOD_INFO, STOCK_KEYS } from "./goods";
import type { StoreGroup } from "./buildings";
import { offers } from "./neighborEconomy";
import type { Region } from "./region";
import { marketGateRoutes, type LandTradeRoute } from "./tradeRoutes";

// Market orders settle against a named neighbor. Old unassigned orders survive but never run.

export type TradeGood = keyof Stock;
export const TRADE_GOODS: readonly TradeGood[] = STOCK_KEYS;

export const TRADE_NAME: Record<TradeGood, string> = byGood((g) => g.accusative);

export interface TradeOrder {
  partnerId?: string; // absent only on old orders not assigned to a neighbor yet
  give: TradeGood;
  get: TradeGood;
  keep?: number; // units of `give` never given away; TRADE.keep[give] when absent
  until?: number; // no more is got once the stock of `get` reaches this; no cap when absent
}

// What one order swapped in a day.
export interface TradeSwap {
  partnerId?: string; // older receipts contain quantities but no source
  points?: number; // worker effort including the route, not a financial fee
  give: TradeGood;
  get: TradeGood;
  gave: number;
  got: number;
}

export const TRADE = {
  // Worth of one unit in the same abstract points (felt, not labor-derived, because building materials come PACE times
  // faster), the default reserve never given away and the step of the reserve and the cap in the panel: each good's row
  // in sim/goods.ts.
  value: byGood((g) => g.trade.value),
  keep: byGood((g) => g.trade.keep),
  step: byGood((g) => g.trade.step),
  limit: 1e6, // largest reserve or cap an order takes
  margin: 0.25, // share of the worth the neighbours keep
  perWorker: 150, // points of the given goods a market worker moves in a day
};

export const STALL_NAME_MAX = 32; // characters of a stall name

export const routeWork = (route: LandTradeRoute): number => 1 + (route.haulMetres ?? route.metres) / 10_000;

export const TRADE_EPS = 1e-6; // same resolution as the store ledger
export const tradePair = (o: Pick<TradeOrder, "partnerId" | "give" | "get">): string => `${o.partnerId ?? ""}:${o.give}>${o.get}`;

const isAmount = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= TRADE.limit;
const isGood = (v: unknown): v is TradeGood => typeof v === "string" && (TRADE_GOODS as readonly string[]).includes(v);

export const isTradeOrder = (v: unknown): v is TradeOrder => {
  if (typeof v !== "object" || v === null) return false;
  const o = v as Record<string, unknown>;
  return (o.partnerId === undefined || (typeof o.partnerId === "string" && /^[a-z0-9][a-z0-9-]{0,47}$/.test(o.partnerId))) && isGood(o.give) && isGood(o.get) && o.give !== o.get && (o.keep === undefined || isAmount(o.keep)) && (o.until === undefined || isAmount(o.until));
};

// A clean copy: only the known fields; without `limits` the reserve and the cap are dropped.
export const cleanOrder = (o: TradeOrder, limits = true): TradeOrder => ({ give: o.give, get: o.get, ...(o.partnerId && { partnerId: o.partnerId }), ...(limits && o.keep !== undefined ? { keep: o.keep } : {}), ...(limits && o.until !== undefined ? { until: o.until } : {}) });

export const orderKeep = (o: TradeOrder): number => o.keep ?? TRADE.keep[o.give];

// Units of `get` received for one unit of `give`.
export const tradeRate = (o: Pick<TradeOrder, "give" | "get">): number => (TRADE.value[o.give] * (1 - TRADE.margin)) / TRADE.value[o.get];

// Units of the given good that `workers` (summed working strength) can move in a day when the order has the market to itself.
export const tradeCapacity = (o: Pick<TradeOrder, "give">, workers: number): number => (TRADE.perWorker * Math.max(0, workers)) / TRADE.value[o.give];

// A named market must have a living crew and a road to its gate. Both kinds of exchange
// spend the same FIFO budget (nearest market first); the player clears before peer orders.
export function availablePartnerMarkets(local:SimState,used=0) {
  const staff=marketStrength(local);
  return marketGateRoutes(local).flatMap(({market,metres})=>{
    const capacity=(staff.get(market)??0)*TRADE.perWorker, reserved=Math.min(capacity,used);
    used-=reserved;
    return capacity-reserved>TRADE_EPS ? [{market,metres,points:capacity-reserved}] : [];
  });
}

export function throughPartnerGate(route:LandTradeRoute,metres:number):LandTradeRoute {
  return {...route,metres:route.metres+metres,haulMetres:(route.haulMetres??route.metres)+metres};
}

// One day of balanced exchange. Every settlement, market, and shared storage group has its own budget.
type Booking = { reserved:(id:string,give:TradeGood,get:TradeGood)=>boolean; incoming:(id:string,g:TradeGood)=>number;
  dispatch:(tx:TradeSwap,market:number,dest:number)=>boolean };
export function tradeDay(stock: Stock, region: Region, orders: readonly TradeOrder[], routes: ReadonlyMap<string, LandTradeRoute[]>, workers: ReadonlyMap<number, number>, freeRoom: Record<StoreGroup, number>, booking?:Booking): { region: Region; swaps: TradeSwap[]; markets: number[] } | null {
  if (!orders.length || !routes.size || !workers.size) return null;
  const points = new Map([...workers].map(([market, strength]) => [market, TRADE.perWorker * strength]));
  const room = { ...freeRoom };
  const out = { ...stock };
  const neighbors = [...region.neighbors];
  const swaps: TradeSwap[] = [];
  const markets: number[] = [];
  const partnerSpent=new Map<string,number>();
  for (const o of orders) {
    if (!o.partnerId || booking?.reserved(o.partnerId,o.give,o.get)) continue;
    const i = neighbors.findIndex((n) => n.id === o.partnerId);
    const n = neighbors[i];
    if (!n?.economy) continue;
    const { buys, sells } = offers(n, n.economy);
    const rate = tradeRate(o);
    const getGroup = GOOD_INFO[o.get].store, giveGroup = GOOD_INFO[o.give].store;
    const used=partnerSpent.get(n.id)??0;
    const dest=n.local && availablePartnerMarkets(n.local,used)[0];
    if(n.local && !dest) continue;
    const at: [number,number] = dest && n.local ? lotFront(n.local.buildings[dest.market]) : [0,0];
    for (const gate of routes.get(o.partnerId) ?? []) {
      const route=dest ? throughPartnerGate(gate,dest.metres) : gate;
      const capacity = points.get(route.market) ?? 0;
      const price = TRADE.value[o.give] * routeWork(route);
      let gave = Math.min(out[o.give] - orderKeep(o), capacity / price, buys[o.give]-(booking?.incoming(n.id,o.give)??0), sells[o.get] / rate);
      if (o.until !== undefined) gave = Math.min(gave, (o.until - out[o.get]-(booking?.incoming('$home',o.get)??0)) / rate);
      // Conservatively require room before each shipment, even for an exchange within one storage group.
      gave = Math.min(gave, room[getGroup] / rate);
      const ledger=n.local ? new Ledger(n.local) : null;
      const available = dest?.points ?? Infinity;
      if(ledger) gave=Math.min(gave,ledger.roomFor(o.give),ledger.stock[o.get]/rate,available/TRADE.value[o.give]);
      const got = gave * rate;
      if (gave <= TRADE_EPS || got <= TRADE_EPS) continue;
      if(ledger && (ledger.take(o.get,got,at).taken+TRADE_EPS<got || (!booking && ledger.put(o.give,gave,at).stored+TRADE_EPS<gave))) continue;
      if(booking && !booking.dispatch({partnerId:n.id,give:o.give,get:o.get,gave,got,points:gave*price},route.market,dest?.market??0))continue;
      out[o.give] -= gave;
      if(!booking)out[o.get] += got;
      const held = { ...n.economy.stock, [o.give]: n.economy.stock[o.give] + (booking?0:gave), [o.get]: n.economy.stock[o.get] - got };
      neighbors[i] = { ...n, ...(n.local && ledger && {local:{...n.local,stock:ledger.stock,stores:ledger.stores}}), economy: { ...n.economy, stock: ledger?.stock ?? held } };
      if(dest) partnerSpent.set(n.id,used+gave*TRADE.value[o.give]);
      points.set(route.market, Math.max(0, capacity - gave * price));
      room[getGroup] -= got;
      room[giveGroup] += gave;
      swaps.push({ partnerId: o.partnerId, give: o.give, get: o.get, gave, got, points: gave * price });
      markets.push(route.market);
      break;
    }
  }
  return swaps.length ? { region: { ...region, neighbors }, swaps, markets } : null;
}
