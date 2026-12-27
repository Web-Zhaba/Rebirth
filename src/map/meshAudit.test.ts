import { describe, expect, it } from "vitest";
import { ARCH_STYLE_IDS, resolveStyle } from "../sim/cultureCatalog";
import { cultureRole } from "../buildings/cultureRole";
import type { Model, XY } from "./modelGeometry";
import { buildTownModel } from "./townModels";
import { buildShelterModel } from "./shelterModels";
import { auditModelConnectivity } from "./meshAudit";

const lot = (w: number, d: number): XY[] => [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]];
const opts = { front: [0, -1] as XY, seed: 3 };
const style = (cultureId: string, t: string, eraId: 1 | 3 = 1) =>
  resolveStyle({ cultureId, role: cultureRole(t)!, eraId, site: { biomeKey: "broadleaf", available: ["raw.logs"], localEarth: true } })!;

function concatModels(models: Model[]): Model {
  const positions: number[] = [], normals: number[] = [], colors: number[] = [], facade: number[] = [], indices: number[] = [];
  for (const m of models) {
    const base = positions.length / 3;
    positions.push(...m.positions);
    normals.push(...m.normals);
    colors.push(...m.colors);
    facade.push(...m.facade);
    for (const i of m.indices) indices.push(base + i);
  }
  return { positions, normals, colors, facade, indices };
}

function summarize(id: string, m: Model) {
  const r = auditModelConnectivity(m);
  return r.floating.map((c) => `${id}: tris=${c.triCount} z=[${c.min[2].toFixed(2)},${c.max[2].toFixed(2)}] x=[${c.min[0].toFixed(2)},${c.max[0].toFixed(2)}] y=[${c.min[1].toFixed(2)},${c.max[1].toFixed(2)}]`);
}

function makeBox(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): Model {
  const v: [number, number, number][] = [
    [x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0],
    [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1],
  ];
  const faces: [number[], [number, number, number]][] = [
    [[0, 3, 2, 1], [0, 0, -1]], [[4, 5, 6, 7], [0, 0, 1]],
    [[0, 1, 5, 4], [0, -1, 0]], [[2, 3, 7, 6], [0, 1, 0]],
    [[0, 4, 7, 3], [-1, 0, 0]], [[1, 2, 6, 5], [1, 0, 0]],
  ];
  const positions: number[] = [], normals: number[] = [], colors: number[] = [], facade: number[] = [], indices: number[] = [];
  for (const [f, n] of faces) {
    const b = positions.length / 3;
    for (const k of f) { positions.push(...v[k]); normals.push(...n); colors.push(0.5, 0.5, 0.5); facade.push(0, 0, 0, 0); }
    indices.push(b, b + 1, b + 2, b, b + 2, b + 3);
  }
  return { positions, normals, colors, facade, indices };
}

describe("auditModelConnectivity", () => {
  it("accepts a grounded box and flags a detached floating box", () => {
    const grounded = auditModelConnectivity(makeBox(-1, -1, 0, 1, 1, 2));
    expect(grounded.components).toHaveLength(1);
    expect(grounded.floating).toHaveLength(0);

    const detached = auditModelConnectivity(concatModels([
      makeBox(-1, -1, 0, 1, 1, 1),
      makeBox(-1, -1, 2, 1, 1, 3),
    ]));
    expect(detached.components).toHaveLength(2);
    expect(detached.floating).toHaveLength(1);
    expect(detached.floating[0].min[2]).toBeCloseTo(2, 5);
  });

  it("merges parts touching mid-face without coincident vertices, and catches short gaps", () => {
    const connected = auditModelConnectivity(concatModels([
      makeBox(-0.1, -0.1, 0, 0.1, 0.1, 2),
      makeBox(-2, -2, 2, 2, 2, 2.2),
    ]));
    expect(connected.components).toHaveLength(1);
    expect(connected.floating).toHaveLength(0);

    const gapped = auditModelConnectivity(concatModels([
      makeBox(-0.1, -0.1, 0, 0.1, 0.1, 1.75),
      makeBox(-2, -2, 2, 2, 2, 2.2),
    ]));
    expect(gapped.components).toHaveLength(2);
    expect(gapped.floating).toHaveLength(1);
  });

  it("keeps all 9 cultural styles and default well free of floating geometry", () => {
    const issues: string[] = [];
    issues.push(...summarize("default/well", buildTownModel(lot(4, 4), 3, "well", opts)));
    for (const id of ARCH_STYLE_IDS) {
      issues.push(...summarize(`${id}/well`, buildTownModel(lot(4, 4), 3, "well", { ...opts, culture: style(id, "well") })));
    }
    expect(issues).toEqual([]);
  });

  it("keeps all 9 cultural dwellings, shelters, and townhalls free of floating geometry", () => {
    const issues: string[] = [];
    for (const id of ARCH_STYLE_IDS) {
      issues.push(...summarize(`${id}/izba-e1`, buildTownModel(lot(9, 8), 5, "izba", { ...opts, culture: style(id, "izba", 1) })));
      issues.push(...summarize(`${id}/izba-e3`, buildTownModel(lot(9, 8), 5, "izba", { ...opts, culture: style(id, "izba", 3) })));
      issues.push(...summarize(`${id}/shelter`, buildShelterModel(lot(4, 4), 2, "tent", style(id, "izba", 1))));
      issues.push(...summarize(`${id}/townhall-e3`, buildTownModel(lot(16, 12), 8, "townhall", { ...opts, culture: style(id, "townhall", 3) })));
    }
    expect(issues).toEqual([]);
  });

  it("keeps all 9 cultural styles connected on complex real-world foundations", () => {
    const shapes: Record<string, XY[]> = {
      L: [[-7, -6], [7, -6], [7, -1], [0, -1], [0, 6], [-7, 6]],
      U: [[-8, -6], [8, -6], [8, 6], [3, 6], [3, 0], [-3, 0], [-3, 6], [-8, 6]],
      T: [[-8, -6], [8, -6], [8, -1], [3, -1], [3, 6], [-3, 6], [-3, -1], [-8, -1]],
      trapezoid: [[-6, -5], [7, -4], [5, 5], [-7, 4]],
      hexagon: Array.from({ length: 6 }, (_, k): XY => [Math.cos((k * Math.PI) / 3) * 7, Math.sin((k * Math.PI) / 3) * 6]),
    };
    const issues: string[] = [];
    for (const id of ARCH_STYLE_IDS) {
      const s = style(id, "izba", 3);
      for (const [name, ring] of Object.entries(shapes)) {
        issues.push(...summarize(`${id}/${name}`, buildTownModel(ring, 6, "izba", { front: [0, -1], seed: 7, culture: s })));
      }
    }
    expect(issues).toEqual([]);
  });
});
