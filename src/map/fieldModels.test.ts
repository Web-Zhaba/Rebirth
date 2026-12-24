import { describe, expect, it } from "vitest";
import { buildFieldModel } from "./fieldModels";
import type { XY } from "./modelGeometry";

const rect: XY[] = [[0, 0], [80, 0], [80, 60], [0, 60]];

function assertValidModel(m: ReturnType<typeof buildFieldModel>) {
  expect(m.positions.length).toBeGreaterThan(0);
  expect(m.indices.length).toBeGreaterThan(0);
  expect(m.positions.length % 3).toBe(0);
  expect(m.normals.length).toBe(m.positions.length);
  expect(m.colors.length).toBe(m.positions.length);
  expect(m.indices.length % 3).toBe(0);
  for (const v of m.positions) expect(Number.isFinite(v)).toBe(true);
  for (const n of m.normals) expect(Number.isFinite(n)).toBe(true);
}

describe("buildFieldModel", () => {
  it("builds valid fence and gate geometry for worked fields", () => {
    const m = buildFieldModel(rect, { worked: true, harvBand: 0, ploughed: false, gateTarget: [40, -20] }, 7, null);
    assertValidModel(m);
  });

  it("leaves a cart gate opening on the chosen edge of a worked field", () => {
    // Gate target near bottom edge (y = 0, x = 40): no vertex should sit right at (40, 0) in the middle of the gate.
    const m = buildFieldModel(rect, { worked: true, harvBand: 0, ploughed: false, gateTarget: [40, -10] }, 3, null);
    let nearGateMid = 0;
    for (let i = 0; i < m.positions.length; i += 3) {
      const x = m.positions[i], y = m.positions[i + 1];
      if (Math.abs(y) < 0.25 && Math.abs(x - 40) < 1.5) nearGateMid++;
    }
    expect(nearGateMid).toBe(0);
  });

  it("builds sparser fences for fallow fields than worked fields", () => {
    const worked = buildFieldModel(rect, { worked: true, harvBand: 0, ploughed: false }, 11, null);
    const fallow = buildFieldModel(rect, { worked: false, harvBand: 0, ploughed: false }, 11, null);
    assertValidModel(fallow);
    expect(fallow.indices.length).toBeLessThan(worked.indices.length);
  });

  it("adds harvest stooks when harvested and unploughed", () => {
    const bare = buildFieldModel(rect, { worked: true, harvBand: 0, ploughed: false }, 5, null);
    const harvested = buildFieldModel(rect, { worked: true, harvBand: 1, ploughed: false }, 5, null);
    const ploughed = buildFieldModel(rect, { worked: true, harvBand: 1, ploughed: true }, 5, null);
    expect(harvested.indices.length).toBeGreaterThan(bare.indices.length);
    expect(ploughed.indices.length).toBe(bare.indices.length);
  });

  it("seats geometry onto the terrain ground callback", () => {
    const hill = (x: number, y: number) => 12 + x * 0.05 + y * 0.02;
    const m = buildFieldModel(rect, { worked: true, harvBand: 0.5, ploughed: false }, 9, hill);
    assertValidModel(m);
    let minZ = Infinity;
    for (let i = 2; i < m.positions.length; i += 3) minZ = Math.min(minZ, m.positions[i]);
    expect(minZ).toBeGreaterThan(10);
  });
});
