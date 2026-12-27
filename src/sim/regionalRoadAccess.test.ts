import { describe, expect, it } from "vitest";
import { makeFrame } from "../world/frame";
import { emptyGrowth, seedOf } from "./growth";
import { emptyRoads } from "./roads";
import { emptyZones } from "./zones";
import { applyCmd } from "./commands";
import type { Neighbor, Region, RegionalLink } from "./region";
import type { Building, SimState } from "./types";
import {
  canEditRegionalRoad,
  findRegionalSegment,
  regionalSegmentKeyLngLat,
  validRemovedLinks,
} from "./regionalRoadAccess";
import { planRoadside } from "../map/regionalWayposts";
import { navigationRoads } from "./navigationRoads";

const f = makeFrame(56, 37);
const p = (x: number, y: number): [number, number] => f.toLngLat(x, y);
const town = (id: string, x: number, y: number): Neighbor => {
  const [lng, lat] = p(x, y);
  return { id, name: [id, id], lng, lat, population: 32, form: "republic" };
};

function makeSim(links: RegionalLink[], neighbors: Neighbor[], buildings: Record<number, Building> = {}): SimState {
  const region: Region = { origin: [37, 56], neighbors, links };
  return {
    realTime: 1000,
    gameMinutes: 0,
    roads: emptyRoads(),
    zones: emptyZones(),
    ...emptyGrowth(seedOf(1), 0),
    buildings,
    region,
  };
}

describe("regional road building and demolition access", () => {
  it("allows editing within 2 km, or beyond 2 km only near a player building", () => {
    const empty = { buildings: {} };
    expect(canEditRegionalRoad(empty, 0, 0)).toBe(true);
    expect(canEditRegionalRoad(empty, 2000, 0)).toBe(true);
    expect(canEditRegionalRoad(empty, 2001, 0)).toBe(false);

    const outpost: Building = {
      id: 1,
      template: "izba",
      zone: "res",
      lot: { cx: 5993, cy: 0, angle: 0, w: 6, d: 6 },
      side: 1,
      footprint: [[5990, -3], [5996, -3], [5996, 3], [5990, 3]],
      height: 4,
      level: 1,
      labor: 10,
      done: 10,
      created: 0,
      paid: true,
      state: "active",
      streak: 0,
    };
    const withOutpost = { buildings: { 1: outpost } };
    expect(canEditRegionalRoad(withOutpost, 6050, 0)).toBe(true);
    expect(canEditRegionalRoad(withOutpost, 6250, 0)).toBe(false);
  });

  it("validates orientation-independent removed link keys", () => {
    const k1 = regionalSegmentKeyLngLat(p(0, 0), p(64, 0));
    const k2 = regionalSegmentKeyLngLat(p(64, 0), p(0, 0));
    expect(k1).toBe(k2);
    expect(validRemovedLinks([k1])).toBe(true);
    expect(validRemovedLinks([k1, k1])).toBe(false);
    expect(validRemovedLinks(["bad-key"])).toBe(false);
  });

  it("claims a 64 m generated road chunk into sim.roads and generates buildable cells", () => {
    const a = town("a", 0, -200);
    const b = town("b", 0, 200);
    const links: RegionalLink[] = [{ from: "a", to: "b", level: "dirt", source: "generated", sections: [{ bridge: false, points: [p(0, -200), p(0, 200)] }] }];
    const s = makeSim(links, [a, b]);
    const seg = findRegionalSegment(s.region, f, 0, 0, 10, true);
    expect(seg).not.toBeNull();
    const res = applyCmd(s, { type: "claimRegionalRoad", a: seg!.a, b: seg!.b }, undefined);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const edges = Object.values(res.sim.roads.edges);
    expect(edges).toHaveLength(1);
    expect(edges[0].done).toBe(edges[0].labor);
    expect(edges[0].kind).toBe("dirt");
    expect(res.sim.zones.cells.length).toBeGreaterThan(0);
  });

  it("blocks demolition beyond 5 km without nearby buildings, and removes the chunk from render and navigation when allowed", () => {
    const farA = town("fa", 5800, 0);
    const farB = town("fb", 6200, 0);
    const links: RegionalLink[] = [{ from: "fa", to: "fb", level: "stone", source: "generated", sections: [{ bridge: false, points: [p(5800, 0), p(6200, 0)] }] }];
    const s = makeSim(links, [farA, farB]);
    const seg = findRegionalSegment(s.region, f, 6000, 0, 10, false)!;
    expect(seg).not.toBeNull();
    expect(applyCmd(s, { type: "removeRegionalRoad", a: seg.a, b: seg.b }, undefined).ok).toBe(false);

    const outpost: Building = {
      id: 1,
      template: "izba",
      zone: "res",
      lot: { cx: 5993, cy: 13, angle: 0, w: 6, d: 6 },
      side: 1,
      footprint: [[5990, 10], [5996, 10], [5996, 16], [5990, 16]],
      height: 4,
      level: 1,
      labor: 10,
      done: 10,
      created: 0,
      paid: true,
      state: "active",
      streak: 0,
    };
    const allowed = makeSim(links, [farA, farB], { 1: outpost });
    const res = applyCmd(allowed, { type: "removeRegionalRoad", a: seg.a, b: seg.b }, undefined);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.sim.region?.removedLinks).toContain(seg.key);
    expect(findRegionalSegment(res.sim.region, f, 6000, 0, 10, false)).toBeNull();
    const afterMid = (seg.a[0] + seg.b[0]) / 2;
    expect(planRoadside(res.sim.region!, f).nearbyRoads(afterMid, 0, 10)).toHaveLength(0);
    expect(navigationRoads(res.sim).edges).toEqual(res.sim.roads.edges);
  });
});
