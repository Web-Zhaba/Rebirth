import { describe, expect, it } from "vitest";
import { tileToLngLat } from "../mercator";

import { coversTile, decodeRegion, gridValue, localGrid, REGION_PAGES, regionalSample, RX, RY } from "./regional";
import fixture from "./swissPayload";

describe("versioned Swiss relief", () => {
  it("uses the same immutable dataset identity in every edition that enables it", () => {
    const samples = decodeRegion(fixture);
    expect(samples).toHaveLength(259*259);
    expect(Math.max(...samples)/10).toBe(4473.5);
    expect(() => decodeRegion(fixture.slice(0,-8))).toThrow();
    expect(() => decodeRegion((fixture[0] === "A" ? "B" : "A") + fixture.slice(1))).toThrow();
    expect(regionalSample(12.305,46.62)).toBeNull();
    expect(coversTile(14,RX+2,RY)).toBe(false);
  });
  it("does not divert a normal-edition sample or atlas slot", () => {
    expect(REGION_PAGES).toBe(import.meta.env.MODE === "swiss-pilot" ? 4 : 0);
    if (!REGION_PAGES) {
      expect(localGrid(7.6586,45.9764)).toBeNull();
      expect(coversTile(0,0,0)).toBe(false);
    }
  });
  it.skipIf(!REGION_PAGES)("uses the same triangles across adjacent pages for terrain and slope rules", async () => {
    for (const [x,y] of [[56.22,48.24],[71.7,85.9],[127.9999,65.8],[128.0001,65.8],[132.5,128]]) {
      const [lon,lat] = tileToLngLat(14,RX+x/128,RY+y/128);
      const q = regionalSample(lon,lat)!;
      expect(q.elevation).toBeCloseTo(gridValue(x,y),6);
      const u=Math.floor(x),v=Math.floor(y),f=x-u,g=y-v; const [a,b,c,d]=[[u,v],[u+1,v],[u,v+1],[u+1,v+1]].map(([i,j])=>gridValue(i,j)); expect(q.elevation).toBeCloseTo(f+g<=1 ? a+(b-a)*f+(c-a)*g : d+(c-d)*(1-f)+(b-d)*(1-g),5);
      expect(q.slope).toBeGreaterThanOrEqual(0);
      expect(q.slope).toBeLessThan(90);
    }
    const p0=gridValue(127.9999,65.8),p1=gridValue(128.0001,65.8);
    expect(Math.abs(p0-p1)).toBeLessThan(.01);
    expect(coversTile(16,4*RX+7,4*RY+7)).toBe(true);
    expect(coversTile(16,4*RX+8,4*RY+7)).toBe(false);
    expect(coversTile(11,1067,728)).toBe(true);
    expect(coversTile(11,1067,729)).toBe(false);
  });
});
