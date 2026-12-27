import { describe, expect, it } from "vitest";
import { PROXY_CLUSTER } from "../../engine/scene/distantTownProxies";
import { ARCH_STYLES, CULTURE_IDS } from "../../sim/cultureCatalog";
import { archProxySpec, buildDistantTownData, resolveDistantPalette } from "./distantTownLayout";

describe("distantTownLayout", () => {
  it("maps all 9 architectural styles to valid proxies and normalized RGB palettes", () => {
    expect(ARCH_STYLES.length).toBe(9);
    for (const arch of ARCH_STYLES) {
      const spec = archProxySpec(arch);
      for (const p of [spec.primary, spec.secondary, spec.civic]) {
        expect(p).toBeGreaterThanOrEqual(0);
        expect(p).toBeLessThan(8);
      }
    }
    for (const cid of CULTURE_IDS) {
      const pal = resolveDistantPalette(cid, [37.6, 55.7]);
      for (const c of [...pal.wall, ...pal.roof, ...pal.accent]) {
        expect(c).toBeGreaterThanOrEqual(0);
        expect(c).toBeLessThanOrEqual(1);
      }
    }
  });

  it("uses fewer HLOD cluster instances at far distance than mid-range and is deterministic", () => {
    const base = {
      id: "town-a",
      lat: 55.7,
      lng: 37.6,
      population: 1200,
      cultureId: "culture.veche",
      maxDist: 65_000,
      midTownFar: 18_000,
    };
    const mid1 = buildDistantTownData({ ...base, distanceM: 8_000 });
    const mid2 = buildDistantTownData({ ...base, distanceM: 8_000 });
    const far = buildDistantTownData({ ...base, distanceM: 40_000 });

    expect(mid1).toEqual(mid2);
    expect(mid1.instances.length).toBeGreaterThan(100);
    expect(far.instances.length).toBeLessThan(mid1.instances.length);
    expect(far.instances.some((i) => i.proxy === PROXY_CLUSTER)).toBe(true);
  });

  it("extracts active real buildings from a detailed Neighbor scene and skips planned ones", () => {
    const data = buildDistantTownData({
      id: "detail-1",
      lat: 56,
      lng: 41,
      population: 40,
      maxDist: 65_000,
      midTownFar: 18_000,
      distanceM: 4_000,
      scene: {
        buildings: {
          1: {
            id: 1,
            template: "izba",
            footprint: [[0, 0], [10, 0], [10, 8], [0, 8]],
            height: 6,
            level: 1,
            state: "active",
            done: 10,
            labor: 10,
          },
          2: {
            id: 2,
            template: "izba",
            footprint: [[20, 0], [30, 0], [30, 8], [20, 8]],
            height: 6,
            level: 1,
            state: "planned",
            done: 0,
            labor: 10,
          },
        } as unknown as NonNullable<import("../../sim/region").Neighbor["scene"]>["buildings"],
        roads: { nodes: {}, edges: [], nextId: 1 },
        techs: [],
        activeTech: null,
      },
    });
    expect(data.instances.length).toBe(1);
    expect(data.instances[0].x).toBeCloseTo(5, 4);
    expect(data.instances[0].y).toBeCloseTo(4, 4);
    expect(data.instances[0].width).toBeCloseTo(10, 4);
    expect(data.instances[0].depth).toBeCloseTo(8, 4);
  });
});
