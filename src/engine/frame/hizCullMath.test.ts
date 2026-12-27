import { describe, expect, it } from "vitest";
import { hizMipLevel, hizSphereSpan, hizTestMinDepth, planHizPasses } from "./hizCullMath";

describe("hizCullMath", () => {
  it("computes conservative tangent bounds wider than naive r/w off-axis", () => {
    const [x0, x1] = hizSphereSpan(8, 20, 2, 0.5);
    const naive0 = (8 - 2) / (20 * 0.5);
    const naive1 = (8 + 2) / (20 * 0.5);
    expect(x0).toBeLessThanOrEqual(naive0);
    expect(x1).toBeGreaterThanOrEqual(naive1);
  });

  it("picks ceil(log2(span)) clamped to available levels", () => {
    expect(hizMipLevel(0, 8)).toBe(0);
    expect(hizMipLevel(1, 8)).toBe(0);
    expect(hizMipLevel(2, 8)).toBe(1);
    expect(hizMipLevel(3, 8)).toBe(2);
    expect(hizMipLevel(4, 8)).toBe(2);
    expect(hizMipLevel(5, 8)).toBe(3);
    expect(hizMipLevel(1000, 5)).toBe(4);
  });

  it("uses dual down2 passes on even mips and cuts dispatch count substantially", () => {
    const plan = planHizPasses(640, 360, 10);
    expect(plan.some((p) => p.dual)).toBe(true);
    expect(plan.length).toBeLessThan(9);
    const covered: number[] = [];
    for (const p of plan) {
      covered.push(p.mip);
      if (p.dual) covered.push(p.mip + 1);
    }
    expect(covered).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
  });

  it("never returns a nearer depth than the true minimum over the covered texels", () => {
    const w0 = 16, h0 = 16;
    const m0 = new Float32Array(w0 * h0).fill(0.5);
    m0[5 * w0 + 7] = 0.12;
    const pyramid: Float32Array[] = [m0];
    const dims: [number, number][] = [[w0, h0]];
    for (let k = 1; k < 5; k++) {
      const [pw, ph] = dims[k - 1];
      const nw = Math.max(1, pw >> 1), nh = Math.max(1, ph >> 1);
      const next = new Float32Array(nw * nh).fill(1);
      const prev = pyramid[k - 1];
      for (let y = 0; y < nh; y++) {
        for (let x = 0; x < nw; x++) {
          next[y * nw + x] = Math.min(
            prev[y * 2 * pw + x * 2],
            prev[y * 2 * pw + x * 2 + 1],
            prev[(y * 2 + 1) * pw + x * 2],
            prev[(y * 2 + 1) * pw + x * 2 + 1],
          );
        }
      }
      pyramid.push(next);
      dims.push([nw, nh]);
    }
    const res = hizTestMinDepth(pyramid, dims, 6 / 16, 4 / 16, 8 / 16, 6 / 16);
    expect(res.far).toBeLessThanOrEqual(0.12);
  });
});
