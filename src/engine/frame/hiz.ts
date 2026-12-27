import { SAMPLE_COUNT } from "../gpu/device";
import { createShader, registerWgsl } from "../gpu/wgsl";
import hizWgsl from "./hiz.wgsl?raw";
import hizCullWgsl from "./hizCull.wgsl?raw";
import { planHizPasses } from "./hizCullMath";

registerWgsl("hizCull", hizCullWgsl);

// Hi-Z pyramid for occlusion culling (hiz.wgsl). The engine draws the occluders first (terrain,
// buildings), builds this from their depth, then the GPU culling passes (the forest's scatter) test bounding spheres
// against it before the rest of the frame is drawn: occluders and the culled are different things, so one phase on this
// frame's depth is exact, with no reprojection and no pop-in when the camera moves.

// The same pass over a depth texture that is not multisampled (antialiasing off): WebGPU builds multisampled textures at
// four samples only, so those are the two cases there are. A transform rather than a second file, so the two cannot
// drift; hiz.test.ts pins the three lines it changes and that nothing else moves.
export function singleSample(source: string): string {
  return source
    .replace("var depth: texture_depth_multisampled_2d;", "var depth: texture_depth_2d;")
    .replace("let samples = textureNumSamples(depth);", "let samples = 1u;")
    .replace("textureLoad(depth, p, s)", "textureLoad(depth, p, 0)");
}

export class HiZ {
  texture: GPUTexture | null = null;
  version = 0; // bumped when the texture is recreated (bind groups that hold it are stale)
  private readonly first: GPUComputePipeline;
  private readonly down: GPUComputePipeline;
  private readonly down2: GPUComputePipeline;
  private groups: GPUBindGroup[] = [];
  private passes: { mip: number; dual: boolean }[] = [];
  private depth: GPUTexture | null = null;

  constructor(
    private readonly device: GPUDevice,
    samples: number = SAMPLE_COUNT,
  ) {
    const module = createShader(device, "hiz", samples > 1 ? hizWgsl : singleSample(hizWgsl));
    this.first = device.createComputePipeline({ label: "hiz first", layout: "auto", compute: { module, entryPoint: "first" } });
    this.down = device.createComputePipeline({ label: "hiz down", layout: "auto", compute: { module, entryPoint: "down" } });
    this.down2 = device.createComputePipeline({ label: "hiz down2", layout: "auto", compute: { module, entryPoint: "down2" } });
  }

  get levels(): number {
    return this.texture?.mipLevelCount ?? 0;
  }

  // Build from this frame's depth (multisampled, or plain when the antialiasing is off).
  build(encoder: GPUCommandEncoder, depth: GPUTexture): void {
    this.fit(depth);
    const t = this.texture!;
    const pass = encoder.beginComputePass({ label: "hiz" });
    pass.setPipeline(this.first);
    pass.setBindGroup(0, this.groups[0]);
    pass.dispatchWorkgroups(Math.ceil(t.width / 8), Math.ceil(t.height / 8));
    for (let i = 0; i < this.passes.length; i++) {
      const p = this.passes[i];
      pass.setPipeline(p.dual ? this.down2 : this.down);
      pass.setBindGroup(0, this.groups[i + 1]);
      const step = p.dual ? 16 : 8;
      pass.dispatchWorkgroups(Math.ceil(Math.max(1, t.width >> p.mip) / step), Math.ceil(Math.max(1, t.height >> p.mip) / step));
    }
    pass.end();
  }

  // Sizes the pyramid for a (new) depth texture. The engine calls it as soon as it recreates the depth, so the culling
  // passes' uniforms, written before the build, already see the size and levels the build will make.
  fit(depth: GPUTexture): void {
    if (depth === this.depth) return;
    this.depth = depth;
    this.texture?.destroy();
    const w = Math.max(1, Math.ceil(depth.width / 2));
    const h = Math.max(1, Math.ceil(depth.height / 2));
    const mips = Math.floor(Math.log2(Math.max(w, h))) + 1;
    const t = (this.texture = this.device.createTexture({
      label: "hiz",
      size: [w, h],
      format: "r32float",
      mipLevelCount: mips,
      usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC, // copy: read-backs in tests
    }));
    const level = (k: number) => t.createView({ baseMipLevel: k, mipLevelCount: 1 });
    this.passes = planHizPasses(w, h, mips);
    this.groups = [
      this.device.createBindGroup({
        layout: this.first.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: depth.createView() },
          { binding: 2, resource: level(0) },
        ],
      }),
    ];
    for (const p of this.passes) {
      const entries: GPUBindGroupEntry[] = [
        { binding: 1, resource: level(p.mip - 1) },
        { binding: 2, resource: level(p.mip) },
      ];
      if (p.dual) entries.push({ binding: 3, resource: level(p.mip + 1) });
      this.groups.push(
        this.device.createBindGroup({
          layout: (p.dual ? this.down2 : this.down).getBindGroupLayout(0),
          entries,
        }),
      );
    }
    this.version++;
  }
}
