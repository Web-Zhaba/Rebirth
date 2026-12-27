import type { CameraView } from "../camera/camera";
import { frustumPlanes, sphereInView } from "../camera/frustum";
import type { Engine, Drawable } from "../engine";
import type { HiZ } from "../frame/hiz";
import { dot, enuAt, geodeticToEcef, sub, type Vec3 } from "../geo/ellipsoid";
import type { RenderTarget } from "../gpu/device";
import { createShader } from "../gpu/wgsl";
import { SHADOW_DEPTH, type ShadowMap } from "../shadow/shadowMap";
import type { MeshChunk } from "./townChunks";
import "../frame/frameUniforms";
import "../sky/atmosphere";
import townMeshWgsl from "./townMesh.wgsl?raw";
import townMeshCullWgsl from "./townMeshCull.wgsl?raw";

// The town's models (bridges stand up and go with the buildings): two indexed meshes in metres in the east/north/up frame of the town
// origin, built by the game (view/engine/models.ts) from the same model builders the old map used. Roads first without
// depth writes (ribbons of two chains overlap at a junction, equal depths would flicker), then the buildings (chunked
// into spatial cells for CPU frustum culling, front-to-back Early-Z, near/far shader LOD and GPU Hi-Z culling on far
// chunks), then the window lights added on top; the old city's broken walls with the buildings while they are shown; the
// townspeople's figures (map/villagerModel.ts) last, a mesh the game rewrites several times a second. Uniforms carry
// the origin relative to the eye, so the meshes are camera-relative.

// Vertex: position 3, normal 3, colour 3, facade 4, height above own ground 1, lamp 1.
export const TOWN_VERTEX_FLOATS = 15;

// A figure's vertex: position 3, normal 3, colour 3 (villagerModel.ts).
export const FIGURE_VERTEX_FLOATS = 9;

// A contact shadow's vertex: position 3, place in the ellipse 2 (-1..1), strength 1; six vertices a shadow.
export const FOOT_VERTEX_FLOATS = 6;

const FAR_SHADER_DIST = 320; // m: switch building chunks to lightweight farFs and skip lampPipe
const HIZ_CHUNK_DIST = 600; // m: far chunks are GPU Hi-Z culled and drawn in drawAfterHiZ

export interface TownMeshData {
  vertices: Float32Array<ArrayBuffer>;
  indices: Uint32Array<ArrayBuffer>;
}

export interface TownLook {
  sunStrength: number; // 0..1
  light: Vec3; // light direction in the origin's east/north/up frame
  daylight: number; // how lit the place is, 1 day .. 0 night
  lamps: [house: number, work: number, tavern: number];
}

interface Mesh {
  vertices: GPUBuffer;
  indices: GPUBuffer;
  count: number;
  chunks: MeshChunk[];
}

interface VisibleChunk {
  chunk: MeshChunk;
  dMin: number;
}

export class TownMesh implements Drawable {
  readonly occluder = true;
  private origin: Vec3 | null = null;
  private axes: { east: Vec3; north: Vec3; up: Vec3 } | null = null;
  private roads: Mesh | null = null;
  private buildings: Mesh | null = null;
  private ruins: Mesh | null = null;
  private figures: { buffer: GPUBuffer | null; capacity: number; vertices: number } = { buffer: null, capacity: 0, vertices: 0 };
  // Caravans share the residents' pipeline, not the residents' dynamic vertex buffer.
  private caravanFigures: TownMesh["figures"] = { buffer: null, capacity: 0, vertices: 0 };
  private feet: { buffer: GPUBuffer | null; capacity: number; vertices: number } = { buffer: null, capacity: 0, vertices: 0 };
  ruinsShown = false; // the old city's broken walls (setRuins), drawn with the buildings' pipeline while shown
  private meshVersion = 0;
  private figureVersion = 0;
  private shadowPipe: GPURenderPipeline;
  private uniform: GPUBuffer;
  private bindGroup: GPUBindGroup;
  private roadPipe: GPURenderPipeline;
  private buildingPipe: GPURenderPipeline;
  private farBuildingPipe: GPURenderPipeline;
  private lampPipe: GPURenderPipeline;
  private figurePipe: GPURenderPipeline;
  private footPipe: GPURenderPipeline;
  private data = new Float32Array(28);
  private visRoads: VisibleChunk[] = [];
  private visNearBuildings: VisibleChunk[] = [];
  private visFarBuildings: VisibleChunk[] = [];
  private cullPipe: GPUComputePipeline | null = null;
  private cullUniform: GPUBuffer | null = null;
  private cullData = new Float32Array(24);
  private cullSpheres: GPUBuffer | null = null;
  private cullArgs: GPUBuffer | null = null;
  private cullCapacity = 0;
  private cullCount = 0;
  private cullGroup: GPUBindGroup | null = null;
  private cullHizVersion = -1;
  private cullDirty = false;
  private readonly cullKey = new Float64Array(23).fill(NaN);
  look: TownLook = { sunStrength: 1, light: [-0.45, -0.55, 0.7], daylight: 1, lamps: [0, 0, 0] };

  constructor(
    private readonly device: GPUDevice,
    target: RenderTarget,
    frameLayout: GPUBindGroupLayout,
    private readonly hiz?: HiZ,
  ) {
    const layout = device.createBindGroupLayout({
      label: "town mesh",
      entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: "uniform" } }],
    });
    this.uniform = device.createBuffer({ label: "town mesh", size: this.data.byteLength, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.bindGroup = device.createBindGroup({ layout, entries: [{ binding: 0, resource: { buffer: this.uniform } }] });
    const module = createShader(device, "town mesh", townMeshWgsl);
    const pl = device.createPipelineLayout({ bindGroupLayouts: [frameLayout, layout] });
    const f = 4;
    const buffers: GPUVertexBufferLayout[] = [
      {
        arrayStride: TOWN_VERTEX_FLOATS * f,
        attributes: [
          { shaderLocation: 0, offset: 0, format: "float32x3" },
          { shaderLocation: 1, offset: 3 * f, format: "float32x3" },
          { shaderLocation: 2, offset: 6 * f, format: "float32x3" },
          { shaderLocation: 3, offset: 9 * f, format: "float32x4" },
          { shaderLocation: 4, offset: 13 * f, format: "float32" },
          { shaderLocation: 5, offset: 14 * f, format: "float32" },
        ],
      },
    ];
    const pipe = (label: string, fs: string, depthWrite: boolean, blend?: GPUBlendState, depthBias = 0, depthBiasSlopeScale = depthBias ? 1 : 0) =>
      device.createRenderPipeline({
        label,
        layout: pl,
        vertex: { module, entryPoint: "vs", buffers },
        fragment: { module, entryPoint: fs, targets: [{ format: target.format, blend }] },
        primitive: { topology: "triangle-list", cullMode: "none" }, // models are drawn double-sided, like the old layer
        depthStencil: {
          format: target.depthFormat,
          depthWriteEnabled: depthWrite,
          depthCompare: "greater-equal", // reversed Z: LEQUAL of the old layer
          depthBias,
          depthBiasSlopeScale,
        },
        multisample: { count: target.sampleCount },
      });
    // Roads ride 12 cm over the ground (groundSeat.ts ROAD_LIFT); a bias keeps them over the terrain's own
    // triangles, which follow the DEM a few centimetres differently from our samples.
    this.roadPipe = pipe("town roads", "fs", false, undefined, 16, 2);
    this.buildingPipe = pipe("town buildings", "fs", true);
    this.farBuildingPipe = pipe("town buildings far", "farFs", true);
    const add: GPUBlendState = { color: { srcFactor: "one", dstFactor: "one" }, alpha: { srcFactor: "one", dstFactor: "one" } };
    this.lampPipe = pipe("town lamps", "lampFs", false, add);
    // Into the sun's shadow map: positions only, depth only.
    this.shadowPipe = device.createRenderPipeline({
      label: "town shadow",
      layout: pl,
      vertex: { module, entryPoint: "shadowVs", buffers },
      primitive: { topology: "triangle-list", cullMode: "none" },
      depthStencil: SHADOW_DEPTH,
    });
    this.figurePipe = device.createRenderPipeline({
      label: "town figures",
      layout: pl,
      vertex: {
        module,
        entryPoint: "figureVs",
        buffers: [
          {
            arrayStride: FIGURE_VERTEX_FLOATS * f,
            attributes: [
              { shaderLocation: 0, offset: 0, format: "float32x3" },
              { shaderLocation: 1, offset: 3 * f, format: "float32x3" },
              { shaderLocation: 2, offset: 6 * f, format: "float32x3" },
            ],
          },
        ],
      },
      fragment: { module, entryPoint: "figureFs", targets: [{ format: target.format }] },
      primitive: { topology: "triangle-list", cullMode: "none" },
      depthStencil: { format: target.depthFormat, depthWriteEnabled: true, depthCompare: "greater-equal" },
      multisample: { count: target.sampleCount },
    });
    // Contact shadows multiply what lies under them; biased like the roads, they lie a few centimetres over the ground.
    this.footPipe = device.createRenderPipeline({
      label: "town foot shadows",
      layout: pl,
      vertex: {
        module,
        entryPoint: "footVs",
        buffers: [
          {
            arrayStride: FOOT_VERTEX_FLOATS * f,
            attributes: [
              { shaderLocation: 0, offset: 0, format: "float32x3" },
              { shaderLocation: 1, offset: 3 * f, format: "float32x2" },
              { shaderLocation: 2, offset: 5 * f, format: "float32" },
            ],
          },
        ],
      },
      fragment: { module, entryPoint: "footFs", targets: [{ format: target.format, blend: { color: { srcFactor: "zero", dstFactor: "src" }, alpha: { srcFactor: "zero", dstFactor: "one" } } }] },
      primitive: { topology: "triangle-list", cullMode: "none" },
      depthStencil: { format: target.depthFormat, depthWriteEnabled: false, depthCompare: "greater-equal", depthBias: 4, depthBiasSlopeScale: 1 },
      multisample: { count: target.sampleCount },
    });
    if (this.hiz) {
      const cullMod = createShader(device, "town mesh cull", townMeshCullWgsl);
      this.cullPipe = device.createComputePipeline({ label: "town mesh cull", layout: "auto", compute: { module: cullMod, entryPoint: "cull" } });
      this.cullUniform = device.createBuffer({ label: "town mesh cull uniform", size: this.cullData.byteLength, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    }
  }

  // The town origin (the founding point): every vertex is east/north/up metres from it, at height 0 on the ellipsoid.
  setOrigin(lat: number, lng: number): void {
    this.meshVersion++;
    this.origin = geodeticToEcef(lat, lng, 0);
    this.axes = enuAt(lat, lng);
  }

  setRoads(roads: TownMeshData, chunks?: MeshChunk[]): void {
    this.free(this.roads);
    this.roads = this.upload(roads, "town roads", chunks);
  }

  setBuildings(buildings: TownMeshData, chunks?: MeshChunk[]): void {
    this.free(this.buildings);
    this.buildings = this.upload(buildings, "town buildings", chunks);
    this.meshVersion++;
  }

  // Material edits can reuse depth and shadows. Moving vertices invalidates both.
  patchBuilding(byteOffset: number, vertices: Float32Array<ArrayBuffer>, moved = false): void {
    if (this.buildings && vertices.length) this.device.queue.writeBuffer(this.buildings.vertices, byteOffset, vertices);
    if (moved) this.meshVersion++;
  }

  // The broken walls of the buried old city: a mesh of its own, so showing and hiding them rebuilds nothing.
  setRuins(ruins: TownMeshData, chunks?: MeshChunk[]): void {
    this.free(this.ruins);
    this.ruins = this.upload(ruins, "town ruins", chunks);
    this.meshVersion++;
  }

  // What drawShadow draws: the buildings and the ruins while they are shown.
  get shadowVersion(): number {
    return this.meshVersion * 2 + (this.ruinsShown ? 1 : 0);
  }

  // Figures write depth but do not cast shadows. Roads, lamps and contact shadows leave depth untouched.
  get depthVersion(): number {
    return this.shadowVersion + 2 * this.figureVersion;
  }

  // The figures to draw now, `vertices` of them from the start of `data` (the last ones are replaced).
  setFigures(data: Float32Array<ArrayBuffer>, vertices: number): void {
    if (vertices || this.figures.vertices) this.figureVersion++;
    this.fill(this.figures, "town figures", FIGURE_VERTEX_FLOATS, data, vertices);
  }

  setCaravanFigures(data: Float32Array<ArrayBuffer>, vertices: number): void {
    if (vertices || this.caravanFigures.vertices) this.figureVersion++;
    this.fill(this.caravanFigures, "caravan figures", FIGURE_VERTEX_FLOATS, data, vertices);
  }

  // The figures' contact shadows, six vertices each.
  setFootShadows(data: Float32Array<ArrayBuffer>, vertices: number): void {
    this.fill(this.feet, "town foot shadows", FOOT_VERTEX_FLOATS, data, vertices);
  }

  private fill(g: TownMesh["figures"], label: string, floats: number, data: Float32Array<ArrayBuffer>, vertices: number): void {
    if (vertices > g.capacity) {
      g.buffer?.destroy();
      g.capacity = Math.max(1024, 2 ** Math.ceil(Math.log2(vertices)));
      g.buffer = this.device.createBuffer({ label, size: g.capacity * floats * 4, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
    }
    g.vertices = vertices;
    if (vertices && g.buffer) this.device.queue.writeBuffer(g.buffer, 0, data, 0, vertices * floats);
  }

  private chunkCenterRel(c: MeshChunk, relO: Vec3): Vec3 {
    const { east, north, up } = this.axes!;
    return [
      relO[0] + east[0] * c.cx + north[0] * c.cy + up[0] * c.cz,
      relO[1] + east[1] * c.cx + north[1] * c.cy + up[1] * c.cz,
      relO[2] + east[2] * c.cx + north[2] * c.cy + up[2] * c.cz,
    ];
  }

  update(view: CameraView, _engine: Engine): void {
    this.visRoads.length = 0;
    this.visNearBuildings.length = 0;
    this.visFarBuildings.length = 0;
    this.cullCount = 0;
    this.cullDirty = false;
    if (!this.origin || !this.axes) return;
    const d = this.data;
    const o = this.origin;
    const { east, north, up } = this.axes;
    const l = this.look;
    const relO: Vec3 = [o[0] - view.eye[0], o[1] - view.eye[1], o[2] - view.eye[2]];
    d.set([relO[0], relO[1], relO[2], 0], 0);
    d.set([...east, 0, ...north, 0, ...up, 0], 4);
    d.set([...l.light, l.sunStrength], 16);
    d.set([l.daylight, 0, 0, 0], 20);
    d.set([...l.lamps, 0], 24);
    this.device.queue.writeBuffer(this.uniform, 0, d);

    const planes = frustumPlanes(view);
    if (this.roads) {
      for (const chunk of this.roads.chunks) {
        const cr = this.chunkCenterRel(chunk, relO);
        if (!sphereInView(planes, cr, chunk.radius)) continue;
        const dMin = Math.max(0, Math.hypot(cr[0], cr[1], cr[2]) - chunk.radius);
        this.visRoads.push({ chunk, dMin });
      }
      this.visRoads.sort((a, b) => a.dMin - b.dMin);
    }

    if (this.buildings) {
      const useHiZ = !!this.cullPipe && !!this.hiz;
      const farSpheres: number[] = [];
      const farArgs: number[] = [];
      for (const chunk of this.buildings.chunks) {
        const cr = this.chunkCenterRel(chunk, relO);
        if (!sphereInView(planes, cr, chunk.radius)) continue;
        const dMin = Math.max(0, Math.hypot(cr[0], cr[1], cr[2]) - chunk.radius);
        if (useHiZ && dMin >= HIZ_CHUNK_DIST) {
          this.visFarBuildings.push({ chunk, dMin });
          farSpheres.push(cr[0], cr[1], cr[2], chunk.radius);
          farArgs.push(chunk.count, 1, chunk.firstIndex, 0, 0);
        } else {
          this.visNearBuildings.push({ chunk, dMin });
        }
      }
      this.visNearBuildings.sort((a, b) => a.dMin - b.dMin);

      if (this.visFarBuildings.length && this.cullUniform && this.hiz) {
        const n = this.visFarBuildings.length;
        const key = [
          ...view.eye,
          ...view.viewProj,
          view.viewportH,
          _engine.terrain.depthVersion,
          this.hiz.version,
          this.meshVersion,
        ];
        const changed = key.some((v, i) => v !== this.cullKey[i]);
        this.cullCount = n;
        if (changed) {
          this.cullKey.set(key);
          if (n > this.cullCapacity) {
            this.cullSpheres?.destroy();
            this.cullArgs?.destroy();
            this.cullCapacity = Math.max(32, 2 ** Math.ceil(Math.log2(n)));
            this.cullSpheres = this.device.createBuffer({ label: "town chunk spheres", size: this.cullCapacity * 16, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
            this.cullArgs = this.device.createBuffer({ label: "town chunk args", size: this.cullCapacity * 20, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.INDIRECT | GPUBufferUsage.COPY_DST });
            this.cullGroup = null;
          }
          this.device.queue.writeBuffer(this.cullSpheres!, 0, new Float32Array(farSpheres));
          this.device.queue.writeBuffer(this.cullArgs!, 0, new Uint32Array(farArgs));
          const hz = this.hiz.texture;
          this.cullData.set(view.viewProj, 0);
          this.cullData.set([view.near, view.tanHalfY * view.aspect, view.tanHalfY, hz ? this.hiz.levels : 0], 16);
          this.cullData.set([hz?.width ?? 1, hz?.height ?? 1, n, 0], 20);
          this.device.queue.writeBuffer(this.cullUniform, 0, this.cullData);
          this.cullDirty = true;
        }
      } else {
        this.cullKey[0] = NaN;
      }
    }
  }

  wantsHiZ(): boolean {
    return this.cullDirty && this.cullCount > 0;
  }

  compute(encoder: GPUCommandEncoder): void {
    if (!this.cullDirty || !this.cullCount || !this.cullPipe || !this.hiz?.texture) return;
    this.cullDirty = false;
    if (this.hiz.version !== this.cullHizVersion) {
      this.cullHizVersion = this.hiz.version;
      this.cullGroup = null;
    }
    const group = (this.cullGroup ??= this.device.createBindGroup({
      layout: this.cullPipe.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.cullUniform! } },
        { binding: 1, resource: { buffer: this.cullSpheres! } },
        { binding: 2, resource: { buffer: this.cullArgs! } },
        { binding: 3, resource: this.hiz.texture.createView() },
      ],
    }));
    const pass = encoder.beginComputePass({ label: "town chunk cull" });
    pass.setPipeline(this.cullPipe);
    pass.setBindGroup(0, group);
    pass.dispatchWorkgroups(Math.ceil(this.cullCount / 64));
    pass.end();
  }

  draw(pass: GPURenderPassEncoder): void {
    if (!this.origin) return;
    pass.setBindGroup(1, this.bindGroup);
    if (this.roads && this.visRoads.length) {
      pass.setPipeline(this.roadPipe);
      pass.setVertexBuffer(0, this.roads.vertices);
      pass.setIndexBuffer(this.roads.indices, "uint32");
      for (const { chunk } of this.visRoads) pass.drawIndexed(chunk.count, 1, chunk.firstIndex);
    }
    if (this.buildings && this.visNearBuildings.length) {
      pass.setVertexBuffer(0, this.buildings.vertices);
      pass.setIndexBuffer(this.buildings.indices, "uint32");
      let activePipe: GPURenderPipeline | null = null;
      for (const { chunk, dMin } of this.visNearBuildings) {
        const pipe = dMin < FAR_SHADER_DIST ? this.buildingPipe : this.farBuildingPipe;
        if (pipe !== activePipe) {
          pass.setPipeline(pipe);
          activePipe = pipe;
        }
        pass.drawIndexed(chunk.count, 1, chunk.firstIndex);
      }
      if (Math.max(...this.look.lamps) >= 0.01) {
        let boundLamp = false;
        for (const { chunk, dMin } of this.visNearBuildings) {
          if (dMin >= FAR_SHADER_DIST) continue;
          if (!boundLamp) {
            pass.setPipeline(this.lampPipe);
            boundLamp = true;
          }
          pass.drawIndexed(chunk.count, 1, chunk.firstIndex);
        }
      }
    }
    if (this.ruinsShown && this.ruins && this.ruins.count) {
      pass.setPipeline(this.buildingPipe);
      pass.setVertexBuffer(0, this.ruins.vertices);
      pass.setIndexBuffer(this.ruins.indices, "uint32");
      pass.drawIndexed(this.ruins.count);
    }
    for (const [pipe, g] of [[this.footPipe, this.feet], [this.figurePipe, this.figures], [this.figurePipe, this.caravanFigures]] as const) {
      if (!g.buffer || !g.vertices) continue;
      pass.setPipeline(pipe);
      pass.setVertexBuffer(0, g.buffer);
      pass.draw(g.vertices);
    }
  }

  drawAfterHiZ(pass: GPURenderPassEncoder): void {
    if (!this.origin || !this.buildings || !this.cullCount || !this.cullArgs) return;
    pass.setBindGroup(1, this.bindGroup);
    pass.setPipeline(this.farBuildingPipe);
    pass.setVertexBuffer(0, this.buildings.vertices);
    pass.setIndexBuffer(this.buildings.indices, "uint32");
    for (let i = 0; i < this.cullCount; i++) {
      pass.drawIndexedIndirect(this.cullArgs, i * 20);
    }
  }

  // Buildings and ruins cast; the roads lie flat and the figures move, so they only receive.
  drawShadow(pass: GPURenderPassEncoder, shadow?: ShadowMap): void {
    if (!this.origin || !this.axes) return;
    pass.setBindGroup(1, this.bindGroup);
    pass.setPipeline(this.shadowPipe);
    const o = this.origin;
    const { east, north, up } = this.axes;
    for (const m of [this.buildings, this.ruinsShown ? this.ruins : null]) {
      if (!m || !m.count) continue;
      pass.setVertexBuffer(0, m.vertices);
      pass.setIndexBuffer(m.indices, "uint32");
      for (const chunk of m.chunks) {
        if (shadow) {
          const wc: Vec3 = [
            o[0] + east[0] * chunk.cx + north[0] * chunk.cy + up[0] * chunk.cz,
            o[1] + east[1] * chunk.cx + north[1] * chunk.cy + up[1] * chunk.cz,
            o[2] + east[2] * chunk.cx + north[2] * chunk.cy + up[2] * chunk.cz,
          ];
          if (!shadow.covers(wc, chunk.radius)) continue;
        }
        pass.drawIndexed(chunk.count, 1, chunk.firstIndex);
      }
    }
  }

  geoPoint(lat: number, lng: number, height: number): Vec3 | null {
    return this.origin ? this.toLocal(sub(geodeticToEcef(lat, lng, height), this.origin)) : null;
  }

  // Sun direction (ECEF) in the origin's east/north/up frame.
  toLocal(v: Vec3): Vec3 {
    const a = this.axes;
    return a ? [dot(v, a.east), dot(v, a.north), dot(v, a.up)] : [0, 0, 1];
  }

  private upload(m: TownMeshData, label: string, chunks?: MeshChunk[]): Mesh | null {
    if (!m.indices.length) return null;
    const vertices = this.device.createBuffer({ label, size: m.vertices.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
    this.device.queue.writeBuffer(vertices, 0, m.vertices);
    const indices = this.device.createBuffer({ label, size: m.indices.byteLength, usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST });
    this.device.queue.writeBuffer(indices, 0, m.indices);
    const meshChunks = chunks?.length ? chunks : [wholeMeshChunk(m.vertices, m.indices.length)];
    return { vertices, indices, count: m.indices.length, chunks: meshChunks };
  }

  private free(m: Mesh | null): void {
    m?.vertices.destroy();
    m?.indices.destroy();
  }
}

function wholeMeshChunk(vertices: Float32Array, indexCount: number): MeshChunk {
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let i = 0; i < vertices.length; i += TOWN_VERTEX_FLOATS) {
    const x = vertices[i], y = vertices[i + 1], z = vertices[i + 2];
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (z > maxZ) maxZ = z;
  }
  const cx = (minX + maxX) * 0.5, cy = (minY + maxY) * 0.5, cz = (minZ + maxZ) * 0.5;
  const radius = Math.hypot(maxX - cx, maxY - cy, maxZ - cz);
  return { firstIndex: 0, count: indexCount, cx, cy, cz, radius };
}
