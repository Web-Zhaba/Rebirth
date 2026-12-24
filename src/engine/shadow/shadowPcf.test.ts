import { describe, expect, it } from "vitest";
import shadow from "./shadow.wgsl?raw";

// Coordinates in the comparison sampler are normalised, with texel i centred at (i + 0.5) / size.
// Give one texel a passing depth at a time: its contribution is the corresponding filter coefficient.
function compare(u: number, v: number, size: number, x: number, y: number): number {
  const wx = Math.max(0, 1 - Math.abs(u * size - 0.5 - x));
  const wy = Math.max(0, 1 - Math.abs(v * size - 0.5 - y));
  return wx * wy;
}

function tent(u: number, v: number, size: number, x: number, y: number): number {
  let sum = 0;
  for (let dy = -1; dy <= 1; dy++)
    for (let dx = -1; dx <= 1; dx++)
      sum += (2 - Math.abs(dx)) * (2 - Math.abs(dy)) * compare(u + dx / size, v + dy / size, size, x, y);
  return sum / 16;
}

// Mirror the four hardware comparisons of shadow.wgsl.
function pair(uv: number, size: number) {
  const p = uv * size - 0.5;
  const f = p - Math.floor(p);
  const base = Math.floor(p) + 0.5;
  const a = 3 - 2 * f;
  const b = 1 + 2 * f;
  return { lo: (base - 1 + (2 - f) / a) / size, hi: (base + 1 + f / b) / size, a, b };
}

function packed(u: number, v: number, size: number, x: number, y: number): number {
  const s = pair(u, size);
  const t = pair(v, size);
  const top = s.a * compare(s.lo, t.lo, size, x, y) + s.b * compare(s.hi, t.lo, size, x, y);
  const bottom = s.a * compare(s.lo, t.hi, size, x, y) + s.b * compare(s.hi, t.hi, size, x, y);
  return (t.a * top + t.b * bottom) / 16;
}

describe("shadow PCF", () => {
  it("uses four comparison taps per cascade", () => {
    const body = shadow.slice(shadow.indexOf("fn shadowPcf"), shadow.indexOf("fn inCascade"));
    expect(body.match(/textureSampleCompareLevel\(/g)).toHaveLength(4);
  });

  it.each([1024, 2048])("matches every tent weight at texel centres and fractions on a %i map", (size) => {
    const fractions = [0, 1 / 4096, 0.19, 0.5, 0.73, 1 - 1 / 4096];
    for (const fx of fractions) for (const fy of fractions) {
      const u = (3.5 + fx) / size;
      const v = (size - 4.5 + fy) / size;
      for (let x = 2; x <= 5; x++) for (let y = size - 6; y <= size - 3; y++)
        expect(packed(u, v, size, x, y)).toBeCloseTo(tent(u, v, size, x, y), 11);
    }
  });
});
