import { coversTile, REGION_PAGES, REGION_Z } from "../../world/relief/regional";
import { BIOMES } from "../../world/biomeCatalog";
import { biomeAt, type BiomeMap } from "../../world/biomeMap";
import { GRASS_COVER_MASK, coverIdOf } from "../../world/forestMix";
import { DRAPE_MAX_ZOOM } from "../bake/drape";
import { BLOCKS, DEM_SIZE, samplePage } from "../bake/terrarium";
import type { CameraView } from "../camera/camera";
import { frustumPlanes, sphereInView } from "../camera/frustum";
import type { Drawable, Engine } from "../engine";
import type { HiZ } from "../frame/hiz";
import { ecefToGeodetic, type Vec3 } from "../geo/ellipsoid";
import { lngLatToTile, tileKey, tileWidthMeters } from "../geo/mercator";
import { createShader } from "../gpu/wgsl";
import { DEM_MAX_ZOOM, type Page as HeightPage } from "../terrain/heightPages";
import { EXAGGERATION, type Terrain } from "../terrain/terrain";
import type { Forest } from "./forest";
import { DETAIL_DENSITY, MEADOW_FAR_CAP } from "./forestBudget";
import { SCATTER_ZOOM, tileFrame, type TileFrame } from "./forestTiles";
import meadowWgsl from "./meadow.wgsl?raw";

const PATCH_ZOOM = 20;
const HEIGHT_BLOCK_ZOOM = Math.log2(BLOCKS);
const MAX_PATCHES = 1024;
const NEAR_BUDGET = 24_576 * DETAIL_DENSITY;
const MAX_CANDIDATES = 65_536 * DETAIL_DENSITY;
const SPACING = 0.8 / Math.sqrt(DETAIL_DENSITY); // m between tufts at full density
const NEAR_REACH = 250;
const COARSE_SPACING = 6 / Math.sqrt(DETAIL_DENSITY); // m between candidate stands before distance thinning
const COARSE_BANDS = [550, 1450, 3000, 6000, 9800] as const;
const JOB_WORDS = 32;
const UNMAPPED_ID = coverIdOf("unmapped", "");

function unmappedGrassDensity(biome: number): number {
  const b = BIOMES[biome - 1];
  if (!b) return 0;
  if (b.moisture === "arid") return 0;
  if (b.key === "tundra") return 0.25;
  if (b.moisture === "dry" || b.key === "savanna") return 0.65;
  return 0.96;
}

const TUFTS = [
  [
    ["M24 63 Q24 43 3 32 Q19 31 34 62 Z", "#bfbfbf"],
    ["M27 63 Q26 35 13 16 Q32 27 36 63 Z", "#ebebeb"],
    ["M32 63 Q36 29 50 10 Q45 31 41 63 Z", "#c8c8c8"],
    ["M37 63 Q44 38 62 32 Q49 42 45 63 Z", "#efefef"],
    ["M29 63 Q33 31 29 4 Q45 26 38 63 Z", "#ffffff"],
    ["M21 64 Q22 51 10 45 Q23 45 32 64 Z", "#dedede"],
    ["M33 64 Q37 49 47 41 Q44 54 41 64 Z", "#f7f7f7"],
  ],
  [
    ["M21 63 Q17 49 2 45 Q17 43 30 63 Z", "#b9b9b9"],
    ["M27 64 Q24 41 11 27 Q25 29 34 64 Z", "#dbdbdb"],
    ["M33 63 Q35 27 24 7 Q42 19 41 61 Z", "#f4f4f4"],
    ["M36 63 Q41 35 62 21 Q47 39 43 63 Z", "#e4e4e4"],
    ["M24 63 Q25 40 19 20 Q34 33 33 64 Z", "#ffffff"],
    ["M37 64 Q44 51 58 47 Q49 56 44 64 Z", "#cbcbcb"],
  ],
] as const;

// Rasterize the painted silhouettes separately at each mip so the narrow tips keep coverage.
function tuftAtlas(device: GPUDevice): GPUTexture {
  const size = 64;
  const mips = 5;
  const texture = device.createTexture({
    label: "meadow tufts", size: [size, size, TUFTS.length], mipLevelCount: mips,
    format: "rgba8unorm", usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
  });
  for (let level = 0; level < mips; level++) {
    const side = size >> level;
    const ctx = new OffscreenCanvas(side, side).getContext("2d")!;
    ctx.scale(side / size, side / size);
    TUFTS.forEach((blades, layer) => {
      ctx.clearRect(0, 0, size, size);
      for (const [path, tip] of blades) {
        const paint = ctx.createLinearGradient(0, 64, 0, 4);
        paint.addColorStop(0, "#6b6b6b");
        paint.addColorStop(1, tip);
        ctx.fillStyle = paint;
        ctx.fill(new Path2D(path));
      }
      const { data } = ctx.getImageData(0, 0, side, side);
      for (let i = 0; i < data.length; i += 4) if (!data[i + 3]) data[i] = 136;
      device.queue.writeTexture({ texture, mipLevel: level, origin: [0, 0, layer] }, data, { bytesPerRow: side * 4 }, [side, side]);
    });
  }
  return texture;
}

type Box = readonly [number, number, number, number];
type Page = { z: number; x: number; y: number; layer: number };
type Patch = { x: number; y: number; tile: TileFrame; h: Page; c: Page; d: number; grid: number; stride: number; mid: number; radius: number };
const candidates = (patch: Patch) => Math.ceil(patch.grid / patch.stride) ** 2;

// Each bilinear piece reaches its extrema at its corners. A patch is narrower than one DEM texel,
// so include at most one interior grid line per axis. The terrain's coarser bounds can span a whole hillside.
function patchBounds(cpu: Float32Array, page: Pick<Page, "z" | "x" | "y">, x: number, y: number): { min: number; max: number } {
  const step = 2 ** (page.z - PATCH_ZOOM);
  const samples = (start: number) => {
    const end = start + step;
    const line = (Math.floor(start * DEM_SIZE + 0.5) + 0.5) / DEM_SIZE;
    return line < end ? [start, line, end] : [start, end];
  };
  const us = samples(x * step - page.x);
  const vs = samples(y * step - page.y);
  let min = Infinity, max = -Infinity;
  for (const v of vs) for (const u of us) {
    const h = samplePage(cpu, u, v);
    min = Math.min(min, h);
    max = Math.max(max, h);
  }
  return { min: Math.max(min, 0) * EXAGGERATION, max: Math.max(max, 0) * EXAGGERATION };
}

interface PatchGeometry {
  x: number;
  y: number;
  tile: TileFrame;
  version: number;
  page: number;
  hasCpu: boolean;
  mid: number;
  radius: number;
}

// A rolling window of z20 patches. Collisions replace only one entry, and no cached
// geometry holds onto an evicted terrain page or its CPU height samples.
export class MeadowPatchCache {
  private side = 64;
  private slots = new Array<PatchGeometry | undefined>(this.side ** 2);

  // The maximum valid near radius at the Mercator edge covers ~150 fine tiles.
  // Avoid evicting this frame's geometry merely because its window exceeds 64.
  prepare(span: number): void {
    const side = Math.max(64, Math.ceil((2 * span + 1) / 64) * 64);
    if (side === this.side) return;
    this.side = side;
    this.slots = new Array<PatchGeometry | undefined>(side ** 2);
  }

  get(x: number, y: number, h: Pick<HeightPage, "key" | "x" | "y" | "z" | "cpu">, terrain: Pick<Terrain, "groundVersion" | "ranges">,
    coldBounds?: (h: Pick<HeightPage, "key" | "x" | "y" | "z" | "cpu">, x: number, y: number) => ReturnType<Terrain["ranges"]["range"]>,
  ): PatchGeometry | null {
    const index = (y % this.side) * this.side + (x % this.side);
    const old = this.slots[index];
    const hit = old?.x === x && old.y === y;
    const version = terrain.groundVersion;
    // Neighbour uploads patch the DEM border in place. A CPU copy can also be dropped independently.
    if (hit && old.version === version && old.page === h.key && old.hasCpu === !!h.cpu) return old;
    const bounds = h.cpu ? patchBounds(h.cpu, h, x, y) : (coldBounds ? coldBounds(h, x, y) : terrain.ranges.range(PATCH_ZOOM, x, y));
    if (!bounds) return null;
    const tile = hit ? old.tile : tileFrame(x, y, PATCH_ZOOM);
    const mid = (bounds.min + bounds.max) * 0.5;
    const radius = Math.hypot(tile.radius, (bounds.max - bounds.min) * 0.5) + 2;
    return this.slots[index] = { x, y, tile, version, page: h.key, hasCpu: !!h.cpu, mid, radius };
  }
}

export class Meadow implements Drawable {
  private readonly nearGeometry = new MeadowPatchCache();
  private biomes: BiomeMap | null = null;
  private mask: Box | null = null;
  private maskTexture: GPUTexture | null = null;
  private scatterGroup: GPUBindGroup | null = null;
  private readonly device: GPUDevice;
  private readonly hiz: HiZ;
  private hizVersion = -1;
  private farCap = MEADOW_FAR_CAP;
  private budgetScale = 1;
  private readonly hizUniform: GPUBuffer;
  private readonly hizData = new Float32Array(8);
  private readonly scatterPipe: GPUComputePipeline;
  private readonly drawPipe: GPURenderPipeline;
  private readonly drawGroup: GPUBindGroup;
  private readonly scatterLayout: GPUBindGroupLayout;
  private readonly jobs: GPUBuffer;
  private readonly instances: GPUBuffer;
  private readonly args: GPUBuffer;
  private readonly views: GPUTextureView[];
  private readonly frame: Engine["frameU"];
  private readonly floats = new Float32Array(MAX_PATCHES * JOB_WORDS);
  private readonly words = new Uint32Array(this.floats.buffer);
  private readonly lastKey = new Float64Array(27).fill(NaN);
  private jobCount = 0;
  private dirty = true;

  constructor(engine: Engine, private readonly forest: Forest) {
    const { device, target, terrain } = engine;
    this.device = device;
    this.frame = engine.frameU;
    this.hiz = engine.hiz;
    const module = createShader(device, "meadow grass", meadowWgsl, { REGIONAL_LAYERS: REGION_PAGES,
      MAX_CANDIDATES, GRASS_IDS: GRASS_COVER_MASK, UNMAPPED_ID, WOOD_ID: coverIdOf("wood", ""),
      COARSE_BANDS: COARSE_BANDS.map((distance) => distance.toFixed(1)).join(", "),
      WET_MEADOW_ID: coverIdOf("grass", "wet_meadow"), MSAA: target.sampleCount > 1 ? "true" : "false",
    });
    const buffer = (label: string, size: number, usage: GPUBufferUsageFlags) => device.createBuffer({ label, size, usage });
    const { STORAGE, COPY_DST, VERTEX, INDIRECT, UNIFORM } = GPUBufferUsage;
    this.jobs = buffer("meadow patches", this.floats.byteLength, STORAGE | COPY_DST);
    this.instances = buffer("meadow tufts", MAX_CANDIDATES * 32, STORAGE | VERTEX);
    this.args = buffer("meadow draw", 16, STORAGE | INDIRECT | COPY_DST);
    this.hizUniform = buffer("meadow hiz", this.hizData.byteLength, UNIFORM | COPY_DST);
    device.queue.writeBuffer(this.args, 0, new Uint32Array([4, 0, 0, 0]));

    const { COMPUTE, FRAGMENT } = GPUShaderStage;
    this.scatterLayout = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: COMPUTE, buffer: { type: "read-only-storage" } },
        { binding: 1, visibility: COMPUTE, buffer: { type: "storage" } },
        { binding: 2, visibility: COMPUTE, buffer: { type: "storage" } },
        { binding: 3, visibility: COMPUTE, texture: { sampleType: "unfilterable-float", viewDimension: "2d-array" } },
        { binding: 4, visibility: COMPUTE, texture: { sampleType: "uint", viewDimension: "2d-array" } },
        { binding: 5, visibility: COMPUTE, texture: { viewDimension: "2d-array" } },
        { binding: 6, visibility: COMPUTE, texture: {} },
        { binding: 9, visibility: COMPUTE, texture: { sampleType: "unfilterable-float" } },
        { binding: 10, visibility: COMPUTE, buffer: { type: "uniform" } },
      ],
    });
    this.scatterPipe = device.createComputePipeline({
      label: "meadow scatter",
      layout: device.createPipelineLayout({ bindGroupLayouts: [this.frame.layout, this.scatterLayout] }),
      compute: { module, entryPoint: "scatter" },
    });
    this.views = [terrain.pages.texture, terrain.drape.cover, terrain.drape.texture].map((t) => t.createView({ dimension: "2d-array" }));

    const drawLayout = device.createBindGroupLayout({
      entries: [
        { binding: 7, visibility: FRAGMENT, texture: { viewDimension: "2d-array" } },
        { binding: 8, visibility: FRAGMENT, sampler: {} },
      ],
    });
    this.drawGroup = device.createBindGroup({
      layout: drawLayout,
      entries: [
        { binding: 7, resource: tuftAtlas(device).createView({ dimension: "2d-array" }) },
        { binding: 8, resource: device.createSampler({ minFilter: "linear", magFilter: "linear", mipmapFilter: "linear" }) },
      ],
    });
    this.drawPipe = device.createRenderPipeline({
      label: "meadow tufts",
      layout: device.createPipelineLayout({ bindGroupLayouts: [this.frame.layout, drawLayout] }),
      vertex: { module, entryPoint: "meadowVs", buffers: [{
        arrayStride: 32, stepMode: "instance",
        attributes: [{ shaderLocation: 0, offset: 0, format: "float32x4" }, { shaderLocation: 1, offset: 16, format: "float32x4" }],
      }] },
      fragment: { module, entryPoint: "meadowFs", targets: [{ format: target.format }] },
      primitive: { topology: "triangle-strip" },
      depthStencil: { format: target.depthFormat, depthWriteEnabled: true, depthCompare: "greater" },
      multisample: { count: target.sampleCount, alphaToCoverageEnabled: target.sampleCount > 1 },
    });
  }

  setFarCap(farCap: number): void {
    const clamped = Math.max(0, Math.min(MEADOW_FAR_CAP, farCap));
    if (clamped === this.farCap) return;
    this.farCap = clamped;
    this.invalidate();
  }

  setBudgetScale(scale: number): void {
    const clamped = Number.isFinite(scale) ? Math.max(0, Math.min(1, scale)) : 1;
    if (clamped === this.budgetScale) return;
    this.budgetScale = clamped;
    this.invalidate();
  }

  setBiomes(map: BiomeMap): void {
    this.biomes = map;
    this.invalidate();
  }

  setMask(device: GPUDevice, texture: GPUTexture, box: Box | null): void {
    this.mask = box;
    this.maskTexture = texture;
    this.scatterGroup = null;
    this.invalidate();
  }

  private ensureScatterGroup(device: GPUDevice): GPUBindGroup | null {
    if (!this.maskTexture || !this.hiz.texture) return null;
    if (this.hiz.version !== this.hizVersion) {
      this.hizVersion = this.hiz.version;
      this.scatterGroup = null;
    }
    return (this.scatterGroup ??= device.createBindGroup({
      layout: this.scatterLayout,
      entries: [
        { binding: 0, resource: { buffer: this.jobs } },
        { binding: 1, resource: { buffer: this.instances } },
        { binding: 2, resource: { buffer: this.args } },
        ...this.views.map((resource, i) => ({ binding: 3 + i, resource })),
        { binding: 6, resource: this.maskTexture.createView() },
        { binding: 9, resource: this.hiz.texture.createView() },
        { binding: 10, resource: { buffer: this.hizUniform } },
      ],
    }));
  }

  wantsHiZ(): boolean {
    return this.dirty && this.jobCount > 0;
  }

  private invalidate(): void {
    this.lastKey[0] = NaN;
  }

  update(view: CameraView, engine: Engine): void {
    const { terrain } = engine;
    const far = Math.min(this.forest.treeDrawDistance, this.farCap);
    const grow = this.forest.grow;
    if (!far || this.budgetScale <= 0 || !this.maskTexture || view.eyeAboveGround >= far) {
      this.jobCount = 0;
      this.invalidate();
      return;
    }
    const nearBudget = Math.max(1, Math.round(NEAR_BUDGET * this.budgetScale));
    const maxCandidates = Math.max(1, Math.round(MAX_CANDIDATES * this.budgetScale));
    const hz = this.hiz.texture;
    this.hizData.set([
      view.near, view.tanHalfY * view.aspect, view.tanHalfY, hz ? this.hiz.levels : 0,
      hz?.width ?? 1, hz?.height ?? 1, 0, 0,
    ]);
    engine.device.queue.writeBuffer(this.hizUniform, 0, this.hizData);
    const key = [...view.eye, ...view.viewProj, view.viewportH, terrain.groundVersion, terrain.drape.version, this.forest.scatterVersion, grow, this.farCap, this.hiz.version, this.budgetScale];
    if (key.every((v, i) => v === this.lastKey[i])) return;
    this.lastKey.set(key);
    this.dirty = true;
    this.jobCount = 0;

    let total = 0;
    const near = Math.min(far, NEAR_REACH);
    if (Math.min(view.eyeAboveGround, engine.state.distance) < near) {
      const patches = this.nearPatches(view, engine, near);
      for (const patch of patches.sort((a, b) => a.d - b.d)) {
        const count = candidates(patch);
        if (total + count > nearBudget || this.jobCount >= MAX_PATCHES / 2) break;
        total += count;
        this.writePatch(this.jobCount++, patch, view, PATCH_ZOOM, near, grow);
      }
    }

    // The forest has already culled these tiles to the frustum and its actual tree draw distance.
    const coarse: Patch[] = [];
    for (const { x, y, frame: tile, dMin: d } of this.forest.grassTiles) {
      const h = terrain.pages.best(SCATTER_ZOOM, x, y);
      const c = terrain.drape.best(SCATTER_ZOOM, x, y);
      if (!h || !c || c.z < 10) continue;
      const band = COARSE_BANDS.findIndex((edge) => d < edge);
      const stride = 2 ** (band === -1 ? COARSE_BANDS.length : band);
      const r = terrain.ranges.range(SCATTER_ZOOM, x, y);
      const lo = r?.min ?? 0;
      const hi = r?.max ?? 0;
      const mid = (lo + hi) * 0.5;
      const radius = Math.hypot(tile.radius, (hi - lo) * 0.5) + 20;
      coarse.push({ x, y, tile, h, c, d, stride, grid: Math.max(1, Math.round(tile.width / COARSE_SPACING)), mid, radius });
    }
    coarse.sort((a, b) => a.d - b.d);
    coarse.length = Math.min(coarse.length, MAX_PATCHES - this.jobCount);
    // Keep coverage across the whole range when the candidate budget is tight.
    while (coarse.reduce((sum, patch) => sum + candidates(patch), total) > maxCandidates) {
      for (const patch of coarse) patch.stride *= 2;
    }
    for (const patch of coarse) this.writePatch(this.jobCount++, patch, view, SCATTER_ZOOM, far, grow);
    if (this.jobCount) engine.device.queue.writeBuffer(this.jobs, 0, this.floats, 0, this.jobCount * JOB_WORDS);
  }

  private nearPatches(view: CameraView, engine: Engine, far: number): Patch[] {
    const { terrain } = engine;
    const eye = ecefToGeodetic(view.eye);
    const z = PATCH_ZOOM;
    const n = 2 ** z;
    const at = lngLatToTile(eye.lng, eye.lat, z);
    const reachInTiles = far / (0.98 * tileWidthMeters(z, eye.lat));
    const span = Math.ceil(reachInTiles);
    this.nearGeometry.prepare(span);
    // Residency can change between frames but not during this synchronous traversal.
    // All fine patches in one finest DEM ancestor (including the measured Swiss
    // pilot only inside its exact region) follow the same best() search path.
    // The finer drape pages must use their own z16 ancestor. Cache misses as well.
    const heightPages = new Map<number, ReturnType<Terrain["pages"]["best"]>>();
    const drapePages = new Map<number, ReturnType<Terrain["drape"]["best"]>>();
    const coldRanges = new Map<number, ReturnType<Terrain["ranges"]["range"]>>();
    const lookup = <T>(z: number, x: number, y: number, cache: Map<number, T>, read: (z: number, x: number, y: number) => T): T => {
      const shift = PATCH_ZOOM - z;
      const key = tileKey(z, x >> shift, y >> shift);
      const cached = cache.get(key);
      if (cached !== undefined) return cached;
      const page = read(PATCH_ZOOM, x, y);
      cache.set(key, page);
      return page;
    };
    // A cold CPU page's 16x16 min/max block covers exactly one z(page.z+4)
    // tile. Every leaf in that block would read the same bounds; preserve the
    // original exact z20 query on the first leaf so terrain's policy is unchanged.
    const bestHeight = terrain.pages.best.bind(terrain.pages);
    const bestDrape = terrain.drape.best.bind(terrain.drape);
    const coldBounds = (h: Pick<HeightPage, "z">, x: number, y: number) =>
      lookup(Math.min(PATCH_ZOOM, h.z + HEIGHT_BLOCK_ZOOM), x, y, coldRanges, terrain.ranges.range);
    const planes = frustumPlanes(view);
    const patches: Patch[] = [];
    const centre: Vec3 = [0, 0, 0];
    for (let y = Math.max(0, Math.floor(at.y) - span); y <= Math.min(n - 1, Math.floor(at.y) + span); y++) {
      const dy = Math.max(0, Math.abs(y + 0.5 - at.y) - 0.5);
      for (let tx = Math.floor(at.x) - span; tx <= Math.floor(at.x) + span; tx++) {
        const dx = Math.max(0, Math.abs(tx + 0.5 - at.x) - 0.5);
        if (dx * dx + dy * dy > reachInTiles * reachInTiles) continue;
        const x = (tx + n) % n;
        const hz = REGION_PAGES && coversTile(z, x, y) ? REGION_Z : DEM_MAX_ZOOM;
        const h = lookup(hz, x, y, heightPages, bestHeight);
        if (!h || h.z < 10) continue;
        const c = lookup(DRAPE_MAX_ZOOM, x, y, drapePages, bestDrape);
        if (!c || c.z < 14) continue;
        const geometry = this.nearGeometry.get(x, y, h, terrain, coldBounds);
        if (!geometry) continue;
        const { tile, mid, radius } = geometry;
        for (let i = 0; i < 3; i++) centre[i] = tile.centre[i] - view.eye[i] + tile.up[i] * mid;
        const d = Math.hypot(...centre) - radius;
        if (d >= far || !sphereInView(planes, centre, radius)) continue;
        // Nested grids keep the same roots. meadow.wgsl fades the skipped ranks before these distances.
        const stride = d < 45 ? 1 : d < 85 ? 2 : d < 145 ? 4 : 8;
        patches.push({ x, y, tile, h, c, d, stride, grid: Math.max(1, Math.round(tile.width / SPACING)), mid, radius });
      }
    }
    return patches;
  }

  private writePatch(index: number, { x, y, tile, h, c, grid, stride, mid, radius }: Patch, view: CameraView, zoom: number, far: number, grow: number): void {
    const { floats, words } = this;
    const o = index * JOB_WORDS;
    for (let i = 0; i < 3; i++) floats[o + i] = tile.centre[i] - 0.5 * (tile.east[i] + tile.south[i]) - view.eye[i];
    words[o + 3] = h.layer;
    floats.set(tile.east, o + 4);
    words[o + 7] = c.layer;
    floats.set(tile.south, o + 8);
    words[o + 11] = grid;
    const coarse = zoom === SCATTER_ZOOM;
    for (const [page, offset, extra] of [[h, o + 12, grow], [c, o + 16, Number(coarse)]] as const) {
      const k = 2 ** (zoom - page.z);
      floats.set([x / k - page.x, y / k - page.y, 1 / k, extra], offset);
    }
    const n = 2 ** zoom;
    const box = this.mask;
    if (box) {
      const [w, north, e, s] = box;
      const wrapped = x / n + Math.round((w + e) * 0.5 - x / n);
      floats.set([(wrapped - w) / (e - w), (y / n - north) / (s - north), 1 / n / (e - w), 1 / n / (s - north)], o + 20);
    } else {
      floats.fill(0, o + 20, o + 24);
    }
    words[o + 24] = Math.imul(x, 73856093) ^ Math.imul(y, 19349663);
    floats[o + 25] = this.biomes ? unmappedGrassDensity(biomeAt(this.biomes, (x + 0.5) / n * 360 - 180, tile.lat)) : 0;
    floats[o + 26] = far;
    words[o + 27] = stride;
    floats[o + 28] = tile.centre[0] + tile.up[0] * mid - view.eye[0];
    floats[o + 29] = tile.centre[1] + tile.up[1] * mid - view.eye[1];
    floats[o + 30] = tile.centre[2] + tile.up[2] * mid - view.eye[2];
    floats[o + 31] = radius;
  }

  compute(encoder: GPUCommandEncoder): void {
    if (!this.jobCount || !this.dirty) return;
    const group = this.ensureScatterGroup(this.device);
    if (!group) return;
    this.dirty = false;
    encoder.clearBuffer(this.args, 4, 4);
    const pass = encoder.beginComputePass({ label: "meadow scatter" });
    pass.setPipeline(this.scatterPipe);
    pass.setBindGroup(0, this.frame.bindGroup);
    pass.setBindGroup(1, group);
    pass.dispatchWorkgroups(this.jobCount);
    pass.end();
  }

  draw(pass: GPURenderPassEncoder): void {
    if (!this.jobCount) return;
    pass.setPipeline(this.drawPipe);
    pass.setBindGroup(1, this.drawGroup);
    pass.setVertexBuffer(0, this.instances);
    pass.drawIndirect(this.args, 0);
  }
}
