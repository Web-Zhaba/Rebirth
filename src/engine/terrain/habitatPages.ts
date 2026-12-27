import { DRAPE_SIZE } from "../bake/drape";
import { keyToTile, tileAt, tileKey, tileWidthMeters } from "../geo/mercator";
import { TileStream, type TileWorkerPort } from "../stream/demStream";
import type { HabitatResponse } from "../bake/drapeWorker";

export const HABITAT_COARSE = 10; // ~22 km tiles at 56 deg, ~39 km at equator
export const HABITAT_BASE = 12; // authoritative OpenMapTiles vector source zoom
export const HABITAT_FINE = 15; // one scatter tile, 2–5 m mask texels in temperate latitudes
export const HABITAT_LAYERS = 192;
export const TREE_FAR_CAP = 85_000; // metres, max reach (presets scale below this)
const HABITAT_ZOOMS = [HABITAT_FINE, HABITAT_BASE, HABITAT_COARSE] as const;
const FINE_BUDGET = 48;
const BASE_BUDGET = 76;
const COARSE_BUDGET = 36;
const BASE_FAR_REACH = 18_000;
interface HabitatPage {
  key: number;
  cover: Uint8Array<ArrayBuffer>;
  blocks: Float32Array<ArrayBuffer>;
}
export interface HabitatResident extends HabitatPage {
  z: number; x: number; y: number; layer: number; used: number;
}

// At high polar latitudes a fixed ring would exceed the atlas. Fade out at the
// affordable radius rather than leaving sharp unpopulated wedges at its edge.
export function habitatReach(lat: number, cap: number): number {
  return Math.min(cap, tileWidthMeters(HABITAT_COARSE, lat) * Math.max(1, Math.sqrt(COARSE_BUDGET / Math.PI) - 1.2));
}

// A deterministic, camera-heading-independent footprint. Keep near detail, mid z12
// and coarse z10 tiles in the same reservation; clamp the polar/antimeridian workload.
export function habitatDemand(lat: number, lng: number, near: boolean, farCap = TREE_FAR_CAP): Map<number, number> {
  const wants = new Map<number, number>();
  const collect = (z: number, metres: number, cap: number, bias: number) => {
    const { x, y } = tileAt(lng, lat, z), n = 2 ** z, w = tileWidthMeters(z, lat);
    const span = Math.min(Math.ceil(metres / Math.max(1, w)) + 1, Math.ceil(Math.sqrt(cap)) + 1);
    const candidates: { key: number; distance: number }[] = [];
    for (let j = -span; j <= span; j++) for (let i = -span; i <= span; i++) {
      if (y + j < 0 || y + j >= n) continue;
      const d = Math.hypot(i, j);
      if (d * w > metres + 2 * w) continue;
      candidates.push({ key: tileKey(z, ((x + i) % n + n) % n, y + j), distance: d });
    }
    candidates.sort((a, b) => a.distance - b.distance || a.key - b.key);
    for (const c of candidates.slice(0, cap)) wants.set(c.key, bias + c.distance);
  };
  // Coarse z10 covers the entire 360° horizon out to 60–85 km with just 36 layers.
  collect(HABITAT_COARSE, habitatReach(lat, farCap), COARSE_BUDGET, 0);
  // The authoritative z12 vector tile covers the mid/near individual forest ring.
  const baseLimit = Math.min(farCap, BASE_FAR_REACH, tileWidthMeters(HABITAT_BASE, lat) * Math.max(1, Math.sqrt(BASE_BUDGET / Math.PI) - 1.5));
  collect(HABITAT_BASE, baseLimit, BASE_BUDGET, 0.5);
  if (near) collect(HABITAT_FINE, 1_350, FINE_BUDGET, 1.5);
  return wants;
}

export class HabitatPages {
  readonly layers: number;
  readonly texture: GPUTexture;
  private readonly pages = new Map<number,HabitatResident>();
  private readonly free:number[]=[];
  private wanted = new Map<number,number>();
  private demandKey = "";
  private frame = 0;
  version = 0;
  readonly stream: TileStream<HabitatResponse,HabitatPage>;

  constructor(private readonly device:GPUDevice, layers:number, port:TileWorkerPort) {
    this.stream=new TileStream("habitat",()=>port,(key,r)=>({key,cover:r.cover,blocks:r.blocks}),4,true);
    this.layers=Math.min(HABITAT_LAYERS,layers);
    this.texture=device.createTexture({label:"vegetation habitat atlas",size:[DRAPE_SIZE,DRAPE_SIZE,this.layers],
      format:"r8uint",usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST});
    for(let i=this.layers-1;i>=0;i--)this.free.push(i);
  }
  get resident():number {return this.pages.size;}

  update(lat: number, lng: number, alt: number, active: boolean, farCap = TREE_FAR_CAP): void {
    this.frame++;
    const { x, y } = tileAt(lng, lat, HABITAT_FINE);
    const near = alt < 1_650;
    const capKey = Math.round(farCap / 1000);
    const key = active ? `${x}/${y}/${near}/${capKey}` : "";
    if (key !== this.demandKey) {
      this.demandKey = key;
      this.wanted = active ? habitatDemand(lat, lng, near, farCap) : new Map();
      // A low-layer test/device cannot reserve more pages than it can store.
      const budget = Math.floor(this.layers * 0.84);
      if (this.wanted.size > budget) {
        const ordered = [...this.wanted].sort((a, b) => a[1] - b[1]);
        this.wanted = new Map(ordered.slice(0, budget));
      }
    }
    this.stream.beginFrame();
    for(const page of this.stream.take(4)){
      if(!this.wanted.has(page.key)||this.pages.has(page.key))continue;
      this.upload(page);
    }
    for(const [key,priority] of this.wanted){
      const p=this.pages.get(key);
      if(p)p.used=this.frame;
      else this.stream.want(key,priority);
    }
    this.stream.pump();
  }

  // Never borrow a generalized continent or an arbitrary terrain LOD. All pages (including
  // fallback) read the same source revision at z12. Fine detail survives surface eviction.
  best(z:number,x:number,y:number):HabitatResident|null {
    for(const pz of HABITAT_ZOOMS){
      if(pz>z)continue;
      const p=this.pages.get(tileKey(pz,x>>(z-pz),y>>(z-pz)));
      if(p){p.used=this.frame;return p;}
    }
    return null;
  }

  private upload(d:HabitatPage):void {
    let layer=this.free.pop();
    if(layer===undefined){
      let victim:HabitatResident|undefined;
      for(const p of this.pages.values())if(!this.wanted.has(p.key)&&(!victim||p.used<victim.used))victim=p;
      if(!victim)return;
      this.pages.delete(victim.key);
      layer=victim.layer;
    }
    this.pages.set(d.key,{...d,...keyToTile(d.key),layer,used:this.frame});
    this.device.queue.writeTexture({texture:this.texture,origin:[0,0,layer]},d.cover,{bytesPerRow:DRAPE_SIZE},[DRAPE_SIZE,DRAPE_SIZE,1]);
    this.version++;
  }
}
