import type { CameraView } from "../camera/camera";
import type { Drawable, Engine } from "../engine";
import { dot, enuAt, geodeticToEcef, type Vec3 } from "../geo/ellipsoid";
import type { RenderTarget } from "../gpu/device";
import { createShader } from "../gpu/wgsl";
import "../frame/frameUniforms";
import fieldsWgsl from "./fields.wgsl?raw";

// The town's farm fields (port of the old three.js field layer + 3D swaying crops): one ground mesh of every field
// draped on the terrain in the town origin's east/north/up frame, plus instanced 3D crop clumps (standing wheat/rye
// stalks and wild fallow grass). The game builds both meshes, rewrites the farms' work into them and sets `look` every
// frame (view/engine/fields.ts); null draws nothing.

// Ground vertex: east, north, up (m), field's own metres (2), furrow direction (2), worked / hash / extent along
// furrows (4), metres to edge, share sown and share harvested.
export const FIELD_VERTEX_FLOATS = 14;
export const FIELD_WORK_OFFSET = 12;

// Crop instance: origin-frame xyz + spacing scale (4), furrow direction xy + share sown + share harvested (4),
// worked + field hash + normalized uh + clump seed (4).
export const FIELD_CROP_FLOATS = 12;
export const FIELD_CROP_WORK_OFFSET = 6;

export interface FieldsLook {
  light: Vec3; // in the origin's frame
  sunStrength: number;
  daylight: number;
  day: number; // day of the year, with its fraction
  cropFar: number; // m: 3D crops fade out towards here
  far: number; // m: field ground fades out towards here
}

// Two-layer mipmapped alpha-tested crop atlas:
// 0 = standing grain stalks with nodding ears, 1 = wild fallow grass/herb clump.
function cropAtlas(device: GPUDevice): GPUTexture {
  const size = 64;
  const mips = 5;
  const texture = device.createTexture({
    label: "field crops atlas",
    size: [size, size, 2],
    mipLevelCount: mips,
    format: "rgba8unorm",
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
  });
  const stalks = [
    { x0: 14, cx: 10, x1: 6, y1: 18, w: 2.1, ear: true, tip: "#d8d8d8" },
    { x0: 21, cx: 19, x1: 15, y1: 11, w: 2.3, ear: true, tip: "#f2f2f2" },
    { x0: 27, cx: 26, x1: 23, y1: 6, w: 2.4, ear: true, tip: "#ffffff" },
    { x0: 32, cx: 33, x1: 31, y1: 4, w: 2.5, ear: true, tip: "#ffffff" },
    { x0: 37, cx: 39, x1: 41, y1: 8, w: 2.4, ear: true, tip: "#f4f4f4" },
    { x0: 42, cx: 46, x1: 50, y1: 13, w: 2.3, ear: true, tip: "#ededed" },
    { x0: 47, cx: 52, x1: 58, y1: 21, w: 2.0, ear: true, tip: "#d4d4d4" },
    { x0: 24, cx: 21, x1: 12, y1: 31, w: 1.8, ear: false, tip: "#c4c4c4" },
    { x0: 39, cx: 44, x1: 52, y1: 33, w: 1.8, ear: false, tip: "#c8c8c8" },
  ];
  const fallow = [
    ["M21 63 Q17 48 3 41 Q17 39 29 63 Z", "#bebebe"],
    ["M26 63 Q23 39 11 22 Q25 27 33 63 Z", "#dcdcdc"],
    ["M30 63 Q31 28 21 8 Q37 21 38 63 Z", "#f5f5f5"],
    ["M34 63 Q37 26 42 5 Q44 26 40 63 Z", "#ffffff"],
    ["M38 63 Q43 34 57 18 Q48 37 44 63 Z", "#e3e3e3"],
    ["M42 63 Q49 46 61 39 Q51 50 47 63 Z", "#cccccc"],
    ["M24 63 Q28 42 30 19 Q36 39 34 63 Z", "#eaeaea"],
  ] as const;

  for (let level = 0; level < mips; level++) {
    const side = size >> level;
    const ctx = new OffscreenCanvas(side, side).getContext("2d")!;
    ctx.scale(side / size, side / size);

    // Layer 0: cereal stalks and grain ears
    ctx.clearRect(0, 0, size, size);
    for (const s of stalks) {
      const grad = ctx.createLinearGradient(0, 64, 0, 4);
      grad.addColorStop(0, "#555555");
      grad.addColorStop(1, s.tip);
      ctx.strokeStyle = grad;
      ctx.fillStyle = grad;
      ctx.lineWidth = s.w;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(s.x0, 63);
      ctx.quadraticCurveTo(s.cx, (63 + s.y1) * 0.5, s.x1, s.y1);
      ctx.stroke();
      if (s.ear) {
        const ang = Math.atan2(s.y1 - 63, s.x1 - s.cx) + Math.PI / 2;
        ctx.save();
        ctx.translate(s.x1, s.y1 + 2.5);
        ctx.rotate(ang * 0.35);
        ctx.beginPath();
        ctx.ellipse(0, 0, 2.2, 6.2, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }
    const img0 = ctx.getImageData(0, 0, side, side);
    for (let i = 0; i < img0.data.length; i += 4) if (!img0.data[i + 3]) img0.data[i] = img0.data[i + 1] = img0.data[i + 2] = 136;
    device.queue.writeTexture({ texture, mipLevel: level, origin: [0, 0, 0] }, img0.data, { bytesPerRow: side * 4 }, [side, side]);

    // Layer 1: wild fallow grass clump
    ctx.clearRect(0, 0, size, size);
    for (const [path, tip] of fallow) {
      const grad = ctx.createLinearGradient(0, 64, 0, 4);
      grad.addColorStop(0, "#555555");
      grad.addColorStop(1, tip);
      ctx.fillStyle = grad;
      ctx.fill(new Path2D(path));
    }
    const img1 = ctx.getImageData(0, 0, side, side);
    for (let i = 0; i < img1.data.length; i += 4) if (!img1.data[i + 3]) img1.data[i] = img1.data[i + 1] = img1.data[i + 2] = 136;
    device.queue.writeTexture({ texture, mipLevel: level, origin: [0, 0, 1] }, img1.data, { bytesPerRow: side * 4 }, [side, side]);
  }
  return texture;
}

export class Fields implements Drawable {
  look: FieldsLook | null = null;
  drawCrops = true;
  private origin: Vec3 | null = null;
  private axes: { east: Vec3; north: Vec3; up: Vec3 } | null = null;
  private vertices: GPUBuffer | null = null;
  private indices: GPUBuffer | null = null;
  private count = 0;
  private crops: GPUBuffer | null = null;
  private cropCount = 0;
  private uniform: GPUBuffer;
  private group: GPUBindGroup;
  private cropGroup: GPUBindGroup;
  private pipe: GPURenderPipeline;
  private cropPipe: GPURenderPipeline;
  private data = new Float32Array(28);

  constructor(
    private readonly device: GPUDevice,
    target: RenderTarget,
    frameLayout: GPUBindGroupLayout,
    defines: Record<string, string | number>,
  ) {
    const layout = device.createBindGroupLayout({
      label: "fields",
      entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: "uniform" } }],
    });
    this.uniform = device.createBuffer({ label: "fields", size: this.data.byteLength, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.group = device.createBindGroup({ layout, entries: [{ binding: 0, resource: { buffer: this.uniform } }] });

    const cropLayout = device.createBindGroupLayout({
      label: "field crops",
      entries: [
        { binding: 0, visibility: GPUShaderStage.FRAGMENT, texture: { viewDimension: "2d-array" } },
        { binding: 1, visibility: GPUShaderStage.FRAGMENT, sampler: {} },
      ],
    });
    this.cropGroup = device.createBindGroup({
      layout: cropLayout,
      entries: [
        { binding: 0, resource: cropAtlas(device).createView({ dimension: "2d-array" }) },
        { binding: 1, resource: device.createSampler({ minFilter: "linear", magFilter: "linear", mipmapFilter: "linear" }) },
      ],
    });

    const module = createShader(device, "fields", fieldsWgsl, { ...defines, MSAA: target.sampleCount > 1 ? "true" : "false" });
    const premul: GPUBlendState = {
      color: { srcFactor: "one", dstFactor: "one-minus-src-alpha" },
      alpha: { srcFactor: "one", dstFactor: "one-minus-src-alpha" },
    };
    this.pipe = device.createRenderPipeline({
      label: "fields",
      layout: device.createPipelineLayout({ bindGroupLayouts: [frameLayout, layout] }),
      vertex: {
        module,
        entryPoint: "vs",
        buffers: [
          {
            arrayStride: FIELD_VERTEX_FLOATS * 4,
            attributes: [
              { shaderLocation: 0, offset: 0, format: "float32x3" },
              { shaderLocation: 1, offset: 12, format: "float32x2" },
              { shaderLocation: 2, offset: 20, format: "float32x2" },
              { shaderLocation: 3, offset: 28, format: "float32x4" },
              { shaderLocation: 4, offset: 44, format: "float32" },
              { shaderLocation: 5, offset: FIELD_WORK_OFFSET * 4, format: "float32x2" },
            ],
          },
        ],
      },
      fragment: { module, entryPoint: "fs", targets: [{ format: target.format, blend: premul }] },
      primitive: { topology: "triangle-list" },
      depthStencil: { format: target.depthFormat, depthWriteEnabled: false, depthCompare: "greater-equal", depthBias: 12, depthBiasSlopeScale: 2 },
      multisample: { count: target.sampleCount },
    });

    this.cropPipe = device.createRenderPipeline({
      label: "field crops",
      layout: device.createPipelineLayout({ bindGroupLayouts: [frameLayout, layout, cropLayout] }),
      vertex: {
        module,
        entryPoint: "cropVs",
        buffers: [
          {
            arrayStride: FIELD_CROP_FLOATS * 4,
            stepMode: "instance",
            attributes: [
              { shaderLocation: 0, offset: 0, format: "float32x4" },
              { shaderLocation: 1, offset: 16, format: "float32x4" },
              { shaderLocation: 2, offset: 32, format: "float32x4" },
            ],
          },
        ],
      },
      fragment: { module, entryPoint: "cropFs", targets: [{ format: target.format }] },
      primitive: { topology: "triangle-list", cullMode: "none" },
      depthStencil: { format: target.depthFormat, depthWriteEnabled: true, depthCompare: "greater-equal" },
      multisample: { count: target.sampleCount, alphaToCoverageEnabled: target.sampleCount > 1 },
    });
  }

  // The frame the vertices are in: east/north/up of (lat, lng, 0).
  setOrigin(lat: number, lng: number): void {
    this.origin = geodeticToEcef(lat, lng, 0);
    this.axes = enuAt(lat, lng);
  }

  // An ECEF direction in the origin's frame.
  toLocal(d: Readonly<Vec3>): Vec3 {
    const a = this.axes;
    return a ? [dot(d, a.east), dot(d, a.north), dot(d, a.up)] : [d[0], d[1], d[2]];
  }

  setMesh(vertices: Float32Array<ArrayBuffer>, indices: Uint32Array<ArrayBuffer>): void {
    this.vertices?.destroy();
    this.indices?.destroy();
    this.vertices = this.indices = null;
    this.count = indices.length;
    if (!this.count) return;
    this.vertices = this.device.createBuffer({ label: "fields", size: vertices.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
    this.indices = this.device.createBuffer({ label: "fields", size: indices.byteLength, usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST });
    this.device.queue.writeBuffer(this.vertices, 0, vertices);
    this.device.queue.writeBuffer(this.indices, 0, indices);
  }

  setCrops(instances: Float32Array<ArrayBuffer>, count: number): void {
    this.crops?.destroy();
    this.crops = null;
    this.cropCount = count;
    if (!count) return;
    this.crops = this.device.createBuffer({ label: "field crops", size: instances.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
    this.device.queue.writeBuffer(this.crops, 0, instances);
  }

  // The whole vertex array again (the farms' work changed in it).
  rewrite(vertices: Float32Array<ArrayBuffer>): void {
    if (this.vertices && this.count) this.device.queue.writeBuffer(this.vertices, 0, vertices);
  }

  rewriteCrops(instances: Float32Array<ArrayBuffer>): void {
    if (this.crops && this.cropCount) this.device.queue.writeBuffer(this.crops, 0, instances);
  }

  update(view: CameraView, _engine: Engine): void {
    const l = this.look;
    const o = this.origin;
    const a = this.axes;
    if (!l || !o || !a || (!this.count && !this.cropCount)) return;
    const rel: Vec3 = [o[0] - view.eye[0], o[1] - view.eye[1], o[2] - view.eye[2]];
    const eye: Vec3 = [-dot(rel, a.east), -dot(rel, a.north), -dot(rel, a.up)];
    this.data.set([...rel, 0, ...a.east, 0, ...a.north, 0, ...a.up, 0, ...eye, l.day, ...l.light, l.sunStrength, l.daylight, l.cropFar, l.far, 0]);
    this.device.queue.writeBuffer(this.uniform, 0, this.data);
  }

  draw(pass: GPURenderPassEncoder): void {
    if (!this.look) return;
    if (this.count && this.vertices && this.indices) {
      pass.setPipeline(this.pipe);
      pass.setBindGroup(1, this.group);
      pass.setVertexBuffer(0, this.vertices);
      pass.setIndexBuffer(this.indices, "uint32");
      pass.drawIndexed(this.count);
    }
    if (this.drawCrops && this.cropCount && this.crops) {
      pass.setPipeline(this.cropPipe);
      pass.setBindGroup(1, this.group);
      pass.setBindGroup(2, this.cropGroup);
      pass.setVertexBuffer(0, this.crops);
      pass.draw(12, this.cropCount);
    }
  }
}
