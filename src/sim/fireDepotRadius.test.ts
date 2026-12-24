import { describe, expect, it } from "vitest";
import { BUILDINGS } from "./buildings";
import { applyCmd } from "./commands";
import { FIRE_DEPOT_RADIUS, fireDepotRadius, validFireDepotRadius } from "./fireDepotRadius";
import { emptyGrowth } from "./growth";
import { emptyRoads } from "./roads";
import { parseSave } from "./save";
import type { Building, SaveV4, SimState } from "./types";
import { emptyZones } from "./zones";

const now = 1800000000000;
const city = { name: "Test", lat: 59.1, lng: 37.9, foundedAt: now };

function building(id: number, template: string, fireRadius?: number): Building {
  const t = BUILDINGS[template];
  return { id, template, zone: t.zone, lot: { cx: 20 * id, cy: 12, angle: 0, w: t.w, d: t.d },
    side: 1, footprint: [[1, 1], [1, 8], [8, 8], [8, 1]], height: t.height, state: "active",
    labor: t.labor, done: t.labor, created: 0, paid: true, level: 1, streak: 0, fireRadius };
}

function town(radius?: number): SimState {
  return { ...emptyGrowth(1), realTime: now, gameMinutes: 100, roads: emptyRoads(), zones: emptyZones(),
    nextBuildingId: 3, buildings: { 1: building(1, "fireDepot", radius), 2: building(2, "well") } };
}

function roundtrip(sim: SimState) {
  const save: SaveV4 = { version: 4, city, sim };
  return parseSave(JSON.parse(JSON.stringify(save)), now)!.sim;
}

describe("fire depot radius", () => {
  it("uses a 150 m default and validates increments and finite bounds", () => {
    expect(fireDepotRadius({})).toBe(FIRE_DEPOT_RADIUS.default);
    for (let r = 50; r <= 300; r += 25) expect(validFireDepotRadius(r)).toBe(true);
    for (const r of [0, 49, 301, 151, -100, NaN, Infinity, "150", null, undefined]) expect(validFireDepotRadius(r)).toBe(false);
  });

  it("updates only the selected depot, rejecting invalid values and non-depots", () => {
    const s = town();
    const update = (id: number, radius: number) => applyCmd(s, { type: "setFireDepotRadius", id, radius }, undefined);
    expect(update(1, 150)).toMatchObject({ ok: true, unchanged: true });
    for (const [id, r] of [[1, 49], [1, 301], [1, 151], [1, Infinity], [2, 200], [7, 200]]) expect(update(id, r)).toMatchObject({ ok: false });
    const result = update(1, 250);
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.reason);
    expect(result.sim.buildings[1].fireRadius).toBe(250);
    expect(result.sim.buildings[2]).toBe(s.buildings[2]);
    expect(s.buildings[1].fireRadius).toBeUndefined();
    expect(roundtrip(result.sim).buildings[1].fireRadius).toBe(250);
  });

  it("loads old and corrupt radii with a safe default and discards a radius on a different building", () => {
    for (const radius of [undefined, 40, 1000000000, 151, Infinity]) {
      const s = town(radius);
      s.buildings[2].fireRadius = 200;
      const parsed = roundtrip(s);
      expect(parsed.buildings[1].fireRadius).toBe(150);
      expect(parsed.buildings[2].fireRadius).toBeUndefined();
    }
  });
});
