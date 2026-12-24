import type { CameraView } from "../camera/camera";
import type { Drawable, Engine } from "../engine";
import { enuAt, geodeticToEcef, type Vec3 } from "../geo/ellipsoid";
import { createShader } from "../gpu/wgsl";
import shader from "./bucketSpray.wgsl?raw";

const LIMIT = 24;
const STRIDE = 16;

// Camera-relative centres stay in double precision until update. Each throw
// sends only the source and local basis. The GPU integrates the whole fan.
export class BucketSpray implements Drawable {
  readonly transparent = true;
  private readonly centres = Array.from({ length: LIMIT }, (): Vec3 => [0, 0, 0]);
  private readonly data = new Float32Array(LIMIT * STRIDE);
  private readonly buffer: GPUBuffer;
  private readonly group: GPUBindGroup;
  private readonly pipeline: GPURenderPipeline;
  count = 0;
  private instances = 0;

  constructor(engine: Engine) {
    const { device, target } = engine;
    const module = createShader(device, "bucket spray", shader, { LIMIT });
    const layout = device.createBindGroupLayout({
      entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX, buffer: { type: "uniform" } }],
    });
    this.buffer = device.createBuffer({ label: "bucket spray", size: this.data.byteLength, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.group = device.createBindGroup({ layout, entries: [{ binding: 0, resource: { buffer: this.buffer } }] });
    const blend: GPUBlendComponent = { srcFactor: "one", dstFactor: "one-minus-src-alpha" };
    this.pipeline = device.createRenderPipeline({
      label: "bucket spray", layout: device.createPipelineLayout({ bindGroupLayouts: [engine.frameU.layout, layout] }),
      vertex: { module, entryPoint: "vs" },
      fragment: { module, entryPoint: "fs", targets: [{ format: target.format, blend: { color: blend, alpha: blend } }] },
      depthStencil: { format: target.depthFormat, depthCompare: "greater-equal", depthWriteEnabled: false },
      multisample: { count: target.sampleCount },
    });
  }

  add(lat: number, lng: number, z: number, dx: number, dy: number, progress: number, reach: number, rise: number, seed: number) {
    if (this.count === LIMIT) return;
    const i = this.count++;
    const offset = i * STRIDE;
    const { east, north, up } = enuAt(lat, lng);
    geodeticToEcef(lat, lng, z, this.centres[i]);
    for (let k = 0; k < 3; k++) {
      this.data[offset + 4 + k] = east[k] * dx + north[k] * dy;
      this.data[offset + 8 + k] = north[k] * dx - east[k] * dy;
      this.data[offset + 12 + k] = up[k];
    }
    this.data[offset + 3] = progress;
    this.data[offset + 7] = reach;
    this.data[offset + 11] = rise;
    this.data[offset + 15] = seed % 997;
  }

  update(view: CameraView, engine: Engine) {
    this.instances = this.count * 48;
    if (!this.instances) return;
    for (let i = 0; i < this.count; i++) {
      for (let k = 0; k < 3; k++) this.data[i * STRIDE + k] = this.centres[i][k] - view.eye[k];
    }
    engine.device.queue.writeBuffer(this.buffer, 0, this.data, 0, this.count * STRIDE);
  }

  draw(pass: GPURenderPassEncoder) {
    if (!this.instances) return;
    pass.setPipeline(this.pipeline);
    pass.setBindGroup(1, this.group);
    pass.draw(6, this.instances);
  }
}
