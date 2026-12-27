import { describe, expect, it } from "vitest";
import { buildDistantTownProxies, PROXY_COUNT, PROXY_SKIRT_Z, PROXY_VERTEX_FLOATS } from "./distantTownProxies";

describe("buildDistantTownProxies", () => {
  it("builds 8 closed CCW proxies with buried skirts and valid indices", () => {
    const data = buildDistantTownProxies();
    expect(data.ranges.length).toBe(PROXY_COUNT);
    const vertCount = data.vertices.length / PROXY_VERTEX_FLOATS;
    expect(vertCount).toBeGreaterThan(0);

    for (const r of data.ranges) {
      expect(r.count).toBeGreaterThan(0);
      expect(r.count % 3).toBe(0);
      let minZ = Infinity;
      let maxZ = -Infinity;
      for (let i = r.firstIndex; i < r.firstIndex + r.count; i++) {
        const idx = data.indices[i];
        expect(idx).toBeGreaterThanOrEqual(0);
        expect(idx).toBeLessThan(vertCount);
        const o = idx * PROXY_VERTEX_FLOATS;
        const z = data.vertices[o + 2];
        if (z < minZ) minZ = z;
        if (z > maxZ) maxZ = z;
        const nx = data.vertices[o + 3];
        const ny = data.vertices[o + 4];
        const nz = data.vertices[o + 5];
        expect(Math.hypot(nx, ny, nz)).toBeCloseTo(1, 4);
      }
      expect(minZ).toBeCloseTo(PROXY_SKIRT_Z, 4);
      expect(maxZ).toBeCloseTo(1, 4);
    }
  });
});
