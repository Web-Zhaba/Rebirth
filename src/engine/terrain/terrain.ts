import { drapeChannels } from "./drapeChannels";
import { HabitatPages } from "./habitatPages";
import { coversTile, regionalSample, REGION_MESH_Z, REGION_PAGES, REGION_Z } from "../../world/relief/regional";
import type { RenderTarget } from "../gpu/device";
import type { CameraView } from "../camera/camera";
import { ecefToGeodetic, geodeticToEcef, type Vec3 } from "../geo/ellipsoid";
import { MAX_MERCATOR_LAT, tileAt, tileKey } from "../geo/mercator";
import { createShader, registerWgsl } from "../gpu/wgsl";
import { SHADOW_DEPTH, type ShadowMap } from "../shadow/shadowMap";
import { DEM_SIZE } from "../bake/terrarium";
import { DRAPE_MAX_ZOOM, DRAPE_SIZE } from "../bake/drape";
import { SHORE_PAD } from "../bake/shoreDistance";
import { loadOverview, OVERVIEW_ZOOM } from "../bake/overview";
import { C } from "../../world/biome";
import { COVER_TABLE, coverIdOf } from "../../world/forestMix";
import type { DrapeResponse } from "../bake/drapeWorker";
import { demStream, TileStream } from "../stream/demStream";
import { OVERLAY_LEVELS, type OverlayRaster } from "../overlay/overlayRaster";
import { DrapePages, type DrapePage } from "./drapePages";
import { DEM_MAX_ZOOM, HeightPages, type Page } from "./heightPages";
import { meshCover } from "./meshCover";
import { DrapePlan } from "./drapePlan";
import { morphBand } from "./morph";
import { buildIndices, buildNodeVertices, CAP_NORTH, capFlags, GRID, NODE_FLOATS, nodeOrigin, poleLocal } from "./nodeMesh";
import { DEFAULT_TAU, MAX_ZOOM, MERGE, NodeCache, projScale, selectNodes, type HeightRanges, type NodeInfo, type SelectView } from "./quadtree";
import { createWaterSpectrum } from "./waterSpectrum";
import "../frame/frameUniforms";
import "../sky/atmosphere";
import terrainWgsl from "./terrain.wgsl?raw";
import waterWgsl from "./water.wgsl?raw";

import regionsWgsl from "./regions.wgsl?raw";
registerWgsl("regions",regionsWgsl);
registerWgsl("water", waterWgsl);

// Globe terrain renderer: quadtree selection, vertex slots, height pages, the per-frame chunk table and one instanced
// draw. Lives on the main thread; DEM decoding is in the bake worker. Vertex blocks are built here: with separable trig
// (nodeMesh.ts) a node costs ~20 us, so a worker round trip would not pay.

export const EXAGGERATION = 1; // One source metre is one world metre, for rendering, picking and placement.

// All covered points lie within a 4 km sphere of this ECEF centre. Include possible shadow casters as well.
const regionCentre = REGION_PAGES ? geodeticToEcef(45.979, 7.6684, 3400) : null;
function regionMayBeVisible(v: CameraView, reach: number): boolean {
  if (!regionCentre) return false;
  const [x,y,z] = regionCentre.map((a,i)=>a-v.eye[i]);
  const dot = (a:Vec3)=> x*a[0]+y*a[1]+z*a[2];
  const depth=dot(v.forward), ty=v.tanHalfY, tx=ty*v.aspect, r=4000;
  const visible = depth > -r && Math.abs(dot(v.right))<=depth*tx+r*Math.hypot(1,tx) && Math.abs(dot(v.up))<=depth*ty+r*Math.hypot(1,ty);
  return visible || (reach>0 && Math.hypot(...regionCentre.map((a,i)=>a-v.target[i])) < r+reach);
}
const MAX_NODES = 4096; // chunk-table capacity per frame
const SLOTS = 1024; // resident node vertex blocks
// An atlas colour as a linear WGSL vec3f literal, for the shader's compile-time constants.
function linearVec3(hex: string): string {
  const ch = (i: number) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4).toFixed(4);
  };
  return `vec3f(${ch(1)}, ${ch(3)}, ${ch(5)})`;
}

const NODE_STRIDE = 40; // floats per chunk-table entry (160 B, struct Node in terrain.wgsl)
export const NO_PAGE = 0xffffffff;
const VERTEX_BUILDS_PER_FRAME = 64; // 64 x 35 KB ~ 2.2 MB
const UPLOADS_PER_FRAME = 4; // 4 x 266 KB height pages ~ 1 MB
const DRAPE_UPLOADS_PER_FRAME = 4; // 4 x 256 KB drape pages ~ 1 MB: with the vertex builds inside the 4 MB/frame budget of section 6
const DRAPE_LAYERS = 256; // 64 MB of rgba8 pages
const HB_REBUILD = 1000; // m: rebuild a node's vertices when its base height is this far from its height range's middle
const EVICT_BATCH = 32;
const EQUATOR = 2 * Math.PI * 6378137;

export interface TerrainStats {
  nodes: number;
  visited: number;
  maxZoom: number;
  pages: number;
  pageLayers: number;
  pending: number;
  inFlight: number;
  missing: number; // drawn nodes whose own page is not resident yet
  vertexBuilds: number;
  selectionHash: number;
  morph: { lo: number; hi: number };
  deferredUploads: number; // decoded pages waiting (e.g. every page layer in use)
  drapePages: number;
  drapePending: number;
}

export class Terrain {
  readonly pages: HeightPages;
  readonly habitat: HabitatPages;
  readonly stream = demStream(8);
  readonly drape: DrapePages;
  readonly drapeStream: TileStream<DrapeResponse,DrapePage>;
  private cache = new NodeCache();
  private prevSplit = new Set<number>();
  private nextSplit = new Set<number>();
  private selected: NodeInfo[] = [];
  private selectionKey: number[] = [];
  depthVersion = 0;
  private lastMorphing = true;
  private rowDrape = -1;
  private rowOverlay = -1;
  private rowsComplete = false;
  private rowDemand = -1;
  private readonly transitionZoom = new Map<number, number>();
  private anchorKey=-1;
  private anchorWants:number[]=[];
  private readonly wantHeight = new Map<number, number>();
  private readonly wantDrape = new Map<number, number>();
  private drapeZoom = new Uint8Array(MAX_NODES); // per selection index: the drape page zoom it may want
  private readonly drapePlan = new DrapePlan();
  private pipeline: GPURenderPipeline;
  private shadowPipeline: GPURenderPipeline;
  private readonly rowBounds = new Float64Array(MAX_NODES * 4); // per drawn row: bounding sphere centre (ECEF), radius
  private bindGroup: GPUBindGroup;
  private lastRegionMap:{index:Uint16Array<ArrayBuffer>;pixels:Uint8Array<ArrayBuffer>;width:number;height:number;claims:Float32Array<ArrayBuffer>}|null=null;
  private regionIndex:GPUTexture;
  private regionClaims:GPUBuffer;
  private regionTexture: GPUTexture;
  private regionStyle: GPUBuffer;
  private makeBindings: (texture:GPUTexture)=>GPUBindGroup;
  setRegions(pixels:Terrain["lastRegionMap"], palette:readonly string[], selected:number){
    const data=new ArrayBuffer(33*16);
    if(pixels){
      if(this.regionTexture.width!==pixels.width||this.regionTexture.height!==pixels.height){
        this.regionTexture.destroy();
        this.regionTexture=this.device.createTexture({label:"political tiles",size:[pixels.width,pixels.height],format:"r8uint",usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST});
        this.bindGroup=this.makeBindings(this.regionTexture);
      }
      if(this.lastRegionMap!==pixels){
        this.device.queue.writeTexture({texture:this.regionTexture},pixels.pixels,{bytesPerRow:pixels.width},[pixels.width,pixels.height]);
        this.device.queue.writeTexture({texture:this.regionIndex},pixels.index,{bytesPerRow:2880},[360,180]);
        if(pixels.claims.length)this.device.queue.writeBuffer(this.regionClaims,0,pixels.claims);
        this.lastRegionMap=pixels;
      }
      const rgb=new Float32Array(data);
      palette.forEach((s,i)=>{for(let k=0;k<3;k++)rgb[4*i+k]=parseInt(s.slice(1+2*k,3+2*k),16)/255;});
      new Uint32Array(data,32*16).set([1,selected]);
    }
    this.device.queue.writeBuffer(this.regionStyle,0,data);
  }
  private nodeBuf: GPUBuffer;
  private vertBuf: GPUBuffer;
  private indexBuf: GPUBuffer;
  private indexCount: number;
  private table = new ArrayBuffer(MAX_NODES * NODE_STRIDE * 4);
  private tableF = new Float32Array(this.table);
  private tableU = new Uint32Array(this.table);
  private slots = new Map<number, number>(); // node key -> slot
  private slotKey = new Float64Array(SLOTS).fill(-1);
  private slotUsed = new Int32Array(SLOTS).fill(-1);
  private slotOrigin = new Float64Array(SLOTS * 3); // f64 origin each slot's vertices are relative to
  private slotHb = new Float64Array(SLOTS); // base height the slot was built at
  private freeSlots: number[] = [];
  private evictQueue: number[] = [];
  private tmp: Vec3 = [0, 0, 0];
  private pole: Vec3 = [0, 0, 0];
  private capHeight = [0, 0]; // drawn height of the north / south cap apex
  private scratch = new Float32Array(NODE_FLOATS);
  private drawCount = 0;
  private frameNo = 0;
  tau = DEFAULT_TAU;
  casterReach = 0; // m around the camera target where nodes out of view are still drawn: they cast into the sun's shadow map (the engine sets it)
  morphing = true; // false: no geomorphing (A/B in devtools: __engine.terrain.morphing = false)
  maxZoom = MAX_ZOOM;
  stats: TerrainStats = { nodes: 0, visited: 0, maxZoom: 0, pages: 0, pageLayers: 0, pending: 0, inFlight: 0, missing: 0, vertexBuilds: 0, selectionHash: 0, morph: { lo: 0, hi: 0 }, deferredUploads: 0, drapePages: 0, drapePending: 0 };

  constructor(
    private readonly device: GPUDevice,
    target: RenderTarget,
    frameLayout: GPUBindGroupLayout,
    frameLayers: number,
    private readonly overlay: OverlayRaster,
  ) {
    const channels=drapeChannels(new Worker(new URL("../bake/drapeWorker.ts", import.meta.url), {type:"module"}));
    this.drapeStream=new TileStream("drape",()=>channels[0],
      (key,r)=>({key,rgba:r.rgba,cover:r.cover,blocks:r.blocks,shore:r.shore}),6);
    const overview = loadOverview();
    void this.stream.prefill(OVERVIEW_ZOOM, overview.then((pack) => pack?.heights ?? []));
    void this.drapeStream.prefill(OVERVIEW_ZOOM, overview.then((pack) => pack?.drapes ?? []));
    this.pages = new HeightPages(device, frameLayers);
    this.habitat = new HabitatPages(device, frameLayers, channels[1]);
    this.drape = new DrapePages(device, Math.min(DRAPE_LAYERS, frameLayers));
    for (let i = SLOTS - 1; i >= 0; i--) this.freeSlots.push(i);
    const idx = buildIndices();
    this.indexCount = idx.length;
    this.indexBuf = device.createBuffer({ label: "terrain indices", size: idx.byteLength, usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(this.indexBuf, 0, idx);
    this.nodeBuf = device.createBuffer({ label: "terrain chunk table", size: this.table.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    this.vertBuf = device.createBuffer({ label: "terrain vertex slots", size: SLOTS * NODE_FLOATS * 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });

    const layout = device.createBindGroupLayout({
      label: "terrain",
      entries: [
        { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: "read-only-storage" } },
        { binding: 1, visibility: GPUShaderStage.VERTEX, buffer: { type: "read-only-storage" } },
        { binding: 2, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, texture: { sampleType: "unfilterable-float", viewDimension: "2d-array" } },
        { binding: 3, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: "float", viewDimension: "2d-array" } },
        { binding: 4, visibility: GPUShaderStage.FRAGMENT, sampler: { type: "filtering" } },
        { binding: 5, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: "float", viewDimension: "2d-array" } },
        { binding: 6, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: "uint", viewDimension: "2d-array" } },
        { binding: 7, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: "float", viewDimension: "2d-array" } },
        { binding: 8, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: "float", viewDimension: "3d" } },
        { binding: 10, visibility: GPUShaderStage.FRAGMENT, texture: {sampleType:"uint"} },
        { binding: 12, visibility: GPUShaderStage.FRAGMENT, texture: {sampleType:"uint"} },
        { binding: 13, visibility: GPUShaderStage.FRAGMENT, buffer: {type:"read-only-storage"} },
        { binding: 11, visibility: GPUShaderStage.FRAGMENT, buffer: {type:"uniform"} },
        { binding: 9, visibility: GPUShaderStage.FRAGMENT, sampler: { type: "filtering" } },
      ],
    });
    this.regionStyle=device.createBuffer({label:"political palette",size:33*16,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST});
    this.regionTexture=device.createTexture({size:[1,1],format:"r8uint",usage:GPUTextureUsage.TEXTURE_BINDING});
    this.regionIndex=device.createTexture({label:"political tile lookup",size:[360,180],format:"rgba16uint",usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST});
    this.regionClaims=device.createBuffer({label:"continuous political claims",size:16*4096,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST});
    const entries:GPUBindGroupEntry[]=[
        { binding: 0, resource: { buffer: this.nodeBuf } },
        { binding: 1, resource: { buffer: this.vertBuf } },
        { binding: 2, resource: this.pages.texture.createView({ dimension: "2d-array" }) },
        { binding: 3, resource: this.drape.texture.createView({ dimension: "2d-array" }) },
        { binding: 4, resource: device.createSampler({ magFilter: "linear", minFilter: "linear", addressModeU: "clamp-to-edge", addressModeV: "clamp-to-edge" }) },
        { binding: 5, resource: overlay.texture.createView({ dimension: "2d-array" }) },
        { binding: 6, resource: this.drape.cover.createView({ dimension: "2d-array" }) },
        { binding: 7, resource: this.drape.shore.createView({ dimension: "2d-array" }) },
        { binding: 8, resource: createWaterSpectrum(device).createView() },
        { binding: 9, resource: device.createSampler({
          magFilter: "linear", minFilter: "linear", mipmapFilter: "linear",
          addressModeU: "repeat", addressModeV: "repeat", addressModeW: "repeat",
        }) },
        {binding:11,resource:{buffer:this.regionStyle}},
        {binding:12,resource:this.regionIndex.createView()},
        {binding:13,resource:{buffer:this.regionClaims}},
      ];
    this.makeBindings=texture=>device.createBindGroup({layout,entries:[...entries,{binding:10,resource:texture.createView()}]});
    this.bindGroup=this.makeBindings(this.regionTexture);
    const wet = COVER_TABLE.flatMap((c, i) => (c.key.startsWith("wetland") ? [i + 1] : []));
    const module = createShader(device, "terrain", terrainWgsl, { REGIONAL_LAYERS: REGION_PAGES, GRID, DRAPE_SIZE, DRAPE_FINEST: DRAPE_MAX_ZOOM, WOOD: coverIdOf("wood", ""), WET_LO: Math.min(...wet), WET_HI: Math.max(...wet),
      ALPINE: linearVec3(C.fell), ROCK: linearVec3(C.rock), SNOW: linearVec3(C.ice), SHORE_PAD: SHORE_PAD.toFixed(1) });
    this.pipeline = device.createRenderPipeline({
      label: "terrain",
      layout: device.createPipelineLayout({ bindGroupLayouts: [frameLayout, layout] }),
      vertex: { module, entryPoint: "vs" },
      fragment: { module, entryPoint: "fs", targets: [{ format: target.format }] },
      // No culling: skirts and nodes seen from below the horizon both stay closed without caring about winding.
      primitive: { topology: "triangle-list", cullMode: "none" },
      depthStencil: { format: target.depthFormat, depthWriteEnabled: true, depthCompare: "greater" },
      multisample: { count: target.sampleCount },
    });
    this.shadowPipeline = device.createRenderPipeline({
      label: "terrain shadow",
      layout: device.createPipelineLayout({ bindGroupLayouts: [frameLayout, layout] }),
      vertex: { module, entryPoint: "shadowVs" },
      primitive: { topology: "triangle-list", cullMode: "none" },
      depthStencil: SHADOW_DEPTH,
    });
  }

  // Drawn terrain height (source metres, sea clamped to 0) from CPU page copies, or null when nothing covers the point.
  groundAt = (lat: number, lng: number): number | null => {
    const r=regionalSample(lng,lat); if(r)return r.elevation;
    const h = this.pages.heightAt(lat, lng);
    return h === null ? null : Math.max(h, 0) * EXAGGERATION;
  };

  // DEM zoom groundAt answers from at a point (-1 before any page covers it); it rises as finer pages stream in.
  groundZoomAt = (lat: number, lng: number): number => regionalSample(lng,lat) ? REGION_Z : this.pages.zoomAt(lat, lng);

  // Bumped whenever the pages groundAt answers from change.
  get groundVersion(): number {
    return this.pages.version;
  }

  // Water coverage 0..1 under a point from the drape pages, or null before any page covers it.
  waterAt = (lat: number, lng: number): number | null => this.drape.waterAt(lat, lng);

  // Drawn height ranges in source metres over tiles, from the finest resident page: the quadtree's bounds, the forest's tiles.
  readonly ranges: HeightRanges = {
    source: (z, x, y) => this.pages.source(z, x, y),
    version: () => this.pages.version,
    range: (z, x, y) => {
      const r = this.pages.range(z, x, y);
      if(r && REGION_PAGES && z<REGION_Z && coversTile(z,x,y)) return {min:Math.min(r.min,2318), max:Math.max(r.max,4475),z:r.z};
      return r ? { min: Math.max(r.min, 0) * EXAGGERATION, max: Math.max(r.max, 0) * EXAGGERATION, z: r.z } : null;
    },
  };

  update(v: CameraView): void {
    this.frameNo++;
    this.pages.frame = this.frameNo;
    this.drape.frame = this.frameNo;

    // Upload what the worker finished since the last frame, within the budget.
    const deferred = this.pages.upload(this.stream.take(UPLOADS_PER_FRAME));
    if (deferred.length) this.stream.putBack(deferred);
    const drapeDeferred = this.drape.upload(this.drapeStream.take(DRAPE_UPLOADS_PER_FRAME));
    if (drapeDeferred.length) this.drapeStream.putBack(drapeDeferred);

    const eyeGeo = ecefToGeodetic(v.eye);
    if(v.eyeAboveGround<2_500){
      const target=ecefToGeodetic(v.target),z=12,n=2**z,{x,y}=tileAt(target.lng,target.lat,z),key=tileKey(z,x,y);
      if(key!==this.anchorKey){
        this.anchorKey=key;
        this.anchorWants=[];
        for(let j=-1;j<=1;j++)for(let i=-1;i<=1;i++){
          if(y+j<0||y+j>=n)continue;
          this.anchorWants.push(tileKey(z,(x+i+n)%n,y+j));
        }
        // Keep the actual target last, so it remains when the bounded history shrinks.
        this.anchorWants=this.anchorWants.filter(k=>k!==key).concat(key);
        this.drape.retainAnchors(this.anchorWants);
      }
    } else {
      this.anchorKey=-1;
      this.anchorWants=[];
    }
    const sv: SelectView = {
      eye: v.eye,
      eyeLat: eyeGeo.lat,
      eyeLng: eyeGeo.lng,
      eyeAlt: eyeGeo.h,
      right: v.right,
      up: v.up,
      forward: v.forward,
      near: v.near,
      tanHalfY: v.tanHalfY,
      aspect: v.aspect,
      viewportH: v.viewportH,
    };
    const targetGeo = this.casterReach > 0 ? ecefToGeodetic(v.target) : null;
    const exactRegion = regionMayBeVisible(v, this.casterReach);
    const opts = {
      regionalFloor: exactRegion ? (z:number,x:number,y:number) => z<REGION_MESH_Z && coversTile(z,x,y) : undefined,
      tau: this.tau,
      maxZoom: this.maxZoom,
      maxNodes: Math.min(MAX_NODES, SLOTS) - 4,
      casters: targetGeo ? { at: { eye: v.target, eyeLat: targetGeo.lat, eyeLng: targetGeo.lng, eyeAlt: targetGeo.h }, radius: this.casterReach } : undefined,
    };
    // A stationary view still pumps both streams. Only height changes affect selection.
    // The drape grants depend on node distances and fixed capacity.
    const key = [...v.eye, ...v.target, ...v.forward, ...v.right, ...v.up, v.near, v.tanHalfY,
      v.aspect, v.viewportH, this.tau, this.maxZoom, this.casterReach, this.pages.version];
    let visited = 0;
    const reselect = key.some((value, i) => value !== this.selectionKey[i]);
    if (reselect) {
      this.selectionKey = key;
      if (++this.cache.frame % 120 === 0) this.cache.sweep();
      const sel = selectNodes(sv, this.cache, this.ranges, this.prevSplit, opts, this.nextSplit, this.selected);
      visited = sel.visited;
      this.nextSplit = this.prevSplit;
      this.prevSplit = sel.split;
      this.drapePlan.apply(this.selected, this.drape.budget, this.drapeZoom);
    }
    const k = projScale(sv);
    const band = morphBand(this.tau, MERGE, k);

    let depthChanged = reselect || this.morphing !== this.lastMorphing;
    this.lastMorphing = this.morphing;
    // Cap apexes: the mean ground along the quadtree's edge (a cone from the edge row to it closes the pole).
    if (this.frameNo % 30 === 1)
      for (let c = 0; c < 2; c++) {
        let sum = 0;
        let n = 0;
        for (let lng = -180; lng < 180; lng += 22.5) {
          const g = this.groundAt(c ? -MAX_MERCATOR_LAT : MAX_MERCATOR_LAT, lng + 11.25);
          if (g !== null) (sum += g), n++;
        }
        if (n && this.capHeight[c] !== sum / n) {
          this.capHeight[c] = sum / n;
          depthChanged = true;
        }
      }

    this.stream.beginFrame();
    this.drapeStream.beginFrame();
    // The complete table already resides on the GPU. Replay unresolved demand without rewriting rows.
    if (!depthChanged && this.rowsComplete && this.rowDrape === this.drape.version && this.rowOverlay === this.overlay.uvVersion && this.rowDemand === this.stream.demandRevision + this.drapeStream.demandRevision) {
      this.pumpStreams();
      this.stats.visited = 0;
      this.stats.vertexBuilds = 0;
      this.stats.pending = this.stream.pending;
      this.stats.inFlight = this.stream.running;
      this.stats.deferredUploads = this.stream.decoded;
      this.stats.drapePending = this.drapeStream.pending;
      return;
    }
    this.wantHeight.clear();
    this.wantDrape.clear();
    this.pages.drawRevision++;
    this.drape.drawRevision++;
    let lastDrapeWant = -1;
    let lastDrapeAncestor = -1;
    let index = -1;
    let count = 0;
    let builds = 0;
    let missing = 0;
    let maxZ = 0;
    let hash = 0;
    let lastWant = -1;
    let lastK11 = -1;
    let lastVersion = -1;
    let lastPage: Page | null = null;
    let lastAncestor = -1;
    const f = this.tableF;
    const u = this.tableU;
    const eye = v.eye;
    // A fast pan may require more vertex uploads than one frame allows. Protect the current
    // selection's slots first; if a leaf is still pending, draw its ready ancestor atomically.
    const root = this.cache.get(0,0,0);
    if(this.slotFor(root,true)>=SLOTS) builds++;
    let absent=0;
    for(const n of this.selected) if(this.slotFor(n,false)<0) absent++;
    if(absent>VERTEX_BUILDS_PER_FRAME) {
      // Establish regional stand-ins before spending all upload slots on individual children.
      for(const n of this.selected){
        if(builds>=8)break;
        if(!this.slots.has(n.key)){
          const coarse=n.parent?.parent?.parent;
          if(coarse && this.slotFor(coarse,true)>=SLOTS)builds++;
        }
      }
    }
    let complete=true;
    for(const n of this.selected) {
      const slot=this.slotFor(n,builds<VERTEX_BUILDS_PER_FRAME);
      if(slot>=SLOTS) builds++;
      if(slot<0) complete=false;
    }
    const rows=complete ? this.selected : meshCover(this.selected, n=>this.slots.has(n.key));
    if(!complete){
      this.transitionZoom.clear();
      for(let i=0;i<this.selected.length;i++)this.transitionZoom.set(this.selected[i].key,this.drapeZoom[i]);
    }
    for (const node of rows) {
      index++;
      const s = this.slotFor(node,false);
      if(s<0)continue;
      // Height page: the node's own tile up to z11, then its z11 ancestor; parents stand in while it loads. A node
      // that is fully morphed (its error is below the band at its nearest point) shows only its parent's page, so it
      // asks for that one.
      // From z11 down siblings share one page: look it up once per run of them.
      let page: Page | null;
      const local = !!REGION_PAGES && node.z>=REGION_Z && coversTile(node.z,node.x,node.y);
      if(local)page=this.pages.best(node.z,node.x,node.y);
      else if (node.z >= DEM_MAX_ZOOM) {
        const d = node.z - DEM_MAX_ZOOM;
        const k11 = tileKey(DEM_MAX_ZOOM, node.x >> d, node.y >> d);
        if (k11 !== lastK11 || this.pages.version !== lastVersion) {
          lastK11 = k11;
          lastVersion = this.pages.version;
          lastPage = this.pages.best(node.z, node.x, node.y);
        }
        page = lastPage;
      } else page = this.pages.best(node.z, node.x, node.y);
      const pz = local ? REGION_Z : Math.min(node.sse <= band.lo ? node.z - 1 : node.z, DEM_MAX_ZOOM);
      if (pz >= 0 && (!page || page.z < pz)) {
        const want = tileKey(pz, node.x >> (node.z - pz), node.y >> (node.z - pz));
        if (!this.stream.isFailed(want)) {
          missing++;
          // Siblings come one after another and share pages from z11 down: ask once.
          if (want !== lastWant) {
            lastWant = want;
            const dx = node.center[0] - eye[0];
            const dy = node.center[1] - eye[1];
            const dz = node.center[2] - eye[2];
            remember(this.wantHeight, want, pz + Math.min(0.99, Math.sqrt(dx * dx + dy * dy + dz * dz) / 4e7));
            // A coarser page three levels up arrives sooner and covers the wait.
            if (pz - (page?.z ?? 0) > 3) {
              const az = Math.min(pz - 3, (page?.z ?? 0) + 4);
              const ak = tileKey(az, node.x >> (node.z - az), node.y >> (node.z - az));
              if (ak !== lastAncestor && !this.pages.has(ak)) remember(this.wantHeight, ak, az);
              lastAncestor = ak;
            }
          }
        }
      }
      // The page the parent node would draw with: the morph target's heights come from it. From z12 down it is the
      // same z11 page.
      const parent = node.z > DEM_MAX_ZOOM ? page : node.z > 0 ? (this.pages.best(node.z - 1, node.x >> 1, node.y >> 1) ?? page) : page;
      if (page) page.drawRevision = this.pages.drawRevision;
      if (parent) parent.drawRevision = this.pages.drawRevision;
      const hb = this.slotHb[s];
      const o = count * NODE_STRIDE;
      const so = this.slotOrigin;
      f[o] = so[s * 3] - eye[0];
      f[o + 1] = so[s * 3 + 1] - eye[1];
      f[o + 2] = so[s * 3 + 2] - eye[2];
      f[o + 3] = node.cell + 20; // skirt depth (quadtree.ts SKIRT: outOfView counts on it)
      writePage(f, u, o + 4, o + 20, node, page);
      writePage(f, u, o + 8, o + 23, node, parent);
      f[o + 12] = hb;
      f[o + 13] = node.z > 0 && this.morphing && !(local && node.z<=REGION_MESH_Z) ? (EQUATOR / (1 << node.z) / (GRID - 1)) * k : 0; // morph: cell at the equator x K, 0 = never
      f[o + 14] = band.lo;
      f[o + 15] = band.hi;
      const caps = node.z > 0 ? capFlags(node.z, node.y) : 0;
      if (caps) {
        const t = this.tmp;
        t[0] = so[s * 3];
        t[1] = so[s * 3 + 1];
        t[2] = so[s * 3 + 2];
        const north = (caps & CAP_NORTH) !== 0;
        const apex = north ? this.capHeight[0] : this.capHeight[1];
        const pole = poleLocal(north, t, apex, this.pole);
        f[o + 16] = pole[0];
        f[o + 17] = pole[1];
        f[o + 18] = pole[2];
        f[o + 19] = apex;
      } else f[o + 16] = f[o + 17] = f[o + 18] = f[o + 19] = 0;
      u[o + 21] = s;
      u[o + 22] = node.z;
      // Drape page: the tile grantDrape gave the node (its own up to DRAPE_MAX_ZOOM, or a shared ancestor when far),
      // ancestors standing in while it bakes.
      const dz = complete ? this.drapeZoom[index] : (this.transitionZoom.get(node.key) ?? Math.min(node.z,DRAPE_MAX_ZOOM));
      const dpage = this.drape.best(dz, node.x >> (node.z - dz), node.y >> (node.z - dz));
      // Keep already drawn detail while its newly negotiated replacement is in flight.
      const display = !dpage || dpage.z < dz ? (this.drape.best(node.z,node.x,node.y) ?? dpage) : dpage;
      if(display) display.drawRevision=this.drape.drawRevision;
      writePage(f, u, o + 24, o + 27, node, display);
      for (let l = 0; l < OVERLAY_LEVELS; l++) this.overlay.nodeUv(l, node.z, node.x, node.y, f, o + 28 + l * 4);
      if (!dpage || dpage.z < dz) {
        const want = tileKey(dz, node.x >> (node.z - dz), node.y >> (node.z - dz));
        if (want !== lastDrapeWant && !this.drapeStream.isFailed(want)) {
          lastDrapeWant = want;
          const dx = node.center[0] - eye[0];
          const dy = node.center[1] - eye[1];
          const dzz = node.center[2] - eye[2];
          remember(this.wantDrape, want, dz + Math.min(0.99, Math.sqrt(dx * dx + dy * dy + dzz * dzz) / 4e7));
          if (dz - (dpage?.z ?? 0) > 3) {
            const az = Math.min(dz - 3, (dpage?.z ?? 0) + 4);
            const ak = tileKey(az, node.x >> (node.z - az), node.y >> (node.z - az));
            if (ak !== lastDrapeAncestor && !this.drape.has(ak)) remember(this.wantDrape, ak, az);
            lastDrapeAncestor = ak;
          }
        }
      }
      this.rowBounds.set(node.center, count * 4);
      this.rowBounds[count * 4 + 3] = node.radius;
      count++;
      if (node.z > maxZ) maxZ = node.z;
      hash = (Math.imul(hash, 31) + node.x * 3 + node.y * 5 + node.z * 7 + (page ? page.z * 11 : 0) + (parent ? parent.z * 13 : 0)) | 0;
    }
    this.pumpStreams();
    if (depthChanged || builds || count !== this.drawCount) this.depthVersion++;
    // Unresolved I/O is *demand*, not a geometry/material revision. Replay the wants
    // during backoff without rewriting an identical GPU table on every animation frame.
    this.rowsComplete = complete && !builds && count === this.selected.length;
    this.rowDemand = this.stream.demandRevision + this.drapeStream.demandRevision;
    this.rowDrape = this.drape.version;
    this.rowOverlay = this.overlay.uvVersion;
    this.drawCount = count;
    if (count) this.device.queue.writeBuffer(this.nodeBuf, 0, this.table, 0, count * NODE_STRIDE * 4);
    this.stats = {
      nodes: count,
      visited,
      maxZoom: maxZ,
      pages: this.pages.resident,
      pageLayers: this.pages.layers,
      pending: this.stream.pending,
      inFlight: this.stream.running,
      missing,
      vertexBuilds: builds,
      selectionHash: hash,
      morph: band,
      deferredUploads: this.stream.decoded,
      drapePages: this.drape.resident,
      drapePending: this.drapeStream.pending,
    };
  }

  private pumpStreams(): void {
    for(const [key,priority] of this.wantHeight) this.stream.want(key,priority);
    for(const [key,priority] of this.wantDrape) this.drapeStream.want(key,priority);
    for(const key of this.anchorWants)if(!this.drape.has(key))this.drapeStream.want(key,5);
    // The pinned coarse pages are always wanted: the fallback of last resort for any view.
    for (let z = 0; z <= 2; z++)
      for (let y = 0; y < 2 ** z; y++)
        for (let x = 0; x < 2 ** z; x++) {
          const key = tileKey(z, x, y);
          if (!this.pages.has(key)) this.stream.want(key, z === 0 ? -1 : 24);
          if (!this.drape.has(key)) this.drapeStream.want(key, z === 0 ? -1 : 24);
        }
    // So are the pages held under seated meshes, wherever the camera is (HeightPages.hold).
    for (const key of this.pages.heldKeys()) if (!this.pages.has(key) && !this.stream.isFailed(key)) this.stream.want(key, -1);
    this.stream.pump();
    this.drapeStream.pump();
  }

  draw(pass: GPURenderPassEncoder): void {
    if (!this.drawCount) return;
    pass.setPipeline(this.pipeline);
    pass.setBindGroup(1, this.bindGroup);
    pass.setIndexBuffer(this.indexBuf, "uint16");
    pass.drawIndexed(this.indexCount, this.drawCount);
  }

  // Into the sun's shadow map: only the drawn nodes that reach into it, in runs of neighbouring rows.
  drawShadow(pass: GPURenderPassEncoder, shadow: ShadowMap): void {
    if (!this.drawCount) return;
    pass.setPipeline(this.shadowPipeline);
    pass.setBindGroup(1, this.bindGroup);
    pass.setIndexBuffer(this.indexBuf, "uint16");
    const b = this.rowBounds;
    const c: Vec3 = [0, 0, 0];
    let start = -1;
    for (let i = 0; i <= this.drawCount; i++) {
      let on = false;
      if (i < this.drawCount) {
        c[0] = b[i * 4];
        c[1] = b[i * 4 + 1];
        c[2] = b[i * 4 + 2];
        on = shadow.covers(c, b[i * 4 + 3]);
      }
      if (on && start < 0) start = i;
      else if (!on && start >= 0) {
        pass.drawIndexed(this.indexCount, i - start, 0, 0, start);
        start = -1;
      }
    }
  }

  // Slot holding the node's vertices; builds them if needed (returns slot + SLOTS to flag a build), -1 if none.
  private slotFor(node: NodeInfo, mayBuild: boolean): number {
    const hb = node.rangeZ >= 0 ? (node.hmin + node.hmax) / 2 : 0;
    const have = node.slot >= 0 && this.slotKey[node.slot] === node.key ? node.slot : this.slots.get(node.key);
    if (have !== undefined) {
      this.slotUsed[have] = this.frameNo;
      // Built before its heights were known: rebuild around the real base height for precision.
      if (mayBuild && Math.abs(hb - this.slotHb[have]) > HB_REBUILD) {
        this.build(node, have, hb);
        return have + SLOTS;
      }
      return have;
    }
    if (!mayBuild) return -1;
    const slot = this.freeSlots.pop() ?? this.evict();
    if (slot < 0) return -1;
    this.build(node, slot, hb);
    this.slots.set(node.key, slot);
    node.slot = slot;
    this.slotKey[slot] = node.key;
    this.slotUsed[slot] = this.frameNo;
    return slot + SLOTS;
  }

  private build(node: NodeInfo, slot: number, hb: number): void {
    const origin = nodeOrigin(node.z, node.x, node.y, hb, this.tmp);
    this.slotOrigin.set(origin, slot * 3);
    this.slotHb[slot] = hb;
    buildNodeVertices(node.z, node.x, node.y, origin, this.scratch, 0, hb);
    this.device.queue.writeBuffer(this.vertBuf, slot * NODE_FLOATS * 4, this.scratch);
  }

  // Least recently used slot not drawn this frame, or -1. Candidates are gathered a batch at a time so a frame full of
  // new nodes does not scan every slot per node.
  private evict(): number {
    for (;;) {
      if (!this.evictQueue.length) {
        const cand: number[] = [];
        for (let i = 0; i < SLOTS; i++) if (this.slotUsed[i] < this.frameNo) cand.push(i);
        if (!cand.length) return -1;
        cand.sort((a, b) => this.slotUsed[b] - this.slotUsed[a]); // oldest last, popped first
        this.evictQueue = cand.slice(Math.max(0, cand.length - EVICT_BATCH));
      }
      const slot = this.evictQueue.pop()!;
      if (this.slotUsed[slot] >= this.frameNo) continue; // drawn again since it was queued
      this.slots.delete(this.slotKey[slot]);
      this.slotKey[slot] = -1;
      return slot;
    }
  }
}

// Page uv rectangle of the node inside `page` (xy corner, z scale), the page's texel size (w) and its layer.
function writePage(f: Float32Array, u: Uint32Array, o: number, layerAt: number, node: NodeInfo, page: { z: number; x: number; y: number; layer: number } | null): void {
  if (!page) {
    f[o] = f[o + 1] = 0;
    f[o + 2] = 1;
    f[o + 3] = 1;
    u[layerAt] = NO_PAGE;
    return;
  }
  const dz = node.z - page.z;
  const n = 1 << dz; // dz <= MAX_ZOOM
  const sc = 1 / n;
  f[o] = (node.x - page.x * n) * sc;
  f[o + 1] = (node.y - page.y * n) * sc;
  f[o + 2] = sc;
  f[o + 3] = EQUATOR / (1 << page.z) / DEM_SIZE;
  u[layerAt] = page.layer;
}

function remember(wants:Map<number,number>,key:number,priority:number):void {
  const prior=wants.get(key);
  if(prior===undefined || priority<prior) wants.set(key,priority);
}
