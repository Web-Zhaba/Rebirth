import type { CameraView } from "../camera/camera";
import type { Drawable, Engine } from "../engine";
import { MAX_EMITTERS, particleBudget } from "./incidentBatch";
import type { Enu, Vec3 } from "../geo/ellipsoid";
import { createShader } from "../gpu/wgsl";
import { BOLT_SEGMENTS, boltSegments } from "./bolt";
import shader from "./incident.wgsl?raw";

export interface IncidentLook {
  origin: Vec3;
  axes: Enu;
  distance: number; // scratch key for back-to-front smoke
  height: number;
  radius: number; // crown radius / height
  crown: number; // crown centre / height, negative for a roof
  time: number;
  flash: number;
  heat: number;
  windX: number;
  windY: number;
  burning: boolean;
  age: number;
  seed: number;
}

// One fixed-size uniform and one draw for all particle emitters. Even at peak density
// the only additional pipeline needed is the lightning channel during a brief strike.
export class Incident implements Drawable {
  readonly transparent = true;
  readonly looks: IncidentLook[] = [];
  low = false;
  smoke = true;
  sparks = true;
  private uniform: GPUBuffer;
  private data = new Float32Array(4 + MAX_EMITTERS * 24);
  private header = new Uint32Array(this.data.buffer, 0, 4);
  private sorted: IncidentLook[] = [];

  private group: GPUBindGroup;
  private bolt: GPURenderPipeline;
  private particles: GPURenderPipeline;
  private segments: GPUBuffer;
  private seed = NaN;
  private instances = 0;
  private flashing = false;

  constructor(engine: Engine) {
    const { device, target } = engine;
    const bindings = device.createBindGroupLayout({
      label: "incident",
      entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: "uniform" } }],
    });
    this.uniform = device.createBuffer({ label: "incident", size: this.data.byteLength, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.segments = device.createBuffer({ label: "lightning", size: BOLT_SEGMENTS * 32, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
    this.group = device.createBindGroup({ layout: bindings, entries: [{ binding: 0, resource: { buffer: this.uniform } }] });
    const module = createShader(device, "incident", shader, { MAX_EMITTERS });
    const layout = device.createPipelineLayout({ bindGroupLayouts: [engine.frameU.layout, bindings] });
    const blend: GPUBlendComponent = { srcFactor: "one", dstFactor: "one-minus-src-alpha" };
    const make = (name: string, buffers: GPUVertexBufferLayout[]) => device.createRenderPipeline({
      label: name, layout,
      vertex: { module, entryPoint: name + "Vs", buffers },
      fragment: { module, entryPoint: name + "Fs", targets: [{ format: target.format, blend: { color: blend, alpha: blend } }] },
      depthStencil: { format: target.depthFormat, depthCompare: "greater-equal", depthWriteEnabled: false },
      multisample: { count: target.sampleCount },
    });
    this.particles = make("particle", []);
    this.bolt = make("bolt", [{
      arrayStride: 32, stepMode: "instance", attributes: [
        { shaderLocation: 0, format: "float32x4", offset: 0 },
        { shaderLocation: 1, format: "float32x4", offset: 16 },
      ],
    }]);
  }

  update(view: CameraView, engine: Engine): void {
    this.instances = 0;
    this.flashing = false;
    const eye = view.eye;
    let count = 0;
    // Back to front for smoke. The sorted scratch space is reused, and an emitter
    // stays in its own local frame when the camera or the fire line moves.
    for (let n = 0; n < this.looks.length && count < MAX_EMITTERS; n++) {
      const l = this.looks[n];
      if (!l.flash && !l.heat) continue;
      const x = l.origin[0] - eye[0], y = l.origin[1] - eye[1], z = l.origin[2] - eye[2];
      const d = Math.sqrt(x * x + y * y + z * z);
      if (d >= (l.flash ? 18000 : 5000)) continue;
      const depth = x * view.forward[0] + y * view.forward[1] + z * view.forward[2];
      // Conservative plume bounds include gusts and roof height.
      const pad = 85 + l.height;
      if (!l.flash && (depth < -pad ||
        Math.abs(x * view.right[0] + y * view.right[1] + z * view.right[2]) > (depth + pad) * view.tanHalfY * view.aspect + pad ||
        Math.abs(x * view.up[0] + y * view.up[1] + z * view.up[2]) > (depth + pad) * view.tanHalfY + pad)) continue;
      l.distance = d;
      this.sorted[count++] = l;
    }
    if (!count) return;
    this.sorted.length = count;
    this.sorted.sort((a, b) => b.distance - a.distance);
    const { curls, flames, stride } = particleBudget(count, this.sorted[count - 1].distance, this.low, this.smoke, this.sparks);
    const data = this.data;
    this.header[0] = stride;
    this.header[1] = curls;
    this.header[2] = flames;
    this.instances = count * stride;
    for (let n = 0; n < count; n++) {
      const l = this.sorted[n];
      if (l.flash) {
        this.flashing = true;
        this.header[3] = n;
        if (this.seed !== l.seed) {
          this.seed = l.seed;
          engine.device.queue.writeBuffer(this.segments, 0, boltSegments(l.seed));
        }
      }
      const at = 4 + n * 24;
      const a = l.axes;
      for (let i = 0; i < 3; i++) data[at + i] = l.origin[i] - eye[i];
      data[at + 3] = l.height;
      data.set(a.east, at + 4);
      data[at + 7] = l.time;
      data.set(a.north, at + 8);
      data[at + 11] = l.flash;
      data.set(a.up, at + 12);
      data[at + 15] = l.heat;
      data[at + 16] = l.windX;
      data[at + 17] = l.windY;
      data[at + 18] = 2 * view.tanHalfY / view.viewportH;
      data[at + 19] = l.radius;
      data[at + 20] = Number(l.burning);
      data[at + 21] = Math.min(1, Math.max(0, (5000 - l.distance) / 2200));
      data[at + 22] = l.age;
      data[at + 23] = l.crown;
    }
    engine.device.queue.writeBuffer(this.uniform, 0, data, 0, 4 + count * 24);
  }

  draw(pass: GPURenderPassEncoder): void {
    if (!this.instances) return;
    pass.setBindGroup(1, this.group);
    pass.setPipeline(this.particles);
    pass.draw(6, this.instances);
    if (this.flashing) {
      pass.setPipeline(this.bolt);
      pass.setVertexBuffer(0, this.segments);
      pass.draw(6, BOLT_SEGMENTS);
    }
  }
}
