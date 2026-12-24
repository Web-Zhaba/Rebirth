import { describe, expect, it } from "vitest";
import { BUILDINGS } from "../sim/buildings";
import { DEFAULT_FLAG, type FlagDesign } from "../sim/heraldry";
import { DOOR, GATE, PATTERN, pointInRing, rgb, signedArea, type Model, type XY } from "./modelGeometry";
import { buildTownModel } from "./townModels";

// Footprint the way growth.ts makes it: along the road (x) by deep (y), the road below (front = -y).
const lot = (along: number, deep: number, cx = 0, cy = 0): XY[] => [[cx - along / 2, cy - deep / 2], [cx + along / 2, cy - deep / 2], [cx + along / 2, cy + deep / 2], [cx - along / 2, cy + deep / 2]];
const FRONT: XY = [0, -1];

function check(m: Model): void {
  const n = m.positions.length / 3;
  expect(n).toBeGreaterThan(0);
  expect(m.normals.length).toBe(m.positions.length);
  expect(m.colors.length).toBe(m.positions.length);
  expect(m.facade.length).toBe(n * 4);
  expect(m.indices.length % 3).toBe(0);
  expect(m.indices.every((i) => i >= 0 && i < n)).toBe(true);
  expect([...m.positions, ...m.normals, ...m.colors, ...m.facade].every(Number.isFinite)).toBe(true);
}
const zMax = (m: Model) => Math.max(...m.positions.filter((_, i) => i % 3 === 2));
const zMin = (m: Model) => Math.min(...m.positions.filter((_, i) => i % 3 === 2));
const xyRange = (m: Model) => {
  const xs = m.positions.filter((_, i) => i % 3 === 0), ys = m.positions.filter((_, i) => i % 3 === 1);
  return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
};
// Walls (vertices) carrying a door or gate code, with their outward normal.
const doorWalls = (m: Model) => {
  const out: { code: number; n: [number, number] }[] = [];
  for (let i = 0; i < m.facade.length / 4; i++) {
    const code = m.facade[i * 4 + 3];
    if (code >= DOOR && code < 30) out.push({ code, n: [m.normals[i * 3], m.normals[i * 3 + 1]] });
  }
  return out;
};

describe("buildTownModel", () => {
  it("builds valid meshes for every template, seed, level and orientation", () => {
    for (const t of Object.values(BUILDINGS))
      for (const seed of [1, 2, 3, 42, 777])
        for (const rot of [0, 0.7]) {
          const c = Math.cos(rot), s = Math.sin(rot);
          const ring = lot(t.along, t.deep, 30, -12).map(([x, y]): XY => [x * c - y * s, x * s + y * c]);
          check(buildTownModel(ring, t.height, t.id, { seed, front: [-s * -1, -c], level: seed % 2 ? 1 : 2, upgrading: seed === 3 }));
        }
  });
  it("survives odd input", () => {
    for (const ring of [[], [[0, 0]], lot(0.4, 0.4)] as XY[][]) for (const h of [0, NaN, -2, 1e5]) check(buildTownModel(ring, h, "izba", { front: FRONT }));
    check(buildTownModel(lot(6, 7), 5, "no-such-template"));
  });
  it("stands on the ground and stays near its lot (eaves, porch and sign reach a little past it)", () => {
    for (const t of Object.values(BUILDINGS))
      for (const seed of [1, 2, 3]) {
        const m = buildTownModel(lot(t.along, t.deep), t.height, t.id, { seed, front: FRONT });
        expect(zMin(m)).toBeGreaterThanOrEqual(0);
        const r = xyRange(m);
        expect(r.x0).toBeGreaterThan(-t.along / 2 - 1.2);
        expect(r.x1).toBeLessThan(t.along / 2 + 1.2);
        expect(r.y0).toBeGreaterThan(-t.deep / 2 - 1.2);
        expect(r.y1).toBeLessThan(t.deep / 2 + 1.2);
      }
  });
  it("keeps a building's look and varies between buildings", () => {
    const ring = lot(6, 7, 10, 20);
    expect(buildTownModel(ring, 5, "izba", { front: FRONT })).toEqual(buildTownModel(ring, 5, "izba", { front: FRONT }));
    const looks = new Set([1, 2, 3, 4, 5, 6, 7, 8].map((seed) => JSON.stringify(buildTownModel(ring, 5, "izba", { seed, front: FRONT }).colors.slice(0, 3)) + zMax(buildTownModel(ring, 5, "izba", { seed, front: FRONT })).toFixed(2)));
    expect(looks.size).toBeGreaterThanOrEqual(5);
  });
  it("puts the door on the wall facing the street", () => {
    for (const seed of [1, 2, 3, 4]) {
      const walls = doorWalls(buildTownModel(lot(6, 7), 5, "izba", { seed, front: FRONT }));
      expect(walls.length).toBeGreaterThan(0);
      for (const w of walls) expect(w.n[1]).toBeLessThan(-0.9);
      const side = doorWalls(buildTownModel(lot(6, 7), 5, "izba", { seed, front: [1, 0] }));
      for (const w of side) expect(w.n[0]).toBeGreaterThan(0.9);
    }
    expect(doorWalls(buildTownModel(lot(6, 7), 5, "izba", { seed: 1 }))).toHaveLength(0);
  });
  it("gives barns and workshops a gate, houses a door", () => {
    expect(doorWalls(buildTownModel(lot(8, 10), 6, "gumno", { seed: 1, front: FRONT })).every((w) => w.code >= GATE)).toBe(true);
    expect(doorWalls(buildTownModel(lot(6, 5), 4, "smithy", { seed: 1, front: FRONT })).every((w) => w.code >= GATE)).toBe(true);
    expect(doorWalls(buildTownModel(lot(6, 7), 5, "izba", { seed: 1, front: FRONT })).every((w) => w.code === PATTERN.cabin + DOOR || w.code === PATTERN.house + DOOR)).toBe(true);
  });
  it("rebuilt houses are a floor higher", () => {
    for (const seed of [1, 2, 3]) {
      const a = buildTownModel(lot(6, 7), 5, "izba", { seed, front: FRONT, level: 1 });
      const b = buildTownModel(lot(6, 7), 6.5, "izba", { seed, front: FRONT, level: 2 });
      expect(zMax(b)).toBeGreaterThan(zMax(a) + 1);
    }
  });
  it("an overlay tint colours the walls", () => {
    const m = buildTownModel(lot(6, 7), 5, "izba", { seed: 1, front: FRONT, tint: "#ff0000" });
    let red = 0;
    for (let i = 0; i < m.colors.length; i += 3) if (m.colors[i] === 1 && m.colors[i + 1] === 0 && m.colors[i + 2] === 0) red++;
    expect(red).toBeGreaterThan(8);
  });
  it("yards stay low, houses rise", () => {
    expect(zMax(buildTownModel(lot(3, 3), 1, "garden", { seed: 1 }))).toBeLessThan(0.6);
    expect(zMax(buildTownModel(lot(6, 6), 1, "dig", { seed: 1 }))).toBeLessThan(2);
    expect(zMax(buildTownModel(lot(6, 7), 5, "izba", { seed: 1, front: FRONT }))).toBeGreaterThan(4);
  });
});

describe("smoke emitters", () => {
  // the highest vertex within 0.9 m of a point: for a chimney top, the chimney itself
  const highestAt = (m: Model, x: number, y: number) => {
    let z = -Infinity;
    for (let i = 0; i < m.positions.length; i += 3) if (Math.hypot(m.positions[i] - x, m.positions[i + 1] - y) < 0.9) z = Math.max(z, m.positions[i + 2]);
    return z;
  };
  it("report every chimney top: above the roof, inside the footprint", () => {
    let found = 0;
    for (const id of ["izba", "izba5", "shop", "tavern", "healer", "smithy", "pottery"])
      for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
        const t = BUILDINGS[id];
        const ring = lot(t.along, t.deep, 30, -12);
        const m = buildTownModel(ring, t.height, id, { seed, front: FRONT });
        for (const [x, y, z] of m.smoke ?? []) {
          found++;
          expect(pointInRing(x, y, ring)).toBe(true);
          expect(z).toBeGreaterThan(1.5); // higher than a man (a kiln stub is the lowest)
          expect(z).toBeLessThanOrEqual(zMax(m) + 1e-9);
          expect(highestAt(m, x, y)).toBeCloseTo(z, 6); // nothing of the roof rises over it
        }
      }
    expect(found).toBeGreaterThan(20);
  });
  it("the smithy has its big chimney, the pottery its kiln, a tavern two", () => {
    for (const seed of [1, 2, 3]) {
      expect(buildTownModel(lot(6, 5), 4, "smithy", { seed, front: FRONT }).smoke?.length).toBeGreaterThanOrEqual(1);
      expect(buildTownModel(lot(6, 5), 4, "pottery", { seed, front: FRONT }).smoke?.length).toBeGreaterThanOrEqual(1);
      expect(buildTownModel(lot(12, 10), 7, "tavern", { seed, front: FRONT }).smoke?.length).toBe(2);
    }
  });
  it("the weaver is a house with a door (not a workshop gate) and no chimney", () => {
    const w = BUILDINGS.weaver;
    for (const seed of [1, 2, 3]) {
      const m = buildTownModel(lot(w.along, w.deep), w.height, "weaver", { seed, front: FRONT });
      expect(m.smoke ?? []).toHaveLength(0);
      const walls = doorWalls(m);
      expect(walls.length).toBeGreaterThan(0);
      expect(walls.every((d) => d.code === PATTERN.house + DOOR)).toBe(true);
    }
  });
  it("the timber and stone yards are fuller than the woodcutter's and the quarry, and under their own height", () => {
    const ring = (id: string) => lot(BUILDINGS[id].along, BUILDINGS[id].deep);
    for (const [store, other] of [["logyard", "woodcutter"], ["stoneyard", "quarry"]] as const) {
      const a = buildTownModel(ring(store), BUILDINGS[store].height, store, { seed: 1, front: FRONT });
      const b = buildTownModel(ring(store), BUILDINGS[store].height, other, { seed: 1, front: FRONT });
      expect(a.positions.length).toBeGreaterThan(b.positions.length);
      expect(a.smoke ?? []).toHaveLength(0);
    }
    expect(zMax(buildTownModel(ring("logyard"), 4, "logyard", { seed: 1, front: FRONT }))).toBeLessThan(4.2);
    expect(zMax(buildTownModel(ring("stoneyard"), 2, "stoneyard", { seed: 1, front: FRONT }))).toBeLessThan(2.2);
  });
  it("the town hall's clock tower stands over its hall and roof, and it has no chimney", () => {
    const t = BUILDINGS.townhall;
    for (const seed of [1, 2, 3]) {
      const m = buildTownModel(lot(t.along, t.deep), t.height, "townhall", { seed, front: FRONT });
      expect(zMax(m)).toBeGreaterThan(t.height + 1.5);
      expect(zMax(m)).toBeLessThan(t.height * 1.95);
      expect(m.smoke ?? []).toHaveLength(0);
    }
  });
  it("pieces the saved design into a single 3 × 2 m flag, including overlapping and clipped charges", () => {
    const flag: FlagDesign = { pattern: "cross", field: "#012345", division: "#bcde12", layers: [
      { symbol: "sun", x: 75, y: 50, size: 48, color: "#345678" },
      { symbol: "wheat", x: 72, y: 53, size: 45, color: "#456789" },
      { symbol: "star", x: 20, y: 20, size: 50, color: "#789abc" },
    ] };
    const hall = BUILDINGS.townhall;
    const mesh = buildTownModel(lot(hall.along, hall.deep), hall.height, hall.id, { flag, front: FRONT });
    const area = new Map([flag.field, flag.division, ...flag.layers.map(l => l.color)].map(c => [rgb(c).join(), 0]));
    for (let i = 0; i < mesh.indices.length; i += 3) {
      const indices = mesh.indices.slice(i, i + 3).map(v => v * 3);
      const color = mesh.colors.slice(indices[0], indices[0] + 3).join();
      if (area.has(color)) {
        const face = indices.map((v): XY => [mesh.positions[v], mesh.positions[v + 2]]);
        area.set(color, area.get(color)! + Math.abs(signedArea(face)));
      }
    }
    expect([...area.values()].every(a => a > 0)).toBe(true);
    expect([...area.values()].reduce((sum, a) => sum + a, 0)).toBeCloseTo(6, 6);
  });
  it("flies no cloth until the settlement has chosen its colours: the bare pole is shorter than the dressed one", () => {
    const hall = BUILDINGS.townhall;
    const bare = buildTownModel(lot(hall.along, hall.deep), hall.height, hall.id, { front: FRONT });
    const dressed = buildTownModel(lot(hall.along, hall.deep), hall.height, hall.id, { flag: DEFAULT_FLAG, front: FRONT });
    expect(dressed.positions.length).toBeGreaterThan(bare.positions.length);
  });
  it("yards and sheds have none", () => {
    for (const id of ["garden", "well", "dig", "woodcutter", "market"]) expect(buildTownModel(lot(6, 6), 3, id, { seed: 1, front: FRONT }).smoke ?? []).toHaveLength(0);
  });
  it("move with the footprint", () => {
    const a = buildTownModel(lot(6, 7), 5, "izba5", { seed: 3, front: FRONT }).smoke ?? [];
    const b = buildTownModel(lot(6, 7, 100, 50), 5, "izba5", { seed: 3, front: FRONT }).smoke ?? [];
    expect(b).toHaveLength(a.length);
    a.forEach(([x, y, z], i) => {
      expect(b[i][0]).toBeCloseTo(x + 100, 6);
      expect(b[i][1]).toBeCloseTo(y + 50, 6);
      expect(b[i][2]).toBeCloseTo(z, 6);
    });
  });
});
