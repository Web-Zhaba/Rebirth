import { describe, expect, it } from "vitest";
import { buildCartRig, CART_CARGOS, CART_FRONT_Z, writeCart } from "./cartModel";
import type { Detail } from "./villagerModel";

describe("cartModel", () => {
  it("builds finite, unit-normal, grounded meshes within compact dimensions for every cargo and detail", () => {
    for (const cargo of CART_CARGOS) {
      const fine = buildCartRig(cargo, 1);
      const coarse = buildCartRig(cargo, 0);
      expect(fine.vertices, `${cargo} fine`).toBeGreaterThan(coarse.vertices);

      for (const [detail, rig] of [[1, fine], [0, coarse]] as [Detail, typeof fine][]) {
        expect(rig.vertices, `${cargo}:${detail}`).toBeGreaterThan(50);
        expect(rig.parts).toHaveLength(3);

        const out = new Float32Array(rig.vertices * 9);
        const next = writeCart(rig, [0, 1], [0, 0, 0], 0, 0, out, 0);
        expect(next).toBe(rig.vertices * 9);

        let minX = Infinity, maxX = -Infinity;
        let minY = Infinity, maxY = -Infinity;
        let minZ = Infinity, maxZ = -Infinity;

        for (let i = 0; i < out.length; i += 9) {
          const x = out[i], y = out[i + 1], z = out[i + 2];
          const nx = out[i + 3], ny = out[i + 4], nz = out[i + 5];
          const r = out[i + 6], g = out[i + 7], b = out[i + 8];
          expect(Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)).toBe(true);
          expect(Math.hypot(nx, ny, nz)).toBeCloseTo(1, 4);
          expect(r).toBeGreaterThanOrEqual(0);
          expect(r).toBeLessThanOrEqual(1);
          expect(g).toBeGreaterThanOrEqual(0);
          expect(g).toBeLessThanOrEqual(1);
          expect(b).toBeGreaterThanOrEqual(0);
          expect(b).toBeLessThanOrEqual(1);

          minX = Math.min(minX, x);
          maxX = Math.max(maxX, x);
          minY = Math.min(minY, y);
          maxY = Math.max(maxY, y);
          minZ = Math.min(minZ, z);
          maxZ = Math.max(maxZ, z);
        }

        expect(minZ, `${cargo}:${detail} minZ`).toBeGreaterThanOrEqual(-0.01);
        expect(minZ, `${cargo}:${detail} minZ`).toBeLessThanOrEqual(0.02);
        expect(maxX - minX, `${cargo}:${detail} width`).toBeLessThanOrEqual(1.3);
        expect(maxY - minY, `${cargo}:${detail} length`).toBeLessThanOrEqual(2.6);
        expect(maxZ, `${cargo}:${detail} height`).toBeLessThanOrEqual(1.7);
      }
    }
  });

  it("rolls wheels forward in the direction of travel when walked increases", () => {
    const rig = buildCartRig("goods", 1);
    const dir: [number, number] = [0.6, 0.8];
    const out0 = new Float32Array(rig.vertices * 9);
    const out1 = new Float32Array(rig.vertices * 9);
    writeCart(rig, dir, [0, 0, 0], 0, 0, out0, 0);
    writeCart(rig, dir, [0, 0, 0], 0.05, 0, out1, 0);

    // Find the topmost vertex in the front wheel part (part 1) at walked = 0
    const start = rig.parts[1].start * 9;
    const end = (rig.parts[1].start + rig.parts[1].count) * 9;
    let topIdx = start;
    for (let i = start; i < end; i += 9) {
      if (out0[i + 2] > out0[topIdx + 2]) topIdx = i;
    }

    const dx = out1[topIdx] - out0[topIdx];
    const dy = out1[topIdx + 1] - out0[topIdx + 1];
    expect(dx * dir[0] + dy * dir[1]).toBeGreaterThan(0.01);
  });

  it("pitches the front upward on positive terrain slope and makes settlers canopy taller than stone", () => {
    const stone = buildCartRig("stone", 1);
    const settlers = buildCartRig("settlers", 1);

    const flat = new Float32Array(stone.vertices * 9);
    const uphill = new Float32Array(stone.vertices * 9);
    writeCart(stone, [0, 1], [0, 0, 0], 0, 0, flat, 0);
    writeCart(stone, [0, 1], [0, 0, 0], 0, 0.2, uphill, 0);

    const bodyStart = stone.parts[0].start * 9;
    const bodyEnd = (stone.parts[0].start + stone.parts[0].count) * 9;
    let frontMaxFlat = -Infinity, rearMinFlat = Infinity;
    let frontMaxUp = -Infinity, rearMinUp = Infinity;
    for (let i = bodyStart; i < bodyEnd; i += 9) {
      if (flat[i + 1] > CART_FRONT_Z) {
        frontMaxFlat = Math.max(frontMaxFlat, flat[i + 2]);
        frontMaxUp = Math.max(frontMaxUp, uphill[i + 2]);
      } else if (flat[i + 1] < -0.5) {
        rearMinFlat = Math.min(rearMinFlat, flat[i + 2]);
        rearMinUp = Math.min(rearMinUp, uphill[i + 2]);
      }
    }
    expect(frontMaxUp - rearMinUp).toBeGreaterThan(frontMaxFlat - rearMinFlat + 0.2);

    const stoneOut = new Float32Array(stone.vertices * 9);
    const settlersOut = new Float32Array(settlers.vertices * 9);
    writeCart(stone, [0, 1], [0, 0, 0], 0, 0, stoneOut, 0);
    writeCart(settlers, [0, 1], [0, 0, 0], 0, 0, settlersOut, 0);
    let maxStoneZ = 0, maxSettlersZ = 0;
    for (let i = 0; i < stoneOut.length; i += 9) maxStoneZ = Math.max(maxStoneZ, stoneOut[i + 2]);
    for (let i = 0; i < settlersOut.length; i += 9) maxSettlersZ = Math.max(maxSettlersZ, settlersOut[i + 2]);
    expect(maxSettlersZ).toBeGreaterThan(maxStoneZ + 0.2);
  });

  it("keeps all cargo inside the cart bed walls without protruding past tailgate or sides", () => {
    for (const cargo of CART_CARGOS) {
      const rig = buildCartRig(cargo, 1);
      const out = new Float32Array(rig.vertices * 9);
      writeCart(rig, [0, 1], [0, 0, 0], 0, 0, out, 0);

      const bodyStart = rig.parts[0].start * 9;
      const bodyEnd = (rig.parts[0].start + rig.parts[0].count) * 9;
      for (let i = bodyStart; i < bodyEnd; i += 9) {
        const x = out[i];
        const y = out[i + 1];
        const z = out[i + 2];
        expect(y, `${cargo} rear overhang`).toBeGreaterThanOrEqual(-0.881);
        if (cargo !== "settlers") {
          if (z >= 0.53) expect(Math.abs(x), `${cargo} side overhang`).toBeLessThanOrEqual(0.505);
          if (y > 0.865 && y < 1.44) {
            expect(Math.abs(x), `${cargo} front overhang`).toBeGreaterThanOrEqual(0.2);
            expect(Math.abs(x), `${cargo} front overhang`).toBeLessThanOrEqual(0.33);
          }
        }
      }
    }
  });
});
