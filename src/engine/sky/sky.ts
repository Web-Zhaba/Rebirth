import { motionOn, motionTime } from "../../map/graphicsSettings";
import type { RenderTarget } from "../gpu/device";
import type { Vec3 } from "../geo/ellipsoid";
import "../frame/frameUniforms";
import { createShader, registerWgsl } from "../gpu/wgsl";
import { meteorAt } from "./meteor";
import { moonAt, type CelestialFrame } from "./astronomy";
import "./atmosphere";
import celestialWgsl from "./celestial.wgsl?raw";
import moonUrl from "./moon-nasa.jpg?url";
import starUrl from "./stars.pack?url";
import skyWgsl from "./sky.wgsl?raw";

registerWgsl("celestial", celestialWgsl);

const UNIFORM_BYTES = 11 * 16;
const STAR_GRID = 48;
const STAR_HEADS = STAR_GRID * STAR_GRID * 6 + 1;
const FALLBACK_RADIUS = 0.00465;

// Validate the offsets and IDs once, before the fragment shader uses them as loop bounds.
export function readStarPack(data: ArrayBuffer): { indexSize: number; catalogueSize: number } {
  const view = new DataView(data);
  if (data.byteLength < 8 || view.getUint32(0, true) !== STAR_GRID) throw new Error("Invalid star pack");
  const indexSize = view.getUint32(4, true);
  const catalogueSize = data.byteLength - 8 - indexSize;
  if (indexSize % 4 !== 0 || indexSize < STAR_HEADS * 4 || catalogueSize <= 0 || catalogueSize % 16 !== 0) {
    throw new Error("Invalid star pack");
  }
  const indexEnd = indexSize / 4;
  const word = (i: number) => view.getUint32(8 + i * 4, true);
  if (word(0) !== STAR_HEADS || word(STAR_HEADS - 1) !== indexEnd) throw new Error("Invalid star bin bounds");
  for (let i = 1, prev = STAR_HEADS; i < STAR_HEADS; i++) {
    const next = word(i);
    if (next < prev || next > indexEnd) throw new Error("Invalid star bin order");
    prev = next;
  }
  const starCount = catalogueSize / 16;
  for (let i = STAR_HEADS; i < indexEnd; i++) {
    if (word(i) >= starCount) throw new Error("Invalid star ID");
  }
  return { indexSize, catalogueSize };
}

// Sky and space behind the terrain: one fullscreen triangle, depth-tested against the cleared far value so only
// pixels the terrain left empty pay for the ray march. The sky's assets are isolated from the other passes.
export class Sky {
  private pipeline: GPURenderPipeline;
  private layout: GPUBindGroupLayout;
  private bindings: GPUBindGroup;
  private uniforms: GPUBuffer;
  private data = new Float32Array(UNIFORM_BYTES / 4);
  private bins: GPUBuffer;
  private catalogue: GPUBuffer;
  private moon: GPUTexture;
  private sampler: GPUSampler;
  private starsReady = false;
  private moonReady = false;
  private readonly reducedMotion = typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : null;

  constructor(private readonly device: GPUDevice, target: RenderTarget, frameLayout: GPUBindGroupLayout) {
    this.layout = device.createBindGroupLayout({
      label: "celestial assets",
      entries: [
        { binding: 0, visibility: GPUShaderStage.FRAGMENT, buffer: { type: "uniform" } },
        { binding: 1, visibility: GPUShaderStage.FRAGMENT, buffer: { type: "read-only-storage" } },
        { binding: 2, visibility: GPUShaderStage.FRAGMENT, buffer: { type: "read-only-storage" } },
        { binding: 3, visibility: GPUShaderStage.FRAGMENT, texture: {} },
        { binding: 4, visibility: GPUShaderStage.FRAGMENT, sampler: {} },
      ],
    });
    this.uniforms = device.createBuffer({ label: "celestial frame", size: UNIFORM_BYTES, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.bins = device.createBuffer({ label: "empty star bins", size: 4, usage: GPUBufferUsage.STORAGE });
    this.catalogue = device.createBuffer({ label: "empty star catalogue", size: 16, usage: GPUBufferUsage.STORAGE });
    this.moon = device.createTexture({ label: "empty lunar albedo", size: [1, 1], format: "rgba8unorm-srgb", usage: GPUTextureUsage.TEXTURE_BINDING });
    this.sampler = device.createSampler({ addressModeU: "repeat", magFilter: "linear", minFilter: "linear" });
    this.bindings = this.bind();
    const module = createShader(device, "sky", skyWgsl);
    this.pipeline = device.createRenderPipeline({
      label: "sky",
      layout: device.createPipelineLayout({ bindGroupLayouts: [frameLayout, this.layout] }),
      vertex: { module, entryPoint: "vs" },
      fragment: { module, entryPoint: "fs", targets: [{ format: target.format }] },
      primitive: { topology: "triangle-list" },
      depthStencil: { format: target.depthFormat, depthWriteEnabled: false, depthCompare: "greater-equal" },
      multisample: { count: target.sampleCount },
    });
    void this.loadStars().catch((e) => console.warn("[engine] star catalogue unavailable:", e));
    void this.loadMoon().catch((e) => console.warn("[engine] lunar texture unavailable:", e));
  }

  private bind(): GPUBindGroup {
    return this.device.createBindGroup({
      layout: this.layout,
      entries: [
        { binding: 0, resource: { buffer: this.uniforms } },
        { binding: 1, resource: { buffer: this.bins } },
        { binding: 2, resource: { buffer: this.catalogue } },
        { binding: 3, resource: this.moon.createView() },
        { binding: 4, resource: this.sampler },
      ],
    });
  }

  private async loadStars(): Promise<void> {
    const response = await fetch(starUrl);
    if (!response.ok) throw new Error(String(response.status));
    const data = await response.arrayBuffer();
    const { indexSize, catalogueSize } = readStarPack(data);
    const buffer = (label: string, start: number, size: number): GPUBuffer => {
      const buf = this.device.createBuffer({ label, size, usage: GPUBufferUsage.STORAGE, mappedAtCreation: true });
      new Uint8Array(buf.getMappedRange()).set(new Uint8Array(data, start, size));
      buf.unmap();
      return buf;
    };
    const [oldBins, oldCatalogue] = [this.bins, this.catalogue];
    this.bins = buffer("star bins", 8, indexSize);
    this.catalogue = buffer("star catalogue", 8 + indexSize, catalogueSize);
    this.bindings = this.bind();
    this.starsReady = true;
    oldBins.destroy();
    oldCatalogue.destroy();
  }

  private async loadMoon(): Promise<void> {
    const response = await fetch(moonUrl);
    if (!response.ok) throw new Error(String(response.status));
    const bitmap = await createImageBitmap(await response.blob());
    try {
      const size: GPUExtent3DDict = { width: bitmap.width, height: bitmap.height };
      const texture = this.device.createTexture({
        label: "lunar albedo",
        size,
        format: "rgba8unorm-srgb",
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT,
      });
      this.device.queue.copyExternalImageToTexture({ source: bitmap }, { texture }, size);
      const old = this.moon;
      this.moon = texture;
      this.bindings = this.bind();
      this.moonReady = true;
      old.destroy();
    } finally {
      bitmap.close();
    }
  }

  write(eye: Vec3, frame?: CelestialFrame): void {
    const d = this.data;
    const eq = frame?.eqToEarth;
    if (eq) {
      d.set(eq[0], 0);
      d.set(eq[1], 4);
      d.set(eq[2], 8);
    } else {
      d.set([1, 0, 0], 0);
      d.set([0, 1, 0], 4);
      d.set([0, 0, 1], 8);
    }
    d[15] = 0;
    if (frame) {
      const moon = moonAt(frame, eye);
      d.set(moon.direction, 12);
      d[15] = moon.radius;
      d.set(frame.moonAxes[0], 16);
      d.set(frame.moonAxes[1], 20);
      d.set(frame.moonAxes[2], 24);
      d.set(frame.moonLight, 28);
      d[31] = moon.fraction;
    }
    d[32] = frame?.sunRadius ?? FALLBACK_RADIUS;
    d[33] = this.starsReady ? 1 : 0;
    d[34] = this.moonReady ? 1 : 0;
    d[39] = 0;
    if (frame && motionOn.peek() && !this.reducedMotion?.matches) {
      const meteor = meteorAt(motionTime(), eye);
      if (meteor) {
        d.set(meteor.head, 36);
        d[39] = meteor.opacity;
        d.set(meteor.back, 40);
        d[43] = meteor.tail;
      }
    }
    this.device.queue.writeBuffer(this.uniforms, 0, d);
  }

  draw(pass: GPURenderPassEncoder): void {
    pass.setPipeline(this.pipeline);
    pass.setBindGroup(1, this.bindings);
    pass.draw(3);
  }
}
