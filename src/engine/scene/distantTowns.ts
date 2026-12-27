import type { CameraView } from "../camera/camera";
import { frustumPlanes } from "../camera/frustum";
import type { Drawable, Engine } from "../engine";
import type { HiZ } from "../frame/hiz";
import { enuAt, geodeticToEcef, type Vec3 } from "../geo/ellipsoid";
import type { RenderTarget } from "../gpu/device";
import { createShader } from "../gpu/wgsl";
import { buildDistantTownProxies, PROXY_COUNT, PROXY_VERTEX_FLOATS } from "./distantTownProxies";
import "../frame/frameUniforms";
import "../sky/atmosphere";
import distantTownsWgsl from "./distantTowns.wgsl?raw";
import distantTownsCullWgsl from "./distantTownsCull.wgsl?raw";

export const MAX_DISTANT_TOWNS = 64;
export const MAX_DISTANT_INSTANCES = 32_768; // 1 MiB raw + 1 MiB culled
const TOWN_FLOATS = 28; // 7 vec4f
const INST_FLOATS = 8; // 2 vec4f (32 bytes)

export interface DistantProxyInstance {
  x: number; // local ENU east (m)
  y: number; // local ENU north (m)
  z: number; // local ground elevation (m)
  height: number; // m
  width: number; // m
  depth: number; // m
  yaw: number; // rad
  proxy: number; // 0..7
  lit?: boolean;
}

export interface DistantTownData {
  id: string;
  lat: number;
  lng: number;
  wall: [number, number, number];
  roof: [number, number, number];
  accent: [number, number, number];
  maxDist: number;
  fade?: number; // 0..1
  instances: DistantProxyInstance[];
}

export class DistantTowns implements Drawable {
  private readonly townsData = new Float32Array(MAX_DISTANT_TOWNS * TOWN_FLOATS);
  private readonly rawInstData = new Float32Array(MAX_DISTANT_INSTANCES * INST_FLOATS);
  private readonly rawInstWords = new Uint32Array(this.rawInstData.buffer);
  private readonly townOrigins: (Vec3 | null)[] = new Array(MAX_DISTANT_TOWNS).fill(null);
  private readonly townAxes: ({ east: Vec3; north: Vec3; up: Vec3 } | null)[] = new Array(MAX_DISTANT_TOWNS).fill(null);
  private readonly townMeta: (Pick<DistantTownData, "wall" | "roof" | "accent" | "maxDist" | "fade"> | null)[] = new Array(MAX_DISTANT_TOWNS).fill(null);
  private readonly townsBuffer: GPUBuffer;
  private readonly rawBuffer: GPUBuffer;
  private readonly culledBuffer: GPUBuffer;
  private readonly countsBuffer: GPUBuffer;
  private readonly argsBuffer: GPUBuffer;
  private readonly rangesBuffer: GPUBuffer;
  private readonly cullUniform: GPUBuffer;
  private readonly cullData = new Float32Array(44);
  private readonly vertexBuffer: GPUBuffer;
  private readonly indexBuffer: GPUBuffer;
  private readonly proxyRanges: { firstIndex: number; count: number; baseInst: number; capInst: number }[];
  private readonly cullPipe: GPUComputePipeline;
  private readonly finalizePipe: GPUComputePipeline;
  private readonly renderPipe: GPURenderPipeline;
  private readonly renderGroup: GPUBindGroup;
  private readonly finalizeGroup: GPUBindGroup;
  private cullGroup: GPUBindGroup | null = null;
  private hizVersion = -1;
  private activeTowns = 0;
  private totalInstances = 0;
  private dirty = false;
  private lampLevel = 0;
  private townsDirty = false;
  private version = 0;
  private readonly lastKey = new Float64Array(23).fill(NaN);

  // Lightweight stats for statsHud.
  stats = { towns: 0, instances: 0 };

  constructor(
    private readonly device: GPUDevice,
    target: RenderTarget,
    frameLayout: GPUBindGroupLayout,
    private readonly hiz: HiZ,
  ) {
    const proxies = buildDistantTownProxies();
    const { STORAGE, VERTEX, INDEX, UNIFORM, INDIRECT, COPY_DST } = GPUBufferUsage;
    this.proxyRanges = proxies.ranges.map((r) => ({
      firstIndex: r.firstIndex,
      count: r.count,
      baseInst: 0,
      capInst: 0,
    }));

    this.vertexBuffer = device.createBuffer({ label: "distant towns verts", size: proxies.vertices.byteLength, usage: VERTEX | COPY_DST });
    device.queue.writeBuffer(this.vertexBuffer, 0, proxies.vertices);
    this.indexBuffer = device.createBuffer({ label: "distant towns idx", size: proxies.indices.byteLength, usage: INDEX | COPY_DST });
    device.queue.writeBuffer(this.indexBuffer, 0, proxies.indices);

    this.townsBuffer = device.createBuffer({ label: "distant towns headers", size: this.townsData.byteLength, usage: STORAGE | COPY_DST });
    this.rawBuffer = device.createBuffer({ label: "distant towns raw", size: this.rawInstData.byteLength, usage: STORAGE | COPY_DST });
    this.culledBuffer = device.createBuffer({ label: "distant towns culled", size: this.rawInstData.byteLength, usage: STORAGE | VERTEX });
    this.countsBuffer = device.createBuffer({ label: "distant towns counts", size: PROXY_COUNT * 4, usage: STORAGE | COPY_DST });
    this.argsBuffer = device.createBuffer({ label: "distant towns args", size: PROXY_COUNT * 20, usage: STORAGE | INDIRECT | COPY_DST });
    this.rangesBuffer = device.createBuffer({ label: "distant towns ranges", size: PROXY_COUNT * 16, usage: STORAGE | COPY_DST });
    this.cullUniform = device.createBuffer({ label: "distant towns cull", size: this.cullData.byteLength, usage: UNIFORM | COPY_DST });

    this.uploadProxyRanges();

    const cullModule = createShader(device, "distant towns cull", distantTownsCullWgsl);
    const renderModule = createShader(device, "distant towns", distantTownsWgsl);
    this.cullPipe = device.createComputePipeline({ label: "distant towns cull", layout: "auto", compute: { module: cullModule, entryPoint: "cull" } });
    this.finalizePipe = device.createComputePipeline({ label: "distant towns finalize", layout: "auto", compute: { module: cullModule, entryPoint: "finalize" } });
    this.finalizeGroup = device.createBindGroup({
      layout: this.finalizePipe.getBindGroupLayout(0),
      entries: [
        { binding: 4, resource: { buffer: this.countsBuffer } },
        { binding: 5, resource: { buffer: this.argsBuffer } },
        { binding: 6, resource: { buffer: this.rangesBuffer } },
      ],
    });

    const renderTownLayout = device.createBindGroupLayout({
      label: "distant towns render",
      entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX, buffer: { type: "read-only-storage" } }],
    });
    this.renderGroup = device.createBindGroup({
      layout: renderTownLayout,
      entries: [{ binding: 0, resource: { buffer: this.townsBuffer } }],
    });
    this.renderPipe = device.createRenderPipeline({
      label: "distant towns",
      layout: device.createPipelineLayout({ bindGroupLayouts: [frameLayout, renderTownLayout] }),
      vertex: {
        module: renderModule,
        entryPoint: "vs",
        buffers: [
          {
            arrayStride: PROXY_VERTEX_FLOATS * 4,
            attributes: [
              { shaderLocation: 0, offset: 0, format: "float32x3" },
              { shaderLocation: 1, offset: 12, format: "float32x3" },
              { shaderLocation: 2, offset: 24, format: "float32" },
            ],
          },
          {
            arrayStride: INST_FLOATS * 4,
            stepMode: "instance",
            attributes: [
              { shaderLocation: 3, offset: 0, format: "float32x4" },
              { shaderLocation: 4, offset: 16, format: "float32x4" },
            ],
          },
        ],
      },
      fragment: { module: renderModule, entryPoint: "fs", targets: [{ format: target.format }] },
      primitive: { topology: "triangle-list", cullMode: "back" },
      depthStencil: { format: target.depthFormat, depthWriteEnabled: true, depthCompare: "greater-equal" },
      multisample: { count: target.sampleCount },
    });
  }

  private uploadProxyRanges(): void {
    const rData = new Uint32Array(PROXY_COUNT * 4);
    const aData = new Uint32Array(PROXY_COUNT * 5);
    this.proxyRanges.forEach((r, i) => {
      rData.set([r.firstIndex, r.count, r.baseInst, r.capInst], i * 4);
      aData.set([r.count, 0, r.firstIndex, 0, 0], i * 5);
    });
    this.device.queue.writeBuffer(this.rangesBuffer, 0, rData);
    this.device.queue.writeBuffer(this.argsBuffer, 0, aData);
  }

  setLampLevel(level: number): void {
    const clamped = Math.max(0, Math.min(1, level));
    if (Math.abs(clamped - this.lampLevel) < 1e-4) return;
    this.lampLevel = clamped;
    this.townsDirty = true;
  }

  setTowns(list: readonly DistantTownData[]): void {
    const count = Math.min(list.length, MAX_DISTANT_TOWNS);
    const perProxy = new Uint32Array(PROXY_COUNT);
    let instCursor = 0;
    for (let t = 0; t < MAX_DISTANT_TOWNS; t++) {
      if (t >= count) {
        this.townOrigins[t] = null;
        this.townAxes[t] = null;
        this.townMeta[t] = null;
        continue;
      }
      const town = list[t];
      this.townOrigins[t] = geodeticToEcef(town.lat, town.lng, 0);
      this.townAxes[t] = enuAt(town.lat, town.lng);
      this.townMeta[t] = {
        wall: town.wall,
        roof: town.roof,
        accent: town.accent,
        maxDist: town.maxDist,
        fade: town.fade ?? 1,
      };
      for (const inst of town.instances) {
        if (instCursor >= MAX_DISTANT_INSTANCES) break;
        const p = inst.proxy & 0x7;
        perProxy[p]++;
        const o = instCursor * INST_FLOATS;
        this.rawInstData[o] = inst.x;
        this.rawInstData[o + 1] = inst.y;
        this.rawInstData[o + 2] = inst.z;
        this.rawInstData[o + 3] = inst.height;
        this.rawInstData[o + 4] = inst.width;
        this.rawInstData[o + 5] = inst.depth;
        this.rawInstData[o + 6] = inst.yaw;
        this.rawInstWords[o + 7] = (t & 0xff) | (p << 8) | ((inst.lit ? 1 : 0) << 16);
        instCursor++;
      }
    }

    // Dynamic contiguous per-proxy slices prevent unused proxy types from starving busy ones.
    let base = 0;
    for (let p = 0; p < PROXY_COUNT; p++) {
      this.proxyRanges[p].baseInst = base;
      this.proxyRanges[p].capInst = perProxy[p];
      base += perProxy[p];
    }
    this.uploadProxyRanges();

    this.activeTowns = count;
    this.totalInstances = instCursor;
    this.stats = { towns: count, instances: instCursor };
    if (instCursor > 0) {
      this.device.queue.writeBuffer(this.rawBuffer, 0, this.rawInstData, 0, instCursor * INST_FLOATS);
    }
    this.version++;
    this.townsDirty = true;
    this.lastKey[0] = NaN;
  }

  private writeTownHeaders(eye: Vec3): void {
    for (let t = 0; t < MAX_DISTANT_TOWNS; t++) {
      const origin = this.townOrigins[t];
      const axes = this.townAxes[t];
      const meta = this.townMeta[t];
      const o = t * TOWN_FLOATS;
      if (!origin || !axes || !meta) {
        this.townsData[o + 3] = 0;
        continue;
      }
      this.townsData.set([origin[0] - eye[0], origin[1] - eye[1], origin[2] - eye[2], 1], o);
      this.townsData.set([...axes.east, 0], o + 4);
      this.townsData.set([...axes.north, 0], o + 8);
      this.townsData.set([...axes.up, 0], o + 12);
      this.townsData.set([...meta.wall, meta.fade ?? 1], o + 16);
      this.townsData.set([...meta.roof, meta.maxDist], o + 20);
      this.townsData.set([...meta.accent, this.lampLevel], o + 24);
    }
    this.device.queue.writeBuffer(this.townsBuffer, 0, this.townsData);
  }

  update(view: CameraView, engine: Engine): void {
    if (!this.activeTowns || !this.totalInstances) {
      this.dirty = false;
      this.lastKey[0] = NaN;
      return;
    }
    const key = [
      ...view.eye,
      ...view.viewProj,
      view.viewportH,
      engine.terrain.depthVersion,
      this.hiz.version,
      this.version,
    ];
    const changed = key.some((v, i) => v !== this.lastKey[i]);
    if (!changed) {
      if (this.townsDirty) {
        this.townsDirty = false;
        this.writeTownHeaders(view.eye);
      }
      return;
    }
    this.lastKey.set(key);
    this.townsDirty = false;
    this.writeTownHeaders(view.eye);

    const planes = frustumPlanes(view);
    this.cullData.set(view.viewProj, 0);
    for (let k = 0; k < 5; k++) this.cullData.set(planes[k], 16 + k * 4);
    const hz = this.hiz.texture;
    this.cullData.set([view.near, view.tanHalfY * view.aspect, view.tanHalfY, hz ? this.hiz.levels : 0], 36);
    this.cullData.set([hz?.width ?? 1, hz?.height ?? 1, this.totalInstances, PROXY_COUNT], 40);
    this.device.queue.writeBuffer(this.cullUniform, 0, this.cullData);
    this.dirty = true;
  }

  wantsHiZ(): boolean {
    return this.dirty && this.totalInstances > 0;
  }

  compute(encoder: GPUCommandEncoder): void {
    if (!this.dirty || !this.totalInstances || !this.hiz.texture) return;
    this.dirty = false;
    if (this.hiz.version !== this.hizVersion) {
      this.hizVersion = this.hiz.version;
      this.cullGroup = null;
    }
    const group = (this.cullGroup ??= this.device.createBindGroup({
      layout: this.cullPipe.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.cullUniform } },
        { binding: 1, resource: { buffer: this.townsBuffer } },
        { binding: 2, resource: { buffer: this.rawBuffer } },
        { binding: 3, resource: { buffer: this.culledBuffer } },
        { binding: 4, resource: { buffer: this.countsBuffer } },
        { binding: 6, resource: { buffer: this.rangesBuffer } },
        { binding: 7, resource: this.hiz.texture.createView() },
      ],
    }));
    encoder.clearBuffer(this.countsBuffer);
    const pass = encoder.beginComputePass({ label: "distant towns cull" });
    pass.setPipeline(this.cullPipe);
    pass.setBindGroup(0, group);
    pass.dispatchWorkgroups(Math.ceil(this.totalInstances / 64));
    pass.setPipeline(this.finalizePipe);
    pass.setBindGroup(0, this.finalizeGroup);
    pass.dispatchWorkgroups(1);
    pass.end();
  }

  draw(pass: GPURenderPassEncoder): void {
    if (!this.activeTowns || !this.totalInstances) return;
    pass.setPipeline(this.renderPipe);
    pass.setBindGroup(1, this.renderGroup);
    pass.setVertexBuffer(0, this.vertexBuffer);
    pass.setIndexBuffer(this.indexBuffer, "uint32");
    for (let p = 0; p < PROXY_COUNT; p++) {
      const r = this.proxyRanges[p];
      if (!r.capInst) continue;
      pass.setVertexBuffer(1, this.culledBuffer, r.baseInst * INST_FLOATS * 4, r.capInst * INST_FLOATS * 4);
      pass.drawIndexedIndirect(this.argsBuffer, p * 20);
    }
  }
}
