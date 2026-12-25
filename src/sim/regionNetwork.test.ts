import { describe, expect, it } from "vitest";
import { makeFrame } from "../world/frame";
import {mappedRegionalLevel,type MapRoad,type MapSettlement,type Point} from "../world/regionalTiles";
import { startNeighborEconomy } from "./neighborEconomy";
import type { Neighbor, RegionOrigin } from "./region";
import { buildRegionLinks, selectPlaces } from "./regionNetwork";
import { savedRegion } from "./saveMigrations";
import { emptyRoads } from "./roads";
import { landTradeRoutes } from "./tradeRoutes";

const origin: RegionOrigin = { lng: 38, lat: 59, foundedAt: 1800000000000 };
const frame = makeFrame(origin.lat, origin.lng);
const pos = (p: Point) => frame.toLngLat(...p);
function site(id: string, p: Point, population = 120): Neighbor {
  const [lng, lat] = pos(p);
  return { id, lng, lat, population, name: [id, id], form: "republic" };
}
const way = (a: Point, b: Point, bridge = false): MapRoad => ({ from: pos(a), to: pos(b), bridge });

describe("regional topography", () => {
  it("takes verified named places in range and preserves the existing market, ID and stock", async () => {
    const old = site("neighbor-1", [-7000, 0]);
    old.economy = startNeighborEconomy(old, "farm");
    old.economy.stock.stone = 123;
    const loc = (id: string, at: Point): MapSettlement => ({ name: [id, id], kind: "village", at: pos(at) });
    const places = [loc("Озеро", [8000, 0]), loc("Пача", [16000, 0]), loc("Далеко", [70000, 0]), loc("У дома", [500, 0])];
    const output = await selectPlaces(origin, places, [old], async (lng) => lng !== places[0].at[0]);
    expect(output[0]).toBe(old);
    expect(output[1].name[0]).toBe("Пача");
    expect(output[1].mapped).toBe(true);
    expect(output[1].economy?.stock.food).toBeGreaterThan(0);
    expect(output).toHaveLength(2);
    expect(await selectPlaces(origin, [...places].reverse(), [old], async (lng) => lng !== places[0].at[0])).toEqual(output);
  });

  it("follows road curves and bridge sections without drawing a shortcut to an isolated settlement", () => {
    const neighbors = [site("a", [1000, 0]), site("b", [3000, 0]), site("c", [5000, 0])];
    const ways = [way([1000, 0], [1300, 100]), way([1300, 100], [1650, 120]), way([1650, 120], [1668, 120], true), way([1668, 120], [3000, 0]), way([4500, 0], [5000, 0])];
    const links = buildRegionLinks(origin, neighbors, ways, () => true);
    expect(links).toHaveLength(1);
    expect(links[0]).toMatchObject({ from: "b", to: "a", level: "dirt" });
    expect(links[0].sections.map((s) => s.bridge)).toEqual([false, true, false]);
    // A mapped bend stays on its actual three OSM vertices, regardless of the dry shortcut.
    expect(links[0].sections[2].points).toHaveLength(3);
    const max = buildRegionLinks(origin, neighbors.map((s) => ({ ...s, population: 400 })), ways, () => false);
    expect(max[0].level).toBe("stone");
    expect(max[0].sections[2].points).toHaveLength(3);
  });

  it("retains inherited mapped road classes even for tiny newly founded communities",()=>{
    expect(mappedRegionalLevel({class:"primary",surface:"paved"})).toBe("stone");
    expect(mappedRegionalLevel({class:"minor"})).toBe("dirt");
    expect(mappedRegionalLevel({class:"track",surface:"unpaved"})).toBe("path");
    const neighbors=[site("community.a",[1000,0],24),site("community.b",[2600,0],32)];
    for(const level of ["path","dirt","stone"] as const){
      const roads=[{...way([500,0],[3000,0]),level}];
      const links=buildRegionLinks(origin,neighbors,roads,()=>true);
      expect(links).toHaveLength(1);
      expect(links[0].level).toBe(level);
    }
    const mixed=[{...way([1000,0],[1200,0]),level:"path" as const},{...way([1200,0],[2600,0]),level:"stone" as const}];
    expect(buildRegionLinks(origin,neighbors,mixed,()=>true)[0].level).toBe("stone");
  });

  it("never invents a short interior gap between otherwise disconnected real roads", () => {
    const neighbors = [site("a", [1000, 0]), site("b", [3000, 0])];
    const roads = [way([1000, 0], [1800, 0]), way([1820, 0], [3000, 0])];
    expect(buildRegionLinks(origin, neighbors, roads, () => true)).toEqual([]);
    expect(buildRegionLinks(origin, neighbors, roads, () => false)).toEqual([]);
  });

  it("extends a surveyed independent gate farther than the old map-label radius without pretending the spur is mapped",()=>{
    const a=site("community.regional.01",[1000,700]),b=site("community.regional.02",[3000,0]);
    const links=buildRegionLinks(origin,[a,b],[way([1000,0],[3000,0])],()=>true);
    expect(links).toHaveLength(1);
    expect(links[0].pendingGround).toHaveLength(1);
    expect(links[0].pendingGround![0].every(p=>Number.isFinite(p[0]+p[1]))).toBe(true);
    expect(buildRegionLinks(origin,[a,b],[way([1000,0],[3000,0])],()=>false)).toEqual([]);
  });

  it("round-trips valid regional links without dropping shops from the older shape", () => {
    const a = site("a", [1000, 0]);
    const b = site("b", [2000, 0]);
    a.economy = startNeighborEconomy(a, "timber");
    a.economy.stock.logs = 13;
    const region = { neighbors: [a, b], origin: [origin.lng, origin.lat], links: buildRegionLinks(origin, [a, b], [way([1000, 0], [2000, 0])], () => true) };
    const old = savedRegion({ neighbors: [a, b], origin: region.origin }, origin);
    expect(old?.links).toBeUndefined();
    const round = savedRegion(region, origin);
    expect(round?.links).toEqual(region.links);
    expect(landTradeRoutes({ region: round, roads: emptyRoads(), buildings: {} }).size).toBe(0);
    expect(round?.neighbors[0].economy).toEqual(a.economy);
    const bad = savedRegion({ ...region, links: [{ ...region.links[0], to: "missing" }] }, origin);
    expect(bad?.neighbors).toHaveLength(2);
    expect(bad?.links).toEqual([]);
  });
});
