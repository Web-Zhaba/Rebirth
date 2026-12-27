import { expect, it } from "vitest";
import { buildView, FOV_Y_DEG } from "../camera/camera";
import { COVER_BLOCKS, COVER_CHANNELS } from "../bake/drape";
import { SPECIES } from "../../world/trees";
import { DETAIL_KINDS } from "../../world/forestMix";
import { tileKey } from "../geo/mercator";
import { Forest } from "./forest";

// Exercise the real prepare method with stable resident page topology; only
// network/GPU resources are replaced. Compare the old per-tile source lookup
// policy and original bounding-sphere formula against the new cached values.
function scene(original: boolean) {
  const forest: any = Object.create(Forest.prototype);
  let version = 1, reads = 0;
  const pages = new Map<number, object>();
  const blocks = new Float32Array(COVER_BLOCKS ** 2 * COVER_CHANNELS);
  for (let i = 0; i < blocks.length; i++) blocks[i] = [0.56, 0.1, 0.2, 0.02, 0.25][i % COVER_CHANNELS];
  const best = (z: number, x: number, y: number, max: number) => {
    const pz = Math.min(z, max), px = x >> (z - pz), py = y >> (z - pz), key = tileKey(pz, px, py);
    if (!pages.has(key)) pages.set(key, { key, z: pz, x: px, y: py, layer: Math.abs(px + py) % 512, blocks });
    return pages.get(key);
  };
  Object.assign(forest, {
    grow: 1, look: {}, kinds: Array.from({ length: SPECIES.length + DETAIL_KINDS.length }, () => ({ tall: 18 })),
    cfg: { treeFar: 42_000, individualTreeFar: 7_000, treeBudget: 180_000, clusterBudget: 48_000, detailBudget: 180_000 },
    terrain: { ranges: { source: (z: number, x: number, y: number) => {
      reads++; return tileKey(Math.min(z, 11), x >> Math.max(0,z-11),y >> Math.max(0,z-11)) + version;
    }, version: () => version, range: (_z:number,x:number,y:number) => ({ min: 60 + (x+y)%7, max: 180+(x+y)%13+version*4 }) },
    habitat: { best: (z:number,x:number,y:number)=>best(z,x,y,12) }, pages: { best: (z:number,x:number,y:number)=>best(z,x,y,11) } },
    tiles: new Map(), tileWindow: [], grassCoverage: [], grassCoverageVersion: 0, biomeMap: null, maskBox: null,
    jobs: {}, jobData: new ArrayBuffer(16_384 * 48 * 4), jobCapacity: 16_384,
    device: { queue: { writeBuffer() {} } },
  });
  if (original) {
    const tile = forest.tile;
    forest.tile = function(x:number,y:number,z=15) {
      const existing = this.tiles.get(z * 1_073_741_824 + y * 2 ** z + x);
      if (existing) existing.rangeVersion = NaN; // original always read source in tile()
      const t = tile.call(this,x,y,z);
      const h = (t.lo+t.hi)/2;
      expect(t.elevatedX).toBe(t.centre[0] + t.up[0] * h);
      expect(t.elevatedY).toBe(t.centre[1] + t.up[1] * h);
      expect(t.elevatedZ).toBe(t.centre[2] + t.up[2] * h);
      expect(t.boundRadius).toBe(Math.sqrt(t.radius*t.radius + 0.25*(t.hi-t.lo)**2)+150);
      return t;
    };
  }
  return { forest, readCount: ()=>reads, shift: ()=>version++ };
}

for (const [lat, lng] of [[56.266, 41.876], [80, 179.99]]) {
  it(`preserves full forest job rows through orbit, wrapping and an arriving DEM @ ${lat}`, () => {
    const before = scene(true), after = scene(false);
    for (let i = 0; i < 6; i++) {
      if (i===3) {before.shift(); after.shift();}
      const view = buildView({ lat, lng, h:90, distance:320, heading:54+i*.85, pitch:67, fovY:FOV_Y_DEG },1280,720,()=>90);
      before.forest.prepare(view); after.forest.prepare(view);
      const a=before.forest,b=after.forest;
      expect(a.jobCount).toBeGreaterThan(0);
      expect(b.stats).toEqual(a.stats);
      expect(b.jobKinds).toEqual(a.jobKinds);
      const x=new Uint32Array(a.jobData,0,a.jobCount*48),y=new Uint32Array(b.jobData,0,b.jobCount*48);
      expect(y.length).toBe(x.length); expect(y.every((v,i)=>v===x[i])).toBe(true);
      expect(b.grassCoverage.map((v:any)=>[v.x,v.y,v.dMin])).toEqual(a.grassCoverage.map((v:any)=>[v.x,v.y,v.dMin]));
    }
    expect(after.readCount()).toBeLessThan(before.readCount());
    console.log("FOREST_RANGE", JSON.stringify({lat,before:before.readCount(),after:after.readCount()}));
  });
}
