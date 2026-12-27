import type { CameraView } from "../camera/camera";
import type { Drawable } from "../engine";
import type { Vec3 } from "../geo/ellipsoid";
import type { RenderTarget } from "../gpu/device";
import { createShader } from "../gpu/wgsl";
import "../frame/frameUniforms";
import precipWgsl from "./precip.wgsl?raw";
import { cellPhase, precipCounts, PRECIP_SPANS } from "./precipBands";

// Analytic particles in fixed, repeating world fields, rendered camera-relative for precision.
export interface PrecipAnchor {
  east: Vec3;
  north: Vec3;
  up: Vec3;
  eye: Vec3; // eye in the stable east/north/up frame, metres
}

export interface PrecipLook {
  anchor: PrecipAnchor;
  count: number; // particles
  snow: boolean;
  dust?: boolean;
  hail?: boolean;
  opacity: number; // 0..1
  drift: [east: number, north: number]; // horizontal drift per metre of fall
  colour: [number, number, number]; // display space
  time: number; // s
}

export const PRECIP_MAX = 6000;
export const RAIN_MAX = 12000;

export class Precip implements Drawable {
  readonly transparent = true;
  look: PrecipLook | null = null;
  private bands: { buffer: GPUBuffer; group: GPUBindGroup; count: number }[];
  private pipe: GPURenderPipeline;
  private lastTime: number | undefined;
  private driftEast = 0;
  private driftNorth = 0;
  private data = new Float32Array(28);

  constructor(
    private readonly device: GPUDevice,
    target: RenderTarget,
    frameLayout: GPUBindGroupLayout,
  ) {
    const layout = device.createBindGroupLayout({
      label: "precip",
      entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: "uniform" } }],
    });
    this.bands = PRECIP_SPANS.map((_, i) => {
      const buffer = device.createBuffer({ label: `precip band ${i}`, size: this.data.byteLength, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
      const group = device.createBindGroup({ layout, entries: [{ binding: 0, resource: { buffer } }] });
      return { buffer, group, count: 0 };
    });
    const module = createShader(device, "precip", precipWgsl);
    const premul: GPUBlendState = {
      color: { srcFactor: "one", dstFactor: "one-minus-src-alpha" },
      alpha: { srcFactor: "one", dstFactor: "one-minus-src-alpha" },
    };
    this.pipe = device.createRenderPipeline({
      label: "precip",
      layout: device.createPipelineLayout({ bindGroupLayouts: [frameLayout, layout] }),
      vertex: { module, entryPoint: "vs" },
      fragment: { module, entryPoint: "fs", targets: [{ format: target.format, blend: premul }] },
      primitive: { topology: "triangle-strip" },
      depthStencil: { format: target.depthFormat, depthWriteEnabled: false, depthCompare: "greater-equal" },
      multisample: { count: target.sampleCount },
    });
  }

  update(_view: CameraView): void {
    const l = this.look;
    if (!l) {
      this.lastTime = undefined;
      return;
    }
    const { east, north, up, eye } = l.anchor;
    // Integrating wind makes a change of gust move particles forward, never teleport them.
    const dt = this.lastTime === undefined ? 0 : Math.min(0.25, Math.max(0, l.time - this.lastTime));
    this.driftEast += l.drift[0] * dt;
    this.driftNorth += l.drift[1] * dt;
    this.lastTime = l.time;
    const counts = precipCounts(Math.min(l.snow || l.dust ? PRECIP_MAX : RAIN_MAX, l.count));
    this.bands.forEach((band, i) => {
      band.count = counts[i];
      if (!band.count) return;
      const span = PRECIP_SPANS[i];
      this.data.set([
        ...east, 0, ...north, 0, ...up, 0,
        span, l.time, l.hail ? 3 : l.dust ? 2 : l.snow ? 1 : 0, l.opacity,
        ...l.drift, this.driftEast / span, this.driftNorth / span,
        ...l.colour, 1,
        cellPhase(eye[0], span), cellPhase(eye[1], span), cellPhase(eye[2], span), i,
      ]);
      this.device.queue.writeBuffer(band.buffer, 0, this.data);
    });
  }

  draw(pass: GPURenderPassEncoder): void {
    const l = this.look;
    if (!l || l.count < 1 || l.opacity <= 0) return;
    pass.setPipeline(this.pipe);
    for (const band of this.bands) {
      if (!band.count) continue;
      pass.setBindGroup(1, band.group);
      pass.draw(4, band.count);
    }
  }
}
