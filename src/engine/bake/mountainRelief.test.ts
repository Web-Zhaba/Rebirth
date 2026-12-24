import { describe, expect, it } from "vitest";
import { EXAGGERATION } from "../terrain/terrain";
import { decodeToPage, DEM_SIZE, samplePage } from "./terrarium";

// Original RGB triples (not a colour-managed screenshot): Terrarium z11 tiles
// 1093/724 and 1093/723 (Dolomites), 1067/728 (Matterhorn), 1063/729 (Mont Blanc).
const points = [
  [133, 45, 143, 1325.55859375],
  [132, 216, 95, 1240.37109375],
  [136, 123, 33, 2171.12890625],
  [140, 114, 23, 3186.08984375],
  [140, 12, 31, 3084.12109375],
  [145, 3, 95, 4355.37109375],
  [146, 180, 120, 4788.46875],
];

describe("mountain elevations in physical metres", () => {
  it("preserves source heights where cliff pixels border valleys, including tile extrema", () => {
    const rgba = new Uint8Array(4 * DEM_SIZE ** 2);
    for (let k = 0; k < DEM_SIZE ** 2; k++) rgba.set([...points[k % points.length].slice(0, 3), 255], k * 4);
    const page = decodeToPage(rgba);
    expect(EXAGGERATION).toBe(1);
    expect(page.min).toBe(1240.37109375);
    expect(page.max).toBe(4788.46875);
    for (let i = 0; i < points.length; i++) {
      expect(samplePage(page.heights, (i + 0.5) / DEM_SIZE, 0.5 / DEM_SIZE) * EXAGGERATION).toBe(points[i][3]);
    }
    expect(samplePage(page.heights, 1 / DEM_SIZE, 0.5 / DEM_SIZE)).toBe((points[0][3] + points[1][3]) / 2);
  });
});
