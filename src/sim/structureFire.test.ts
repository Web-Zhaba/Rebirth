import { describe, expect, it } from "vitest";
import { BUILDINGS, startLevel } from "./buildings";
import { advanceBuildings, emptyGrowth } from "./growth";
import { emptyRoads } from "./roads";
import { parseSave } from "./save";
import { finishAll } from "./admin";
import { homeDamageMood } from "./needs";
import { dailyEconomy, payMaterials } from "./production";
import { maintenanceCost } from "./maintenanceCost";
import { damageBuilding, repairBuildings, weatherBuildings } from "./structureFire";
import type { Building, SimState } from "./types";
import { emptyZones } from "./zones";

const city = { name: "Woodland", lat: 23, lng: 13, foundedAt: 1_800_000_000_000 };

function town(template: string): SimState {
  const t = BUILDINGS[template];
  const b: Building = {
    id: 1, template, zone: t.zone, state: "active", paid: true, level: startLevel(template), streak: 2,
    lot: { cx: 100, cy: 12, angle: 0, w: t.w, d: t.d }, side: 1,
    footprint: [[96, 8], [104, 8], [104, 16], [96, 16]], height: t.height, labor: t.labor, done: t.labor, created: 0,
  };
  return {
    ...emptyGrowth(1), zones: emptyZones(), roads: emptyRoads(), buildings: { 1: b },
    nextBuildingId: 2, realTime: city.foundedAt, gameMinutes: 0,
  };
}

const reload = (s: SimState) => parseSave(JSON.parse(JSON.stringify({ version: 4, city, sim: s })), city.foundedAt)!.sim;

describe("building durability", () => {
  it("keeps residents in a damaged home through 10% and applies a gradual penalty only there", () => {
    const s = town("izba5");
    const [h, other] = Object.values(s.households);
    h.home = 1;
    const half = damageBuilding(s, 1, 50);
    const critical = damageBuilding(half, 1, 40);
    expect(s.buildings[1].durability).toBeUndefined();
    expect(reload(half).buildings[1].durability).toBe(50);
    expect(reload(critical).buildings[1]).toMatchObject({ durability: 10, state: "active" });
    expect(critical.households[h.id].home).toBe(1);
    expect(homeDamageMood(critical.buildings[1])).toBe(-18);
    const normal = dailyEconomy(s);
    const lower = dailyEconomy(half);
    const lowest = dailyEconomy(critical);
    expect(normal.households[h.id].mood - lower.households[h.id].mood).toBeCloseTo(2.5);
    expect(normal.households[h.id].mood - lowest.households[h.id].mood).toBeCloseTo(4.5);
    expect(lowest.households[other.id].mood).toEqual(normal.households[other.id].mood);
    expect(damageBuilding(critical, 1, 0.1).buildings[1].state).toBe("building");
  });

  it("repairs the weakest safe structure first and shares remaining labor", () => {
    const s = town("woodcutter");
    const b = s.buildings[1];
    s.buildings[2] = { ...b, id: 2 };
    const partial = damageBuilding(damageBuilding(s, 1, 20), 2, 60);
    const price = b.labor * 0.55;
    const repair = repairBuildings(partial, price * 0.7);
    expect(repair.buildings[1].durability).toBeCloseTo(90);
    expect(repair.buildings[2].durability).toBeUndefined();
    const logs = maintenanceCost(b, 70)!.logs;
    expect(repair.stock.logs).toBeCloseTo(partial.stock.logs - logs);
    const noSupplies = { ...partial, stores: {}, stock: { ...partial.stock, logs: 0, planks: 0, stone: 0 } };
    expect(repairBuildings(noSupplies, price)).toBe(noSupplies);
    const fire = { structureId: 2, buildingId: 0, x: 100, y: 12, at: 0, phase: "burning" as const, intensity: 0.6 };
    const burning = { ...partial, weather: { ...partial.weather, fire } };
    const safeOnly = repairBuildings(burning, price);
    expect(safeOnly.buildings[2].durability).toBe(40);
    expect(safeOnly.buildings[1].durability).toBeUndefined();
    expect(repairBuildings(safeOnly, price)).toBe(safeOnly);
    expect(repairBuildings(s, 10)).toBe(s);
  });

  it("keeps old saves at full health and discards malformed durability", () => {
    const s = town("woodcutter");
    expect(reload(s).buildings[1].durability).toBeUndefined();
    for (const bad of [101, -5, NaN, 4]) {
      s.buildings[1].durability = bad;
      expect(reload(s).buildings[1].durability).toBeUndefined();
    }
  });

  it("displaces occupants, cancels an extension and pays the rebuild cost after reload", () => {
    const s = town("izba5");
    const b = s.buildings[1];
    b.upgrade = { labor: 30, done: 10, paid: true };
    const h = Object.values(s.households)[0];
    h.home = 1;
    s.incoming.push({ house: 1, arrive: 300 });
    const damaged = damageBuilding(s, 1, 95);
    expect(h.home).toBe(1);
    expect(b.state).toBe("active");
    expect(damaged.households[h.id].home).toBeNull();
    expect(damaged.incoming).toHaveLength(0);
    expect(damaged.stock).toBe(s.stock);
    expect(damaged.events.at(-1)?.pos).toEqual([100, 12]);
    expect(damaged.buildings[1].upgrade).toBeUndefined();
    const raw = JSON.parse(JSON.stringify({ version: 4, city, sim: damaged }));
    const saved = parseSave(raw, city.foundedAt)!.sim;
    expect(saved.buildings[1]).toMatchObject({ state: "building", paid: false, done: 0.45 * b.labor, level: b.level });
    expect(saved.buildings[1].durability).toBe(5);
    const budget = { left: b.labor * 0.55 + 1 };
    const paid = payMaterials(saved.buildings, saved.stock, budget.left);
    expect(paid.buildings[1].paid).toBe(true);
    expect(paid.stock.logs).toBeCloseTo(saved.stock.logs - maintenanceCost(saved.buildings[1])!.logs);
    const rebuilt = advanceBuildings(paid.buildings, budget.left, Infinity, [], false, undefined, budget);
    expect(budget.left).toBeCloseTo(1);
    expect(rebuilt[1].durability).toBeUndefined();
    expect(finishAll(saved).buildings[1].durability).toBeUndefined();
    expect(rebuilt[1]).toMatchObject({ id: 1, state: "active", level: b.level, done: b.labor });
  });

  it("frees the workers for the repair and ignores repeat damage", () => {
    const s = town("woodcutter");
    const r = Object.values(s.residents)[0];
    r.job = 1;
    r.commute = 5;
    const damaged = damageBuilding(s, 1, 120);
    expect(damaged.residents[r.id]).toMatchObject({ job: null, commute: null });
    expect(r.job).toBe(1);
    expect(damageBuilding(damaged, 1, 1)).toBe(damaged);
    expect(damageBuilding(damaged, 99, 1)).toBe(damaged);
  });

  it("accumulates wear only on structures, preserves it on reload and adds damage from weather", () => {
    const s = town("woodcutter");
    const calm = weatherBuildings(s);
    expect(calm.buildings[1].durability).toBeLessThan(100);
    expect(calm.buildings[1].weathered).toBeCloseTo(100 - calm.buildings[1].durability!);
    expect(reload(calm).buildings[1].weathered).toBeCloseTo(calm.buildings[1].weathered!);
    const severe = weatherBuildings({ ...s, weather: { ...s.weather,
      site: { lat: 47, lng: 25, elev: 100, phase: 0, seed: 1, biome: "broadleaf" },
      yesterday: { min: -21, max: 3, rain: 33, gust: 37, hazard: 8 },
    } });
    expect(severe.buildings[1].durability).toBeLessThan(90);
    expect(weatherBuildings(town("excavation")).buildings[1].weathered).toBeUndefined();
    const repaired = repairBuildings(severe, 1_000);
    expect(repaired.buildings[1].weathered).toBeUndefined();
  });

  it("leaves excavation sites and unfinished projects alone", () => {
    const dig = town("excavation");
    expect(damageBuilding(dig, 1, 100)).toBe(dig);
    const s = town("smithy");
    s.buildings[1].state = "planned";
    expect(damageBuilding(s, 1, 100)).toBe(s);
  });
});
