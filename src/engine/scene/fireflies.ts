import type { CameraView } from "../camera/camera";
import type { Drawable, Engine } from "../engine";
import { ecefToGeodetic, geodeticToEcef, type Vec3 } from "../geo/ellipsoid";
import { createShader } from "../gpu/wgsl";
import shader from "./fireflies.wgsl?raw";

const COUNT = 64;
const CELL = 14; // m, well above the flight radius of an individual insect
const CELLS_PER_DEGREE = 111320 / CELL;

function hash(x: number, y: number): number {
  let n = Math.imul(x, 0x1f123bb5) ^ Math.imul(y, 0x5f356495);
  n = Math.imul(n ^ (n >>> 16), 0x7feb352d);
  return ((n ^ (n >>> 15)) >>> 0) / 2 ** 32;
}

// Sparse, georeferenced glows above actual dry terrain, behind opaque geometry when occluded.
export class Fireflies implements Drawable {
  readonly transparent = true;
  visibility = 0;
  private x = NaN;
  private y = NaN;
  private heightVersion = -1;
  private coverVersion = -1;
  private readonly centres: { p: Vec3; seed: number }[] = [];
  private readonly data = new Float32Array(4 * (COUNT + 1));
  private readonly buffer: GPUBuffer;
  private readonly group: GPUBindGroup;
  private readonly pipeline: GPURenderPipeline;
  private count = 0;

  constructor(private readonly engine: Engine) {
    const { device, target } = engine;
    const module = createShader(device, "fireflies", shader, { COUNT });
    const layout = device.createBindGroupLayout({
      entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX, buffer: { type: "uniform" } }],
    });
    this.buffer = device.createBuffer({ label: "fireflies", size: this.data.byteLength, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.group = device.createBindGroup({ layout, entries: [{ binding: 0, resource: { buffer: this.buffer } }] });
    const glow: GPUBlendComponent = { srcFactor: "one", dstFactor: "one" };
    this.pipeline = device.createRenderPipeline({
      label: "fireflies", layout: device.createPipelineLayout({ bindGroupLayouts: [engine.frameU.layout, layout] }),
      vertex: { module, entryPoint: "vs" },
      fragment: { module, entryPoint: "fs", targets: [{ format: target.format, blend: { color: glow, alpha: { srcFactor: "zero", dstFactor: "one" } } }] },
      depthStencil: { format: target.depthFormat, depthCompare: "greater-equal", depthWriteEnabled: false },
      multisample: { count: target.sampleCount },
    });
  }

  update(view: CameraView): void {
    this.count = 0;
    if (this.visibility <= 0.005 || view.eyeAboveGround > 42) return;
    const { lat, lng } = ecefToGeodetic(view.eye);
    const y = Math.floor(lat * CELLS_PER_DEGREE);
    const lngScale = CELLS_PER_DEGREE * Math.max(0.12, Math.cos(Math.floor(lat) * Math.PI / 180));
    const x = Math.floor(lng * lngScale);
    const heightVersion = this.engine.groundVersion;
    const coverVersion = this.engine.terrain.drape.version;
    if (x !== this.x || y !== this.y || heightVersion !== this.heightVersion || coverVersion !== this.coverVersion) {
      this.x = x;
      this.y = y;
      this.heightVersion = heightVersion;
      this.coverVersion = coverVersion;
      this.centres.length = 0;
      for (let j = y - 5; j <= y + 5; j++) {
        for (let i = x - 5; i <= x + 5; i++) {
          const seed = hash(i, j);
          if (seed > 0.59) continue;
          const a = (j + 0.2 + 0.6 * hash(i + 3097, j)) / CELLS_PER_DEGREE;
          const b = (i + 0.2 + seed) / lngScale;
          const h = this.engine.groundAt(a, b);
          const water = this.engine.terrain.waterAt(a, b);
          if (h === null || water === null || water > 0.3) continue;
          this.centres.push({ p: geodeticToEcef(a, b, h + 0.8 + 1.8 * seed), seed });
        }
      }
    }
    const fade = Math.max(0, Math.min(1, (42 - view.eyeAboveGround) / 26));
    this.data[0] = fade * this.visibility;
    for (const { p, seed } of this.centres) {
      const dx = p[0] - view.eye[0], dy = p[1] - view.eye[1], dz = p[2] - view.eye[2];
      if (dx * dx + dy * dy + dz * dz >= 65 ** 2) continue;
      this.data.set([dx, dy, dz, seed], 4 * (1 + this.count++));
      if (this.count === COUNT) break;
    }
    if (this.count) this.engine.device.queue.writeBuffer(this.buffer, 0, this.data, 0, 4 * (1 + this.count));
  }

  draw(pass: GPURenderPassEncoder): void {
    if (!this.count) return;
    pass.setPipeline(this.pipeline);
    pass.setBindGroup(1, this.group);
    pass.draw(6, this.count);
  }
}
