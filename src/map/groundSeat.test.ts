import { describe, expect, it } from "vitest";
import { buildHeritageModel } from "./heritageModels";
import { drapeRoad, ROAD_LIFT, seatBridge, seatBuilding, seatDrape, seatPier, seatTerrace } from "./groundSeat";
import { PATTERN, type Model, type XY } from "./modelGeometry";
import { buildRoadModel } from "./roadModels";
import { buildTownModel, townSeat } from "./townModels";

const zs = (m: Model) => m.positions.filter((_, i) => i % 3 === 2);
const ring: XY[] = [[0, 0], [10, 0], [10, 6], [0, 6]];

describe("groundSeat", () => {
  it("lifts a building with cut-and-fill and fills a masonry plinth below the lowest ground", () => {
    const m = buildHeritageModel(ring, 6, "house");
    const slope = (x: number) => 100 + x * 0.3; // 3 m across the lot
    const s = seatBuilding(m, ring, slope, "#888888");
    const base = Math.min(...zs(m));
    // the original vertices moved up by top - MAX_EMBED (0.32 m)
    expect(zs(s).slice(0, zs(m).length).every((z, i) => Math.abs(z - zs(m)[i] - 102.68) < 1e-9)).toBe(true);
    expect(base).toBeCloseTo(0, 6);
    // the plinth reaches below the lowest ground
    expect(Math.min(...zs(s))).toBeLessThan(100);
    expect(s.indices.length).toBeGreaterThan(m.indices.length);
    expect(Math.max(...s.indices)).toBeLessThan(s.positions.length / 3);
  });

  it("seats a pier on its piles: no plinth, the deck at the top of the lot, every pile down to the ground under it", () => {
    const lot: XY[] = [[0, 0], [6, 0], [6, 6], [0, 6]];
    const m = buildTownModel(lot, 3, "fisher", { seed: 1 });
    const ground = (x: number) => 100 + x * 0.5; // 3 m across the lot
    const s = seatPier(m, lot, ground);
    expect(s.positions.length).toBe(m.positions.length);
    expect(m.workSpots?.[0].height).toBe(0.6);
    expect(s.workSpots?.[0].height).toBeCloseTo(103.6);
    for (let k = 0; k < m.positions.length; k += 3) {
      const z0 = m.positions[k + 2], z1 = s.positions[k + 2];
      if (z0 > 0.01) expect(z1).toBeCloseTo(z0 + 103, 9);
      else expect(z1).toBeCloseTo(ground(m.positions[k]) - 0.3, 9); // piles reach the ground under them
    }
  });

  it("keeps the facade height above the model's own ground (windows are laid out by it)", () => {
    const m = buildHeritageModel(ring, 6, "house");
    const s = seatBuilding(m, ring, (x) => 130 + x * 0.3, "#888888");
    // the height the facades are laid out by: the vertex's z less the lift the seat gave it (view/engine/models.ts)
    const facadeZ = (q: Model) => zs(q).map((z, k) => z - (q.lift?.[k] ?? 0));
    const own = facadeZ(m);
    facadeZ(s)
      .slice(0, own.length)
      .forEach((z, k) => expect(z).toBeCloseTo(own[k], 9));
    expect(Math.max(...zs(s))).toBeGreaterThan(133);
  });

  it("seats a well on its curb without a leveling plinth", () => {
    const lot: XY[] = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
    expect(townSeat("well")).toBe("piles");
    const m = buildTownModel(lot, 2.5, "well", { seed: 1 });
    const slope = (x: number) => 50 + x * 0.4;
    const s = seatPier(m, lot, slope);
    expect(s.positions.length).toBe(m.positions.length);
    expect(Math.min(...zs(s))).toBeLessThan(slope(-1));
    expect(Math.max(...zs(m))).toBeCloseTo(2.85, 5); // authored Sculta ridge/trim
    expect(Math.max(...zs(s))).toBeCloseTo(slope(1) + 2.85, 5);
    for (let k = 0; k < m.positions.length; k += 3) {
      const z = m.positions[k + 2];
      const expected = z <= 0.01 ? Math.min(slope(1), slope(m.positions[k])) - 0.3 : z + slope(1);
      expect(s.positions[k + 2]).toBeCloseTo(expected, 9);
    }
  });

  it("anchors door steps, porches, and front shop props on downhill slopes", () => {
    const shopLot: XY[] = [[-3.5, -4], [3.5, -4], [3.5, 4], [-3.5, 4]];
    const slope = (_x: number, y: number) => 100 + (y + 4) * 0.35; // front at y=-4 is 2.8 m lower than back at y=+4
    for (const kind of ["izba", "shop", "tavern"] as const) {
      const m = buildTownModel(shopLot, 5, kind, { seed: 2, front: [0, -1] });
      const s = seatBuilding(m, shopLot, slope, "#888888");
      // grounded props and landings reach into the downhill earth
      for (const prop of m.groundProps ?? []) {
        let minZ = Infinity;
        for (let k = prop.v0; k < prop.v1; k++) {
          const z = s.positions[k * 3 + 2];
          if (z < minZ) minZ = z;
        }
        expect(minZ, kind).toBeLessThan(slope(prop.at[0], prop.at[1]));
      }
      for (const entry of m.entries ?? []) {
        let minZ = Infinity;
        for (let k = entry.v0; k < entry.v1; k++) {
          const z = s.positions[k * 3 + 2];
          if (z < minZ) minZ = z;
        }
        expect(minZ, kind).toBeLessThan(slope(entry.at[0], entry.at[1] - entry.depth));
      }
      // stairs are added when the door landing is above the downhill ground
      expect(s.positions.length, kind).toBeGreaterThan(m.positions.length);
    }
  });

  it("drapes open-ground plots onto slopes without a plinth or leveling pad", () => {
    const lot: XY[] = [[-5, -5], [5, -5], [5, 5], [-5, 5]];
    const hill = (x: number, y: number) => 20 + 0.25 * x + Math.sin(y / 3);
    for (const kind of ["garden", "woodcutter", "orchard"] as const) {
      expect(townSeat(kind)).toBe("drape");
      const m = buildTownModel(lot, 2, kind, { seed: 1, front: [0, -1] });
      const s = seatDrape(m, hill);
      expect(s.positions.length, kind).toBe(m.positions.length);
      for (let i = 0; i < (m.workSpots ?? []).length; i++) {
        const w0 = m.workSpots![i];
        const w1 = s.workSpots![i];
        expect(w1.height).toBeCloseTo(w0.height + hill(w0.at[0], w0.at[1]), 6);
      }
    }
  });

  it("grades yarded buildings onto an earth-to-grass embankment on slopes and skips it on flat ground", () => {
    const lot: XY[] = [[-5, -4], [5, -4], [5, 4], [-5, 4]];
    expect(townSeat("smithy")).toBe("terrace");
    expect(townSeat("market")).toBe("terrace");
    const m = buildTownModel(lot, 4, "smithy", { seed: 1, front: [0, -1] });
    const flat = seatTerrace(m, lot, () => 40);
    expect(flat.positions.length).toBe(m.positions.length);

    const slope = (x: number) => 40 + x * 0.25;
    const graded = seatTerrace(m, lot, slope);
    expect(graded.positions.length).toBeGreaterThan(m.positions.length);
    const hasEarth = graded.facade.some((v, i) => i % 4 === 3 && v === PATTERN.earth);
    expect(hasEarth).toBe(true);
    for (let i = 0; i < graded.normals.length; i += 3) {
      expect(Math.hypot(graded.normals[i], graded.normals[i + 1], graded.normals[i + 2])).toBeCloseTo(1, 4);
    }
  });

  it("adds no plinth on flat ground", () => {
    const m = buildHeritageModel(ring, 6, "house");
    const s = seatBuilding(m, ring, () => 50, "#888888");
    expect(s.positions.length).toBe(m.positions.length);
    expect(Math.min(...zs(s))).toBeCloseTo(50, 6);
  });

  it("drapes a ground road over the relief vertex by vertex", () => {
    const pts: XY[] = [[0, 0], [40, 0]];
    const m = buildRoadModel(pts, "dirt");
    const hill = (x: number) => 20 + 5 * Math.sin(x / 10);
    const d = drapeRoad(m, hill);
    for (let k = 0; k < d.positions.length; k += 3) {
      expect(d.positions[k + 2] - m.positions[k + 2]).toBeCloseTo(hill(d.positions[k]) + ROAD_LIFT, 6);
    }
    // the ribbon is resampled finely enough to follow the hill
    expect(new Set(m.positions.filter((_, i) => i % 3 === 0).map((x) => Math.round(x))).size).toBeGreaterThan(6);
  });

  it("runs a bridge deck straight between its banks and stands its feet on the riverbed", () => {
    const pts: XY[] = [[0, 0], [30, 0]];
    const m = buildRoadModel(pts, "bridge");
    const valley = (x: number) => 10 + Math.abs(x - 15) / 3; // banks at 15, riverbed at 10
    const s = seatBridge(m, pts, valley);
    for (let k = 0; k < s.positions.length; k += 3) {
      const z0 = m.positions[k + 2], z = s.positions[k + 2];
      if (z0 > 0.01) expect(z - z0).toBeCloseTo(15 + ROAD_LIFT, 6); // both banks at 15: a level deck, lifted like a road
      else expect(z).toBeCloseTo(Math.min(15, valley(s.positions[k])) + z0 + ROAD_LIFT, 6);
    }
    expect(Math.min(...zs(s))).toBeLessThan(11);
  });
});

describe("groundSeat smoke emitters", () => {
  it("rise with the building onto the relief, with and without a plinth", () => {
    const m = buildHeritageModel(ring, 6, "house", 3);
    expect(m.smoke?.length).toBeGreaterThan(0);
    for (const ground of [(x: number) => 100 + x * 0.3, (_x: number) => 100]) {
      const s = seatBuilding(m, ring, ground, "#888888");
      expect(s.smoke).toHaveLength(m.smoke!.length);
      s.smoke!.forEach(([x, y, z], i) => {
        expect(x).toBe(m.smoke![i][0]);
        expect(y).toBe(m.smoke![i][1]);
        expect(z).toBeCloseTo(m.smoke![i][2] + (ground(10) > 100 ? 102.68 : 100), 9);
      });
    }
  });
});
