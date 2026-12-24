import { describe, expect, it } from "vitest";
import { makeFrame } from "../world/frame";
import { zeroStock } from "./goods";
import { offers, startNeighborEconomy } from "./neighborEconomy";
import type { Neighbor, Region } from "./region";
import { addRoad, emptyRoads } from "./roads";
import { tradeDay, type TradeOrder } from "./trade";
import { landTradeRoutes, type LandTradeRoute } from "./tradeRoutes";
import type { Building, RoadGraph } from "./types";

const market: Building = {
  id: 1, template: "market", zone: "trade", lot: { cx: 16, cy: 12, angle: 0, w: 1, d: 1 }, door: [16, 3], side: 1,
  footprint: [[15, 5], [17, 5], [17, 7], [15, 7]], height: 3, state: "active", labor: 1, done: 1, created: 0, paid: true, level: 1, streak: 0,
};

const origin: [number, number] = [179.999, 55];
const [unwrapped, lat] = makeFrame(origin[1], origin[0]).toLngLat(8_000, 0);
const first: Neighbor = { id: "farm", name: ["Ферма", "Farm"], form: "republic", population: 40, lng: unwrapped - 360, lat };
first.economy = startNeighborEconomy(first, "farm");
const region: Region = { origin, neighbors: [first] };
const stock = { ...zeroStock(), logs: 100, stone: 60 };
const workers = new Map([[1, 1]]);
const room = { food: 200, wood: 80, goods: 20, stone: 0 };
const route = (metres: number): Map<string, LandTradeRoute[]> => new Map([["farm", [{ mode: "land", market: 1, metres }]]]);
const order: TradeOrder = { partnerId: "farm", give: "logs", get: "food", keep: 0 };

function add(g: RoadGraph, x: number, x2: number, work = 0): RoadGraph {
  const built = addRoad(g, [[x, 0], [x2, 0]], "dirt", 1, [work]);
  if (!built.ok) throw new Error(built.reason);
  return built.graph;
}

describe("regional trade", () => {
  it("checks actual completed connectivity across the antimeridian", () => {
    const start = add(emptyRoads(), 0, 100);
    const gap = add(start, 150, 8_000);
    const pending = add(start, 100, 8_000, 1);
    const connected = add(start, 100, 8_000);
    const check = (roads: RoadGraph) => landTradeRoutes({ roads, buildings: { 1: market }, region }).get("farm");
    expect(check(gap)).toBeUndefined();
    expect(check(pending)).toBeUndefined();
    expect(check(add(start, 100, 7_993))).toBeUndefined();
    expect(check(connected)?.[0].metres).toBeCloseTo(7987, 5);
  });

  it("applies the same quantities to the partner, limits cashless trade to actual demand and stock", () => {
    const st = first.economy!.stock;
    const q = offers(first, first.economy!);
    const deal = tradeDay(stock, region, [order, order], route(0), new Map([[1, 100]]), room);
    expect(deal?.swaps).toHaveLength(1);
    const receipt = deal!.swaps[0];
    const held = deal!.region.neighbors[0].economy!.stock;
    expect(receipt.partnerId).toBe("farm");
    expect(receipt.gave).toBeCloseTo(q.buys.logs);
    expect(held.logs - st.logs).toBeCloseTo(receipt.gave);
    expect(st.food - held.food).toBeCloseTo(receipt.got);
    expect(first.economy!.stock).toBe(st);
  });

  it("limits both stocks to demand, surplus, road effort, local reserve, storage room and chosen cap", () => {
    const supplied = (r: Map<string, LandTradeRoute[]>) => tradeDay(stock, region, [order], r, workers, room)!.swaps[0].got;
    expect(supplied(route(8_000))).toBeLessThan(supplied(route(0)));
    expect(tradeDay(stock, region, [{ ...order, until: 3 }], route(0), workers, room)?.swaps[0].got).toBeCloseTo(3);
    expect(tradeDay(stock, region, [order], route(0), workers, { ...room, food: 3 })?.swaps[0].got).toBeCloseTo(3);
    expect(tradeDay(stock, region, [{ ...order, keep: 98 }], route(0), workers, room)?.swaps[0].gave).toBeCloseTo(2);
    const supply = { ...region, neighbors: [{ ...first, economy: { ...first.economy!, stock: { ...first.economy!.stock, food: 901 } } }] };
    expect(tradeDay(stock, supply, [order], route(0), workers, room)?.swaps[0].got).toBeCloseTo(1);
  });

  it("does not settle old orders, unknown partners, no road, no staffed market or unavailable goods", () => {
    for (const o of [{ ...order, partnerId: undefined }, { ...order, partnerId: "unknown" }, { ...order, get: "tools" } as TradeOrder]) {
      expect(tradeDay(stock, region, [o], route(0), workers, room)).toBeNull();
    }
    expect(tradeDay(stock, region, [order], new Map(), workers, room)).toBeNull();
    expect(tradeDay(stock, region, [order], route(0), new Map([[2, 100]]), room)).toBeNull();
  });
});

