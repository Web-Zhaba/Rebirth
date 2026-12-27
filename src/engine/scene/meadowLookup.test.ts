import { describe, expect, it } from "vitest";
import { PAGE_SIZE } from "../bake/terrarium";
import { buildView, FOV_Y_DEG, type CameraView, type CameraState } from "../camera/camera";
import { frustumPlanes, sphereInView } from "../camera/frustum";
import { ecefToGeodetic, type Vec3 } from "../geo/ellipsoid";
import { lngLatToTile, tileWidthMeters, tileKey, tileToLngLat } from "../geo/mercator";
import { Meadow, MeadowPatchCache } from "./meadow";
import { DETAIL_DENSITY } from "./forestBudget";
import { HeightPages } from "../terrain/heightPages";
import { DrapePages } from "../terrain/drapePages";
import { coversTile, REGION_PAGES, REGION_Z, RX, RY } from "../../world/relief/regional";
import { EXAGGERATION } from "../terrain/terrain";
import { defaultCamera } from "../camera/camera";

// Reference fine-patch traversal (local snapshot d5f258c): lookup every z20 leaf without
// sharing the source ancestor. The rest of game Meadow.update is used by both.
function originalTraversal(this: any, view: CameraView, engine: any, far: number) {
  const { terrain } = engine;
  const eye = ecefToGeodetic(view.eye);
  const z = 20;
  const n = 2 ** z;
  const at = lngLatToTile(eye.lng, eye.lat, z);
  const reachInTiles = far / (0.98 * tileWidthMeters(z, eye.lat));
  const span = Math.ceil(reachInTiles);
  const planes = frustumPlanes(view);
  const patches = [];
  const centre: Vec3 = [0, 0, 0];
  for (let y = Math.max(0, Math.floor(at.y) - span); y <= Math.min(n - 1, Math.floor(at.y) + span); y++) {
    const dy = Math.max(0, Math.abs(y + 0.5 - at.y) - 0.5);
    for (let tx = Math.floor(at.x) - span; tx <= Math.floor(at.x) + span; tx++) {
      const dx = Math.max(0, Math.abs(tx + 0.5 - at.x) - 0.5);
      if (dx * dx + dy * dy > reachInTiles * reachInTiles) continue;
      const x = (tx + n) % n;
      const h = terrain.pages.best(z, x, y);
      if (!h || h.z < 10) continue;
      const c = terrain.drape.best(z, x, y);
      if (!c || c.z < 14) continue;
      const geometry = this.nearGeometry.get(x, y, h, terrain);
      if (!geometry) continue;
      const { tile, mid, radius } = geometry;
      for (let i = 0; i < 3; i++) centre[i] = tile.centre[i] - view.eye[i] + tile.up[i] * mid;
      const d = Math.hypot(...centre) - radius;
      if (d >= far || !sphereInView(planes, centre, radius)) continue;
      const stride = d < 45 ? 1 : d < 85 ? 2 : d < 145 ? 4 : 8;
      patches.push({ x, y, tile, h, c, d, stride, grid: Math.max(1, Math.round(tile.width / (0.8 / Math.sqrt(DETAIL_DENSITY)))), mid, radius });
    }
  }
  return patches;
}

const hot = new Float32Array(PAGE_SIZE ** 2);
for (let y = 0; y < PAGE_SIZE; y++) for (let x = 0; x < PAGE_SIZE; x++) hot[y*PAGE_SIZE+x] = 33 + (x+y)*0.041;
function setup(lat: number, lng: number, original: boolean, missing = false) {
  // Real HeightPages/DrapePages search methods against a controlled resident set.
  // Only the GPU and asynchronous network are replaced; range() is real as well.
  const h: any = Object.create(HeightPages.prototype), c: any = Object.create(DrapePages.prototype);
  h.pages = new Map(); c.pages = new Map(); h.frame = c.frame = 1; c.version = 1;
  const count = {dem: 0, drape: 0, ranges: 0};
  const getH = h.best.bind(h), getC = c.best.bind(c);
  h.best = (...args: number[]) => {count.dem++; return getH(...args)};
  c.best = (...args: number[]) => {count.drape++; return getC(...args)};
  for (const z of [10,11,14,15,16]) {
    const a=lngLatToTile(lng, lat, z), side=2**z;
    const spread=z>11?16:2;
    for(let j=-spread;j<=spread;j++)for(let i=-spread;i<=spread;i++){
      const x=((Math.floor(a.x)+i)%side+side)%side,y=Math.floor(a.y)+j;if(y<0||y>=side)continue;
      if(missing && (i+j)%3!==0) continue;
      const key=tileKey(z,x,y);
      const blocks=new Float32Array(512);
      for(let b=0;b<256;b++){blocks[2*b]=33+b*.04;blocks[2*b+1]=38+b*.04;}
      const page={key,z,x,y,layer:(i+spread)*67+j+spread+z*2500,lastUsed:-1,min:33,max:50,blocks,cpu:(i+j)%2===0?hot:null};
      if((z<=11 && !(z===11&&(i+j)%4===1)) || (z===REGION_Z&&REGION_PAGES&&coversTile(z,x,y)))h.pages.set(key,page); // exercise fallback
      if(z>=14 && (z===14||(i+j)%3===0))c.pages.set(key,page);
    }
  }
  let output=new Uint32Array(0);
  const jobs={}, hizUniform={};
  const terrain:any={pages:h,drape:c,groundVersion:1,ranges:{range:(z:number,x:number,y:number)=>{
    count.ranges++;const r=h.range(z,x,y);return r?{min:Math.max(r.min,0)*EXAGGERATION,max:Math.max(r.max,0)*EXAGGERATION,z:r.z}:null;
  }}};
  const engine:any={terrain,state:defaultCamera(),device:{queue:{writeBuffer:(buffer:any,_offset:number,data:Float32Array,_start:number,length:number)=>{if(buffer===jobs)output=new Uint32Array(data.buffer,0,length).slice()}}}};
  const m:any=Object.create(Meadow.prototype);
  const floats=new Float32Array(1024*32);
  Object.assign(m,{forest:{treeDrawDistance:500,grow:1,scatterVersion:1,grassTiles:[]},scatterGroup:{}, maskTexture:{}, farCap:500, budgetScale:1, hiz:{texture:null,levels:0,version:1}, hizData:new Float32Array(8), hizUniform, jobs, lastKey:new Float64Array(27).fill(NaN),nearGeometry:new MeadowPatchCache(),floats,words:new Uint32Array(floats.buffer)});
  if(original)m.nearPatches=originalTraversal;
  return {m,engine,count,draw(state:CameraState){engine.state=state; output=new Uint32Array(0);m.update(buildView(state,1280,720,()=>40),engine);return output;},mutate(){// Upload/eviction and border changes invalidate the old world selection.
    h.frame++;c.frame++;terrain.groundVersion++;c.version++;
    const first=h.pages.keys().next().value;h.pages.delete(first);
    for(const v of h.pages.values())v.cpu=null;
    for(const [k,v] of c.pages)if(v.z===16&&v.layer%3===0)c.pages.delete(k);
  }};
}

describe("lossless near meadow ancestor reuse", () => {
  const cases: [number, number, boolean][] = [[0,41.876,false],[56.266,41.876,false],[80,41.876,false],[85,41.876,true],[85,179.9998,false]];
  if (REGION_PAGES) {
    const {lat,lng}=tileToLngLat(REGION_Z,RX,RY,0,0.5);
    cases.push([lat,lng,false]); // measured-region boundary and its normal DEM neighbour
  }
  for(const [lat,lng,missing] of cases) {
    it(`emits identical complete GPU patch jobs at lat=${lat}, lng=${lng}, sparse=${missing}, including updates and a high tilt`,()=>{
      const a=setup(lat,lng,true,missing),b=setup(lat,lng,false,missing);
      for(let i=0;i<4;i++){
        if(i===2){a.mutate();b.mutate();}
        const s:CameraState={lat,lng:lng+(i%2===1?.00001:0),h:40,distance:74,heading:32+i*15,pitch:i%2?78:35,fovY:FOV_Y_DEG};
        const before=a.draw(s),after=b.draw(s);
        expect(after.length).toBe(before.length);
        expect(after.every((v, index) => v === before[index])).toBe(true);
        if(i===0&&!missing)expect(before.length).toBeGreaterThan(0);
      }
      expect(b.count.dem).toBeLessThan(a.count.dem/10);
      expect(b.count.drape).toBeLessThan(a.count.drape/10);
      console.log("MEADOW_COUNT",JSON.stringify({lat,lng,missing,before:a.count,after:b.count}));
    });
  }
});

// Opt-in CPU benchmark; no noisy timing assertion in normal CI. The two
// variants run on paired poses in alternating AB/BA order.
it.runIf(import.meta.env.MODE === "meadow-bench")("reports paired near meadow preparation cost on held world pages", () => {
  for (const [lat,lng,missing] of [[56.266,41.876,false],[80,41.876,false],[85,41.876,true],[85,179.9998,false]] as const) {
    const a=setup(lat,lng,true,missing),b=setup(lat,lng,false,missing);
    const aa:number[]=[], bb:number[]=[];
    for (let i=0;i<36;i++) {
      const s:CameraState={lat,lng:lng+Math.sin(i*.5)*.00001,h:40,distance:74,heading:32+i*2,pitch:76,fovY:FOV_Y_DEG};
      const pair=i%2 ? [b,a] : [a,b];
      for(const q of pair){const start=performance.now();q.draw(s);const dt=performance.now()-start;if(i>=12)(q===a?aa:bb).push(dt);}
    }
    const stats=(xs:number[])=>{const x=[...xs].sort((a,b)=>a-b);return [0.5,0.95].map(q=>Number(x[Math.ceil(q*x.length)-1].toFixed(3)))};
    console.log("MEADOW_BENCH",JSON.stringify({lat,lng,missing,samples:aa.length,before:stats(aa),after:stats(bb)}));
  }
}, 30_000);
