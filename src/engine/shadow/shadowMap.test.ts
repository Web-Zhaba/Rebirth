import { afterEach, describe, expect, it, vi } from "vitest";
import { buildView, defaultCamera } from "../camera/camera";
import { ShadowMap } from "./shadowMap";
import { dot, sub, type Vec3 } from "../geo/ellipsoid";
import { shadowFrame, type ShadowFrame } from "./shadowMath";

afterEach(() => vi.unstubAllGlobals());

function setup() {
  vi.stubGlobal("GPUTextureUsage", { TEXTURE_BINDING: 4, RENDER_ATTACHMENT: 16 });
  const textures: {label:string; size:number[]; destroy:ReturnType<typeof vi.fn>}[]=[];
  const device = {
    createSampler: () => ({}),
    createTexture: ({ size,label }: { size: number[];label:string }) => {
      const t={label,size,width:size[0],createView: (options?:GPUTextureViewDescriptor) => ({texture:t,options}),destroy:vi.fn()};
      textures.push(t);
      return t;
    },
  };
  const maps = new ShadowMap(device as unknown as GPUDevice);
  const state = { ...defaultCamera(), lat: 0, lng: 0, distance: 15, pitch: 80 };
  const step = (heading: number, version = 0, sunAngle = 0) => {
    const view = buildView({ ...state, heading }, 1920, 1080, () => 0);
    const sun: [number, number, number] = [Math.cos(sunAngle), Math.sin(sunAngle), 0];
    maps.fit(view, sun);
    return maps.update(view, sun, [version]);
  };
  return { maps, step, textures };
}

describe("shadow pass scheduling", () => {
  it.each(["high", "low"] as const)("bounds work while turning and catches up on stop (%s)", (quality) => {
    const { maps, step } = setup();
    maps.quality = quality;
    const all = quality === "high" ? [0, 1, 2, 3] : [0, 1, 2];
    expect(step(0)).toEqual(all);
    const draws = [0, 0, 0, 0];
    for (let i = 1; i <= 8; i++) {
      const due = step(i * 0.1, i);
      expect(due).toHaveLength(2);
      for (const j of due) draws[j]++;
    }
    expect(draws).toEqual(quality === "high" ? [8, 4, 2, 2] : [8, 4, 4, 0]);
    expect(step(0.8, 8)).toHaveLength(all.length - 2);
    expect(step(0.8, 8)).toEqual([]);
    const upload = step(0.8, 9);
    expect(upload).toContain(0);
    expect(upload).toContain(1);
    expect([...upload, ...step(0.8, 9)].sort()).toEqual(all);
    expect(step(0.8, 9)).toEqual([]);
  });

  it("reuses geometrically covered outer maps during fast orbit, with the original caster depth and PCF guard", () => {
    const { maps } = setup();
    const state = { ...defaultCamera(), lat: 0, lng: 0, distance: 15, pitch: 80 };
    const sun: Vec3 = [Math.cos(.75), Math.sin(.75), 0];
    const layers = (maps as unknown as { cascades: { frame: ShadowFrame; radius: number; centre: Vec3; start: number; end: number }[] }).cascades;
    let total = 0, all = 0, extended = 0;
    for (let i = 0; i < 120; i++) {
      const view = buildView({ ...state, heading: 4 * i }, 1920, 1080, () => 0);
      maps.fit(view, sun);
      const due = maps.update(view, sun, [i]);
      if (!i) { expect(due).toEqual([0, 1, 2, 3]); continue; }
      total += due.length;
      if (due.length === 4) all++;
      expect(due).toContain(0);
      for (let j = 1; j < maps.count; j++) {
        if (due.includes(j)) continue;
        const c = layers[j], f = c.frame;
        const want = shadowFrame(sun, c.centre, c.radius, maps.size);
        if (Math.hypot(...sub(want.origin, f.origin)) < .04 * f.radius) continue;
        extended++;
        expect(f.radius).toBe(want.radius);
        // Independently enumerate all eight receiver corners. A reused map must still
        // contain their full PCF/normal-bias footprint and the original 600m caster reach.
        for (const d of [c.start, c.end]) for (const x of [-1, 1]) for (const y of [-1, 1]) {
          const rel = [0, 1, 2].map(k => view.eye[k] - f.origin[k] + d * (view.forward[k] + x * view.right[k] * view.tanHalfY * view.aspect + y * view.up[k] * view.tanHalfY)) as Vec3;
          expect(Math.abs(dot(rel, f.right))).toBeLessThanOrEqual(f.radius - 6 * f.texel + 1e-6);
          expect(Math.abs(dot(rel, f.up))).toBeLessThanOrEqual(f.radius - 6 * f.texel + 1e-6);
          expect(dot(rel, f.fwd)).toBeGreaterThanOrEqual(-f.depth / 2 + 600 + 3 * f.texel - 1e-6);
          expect(dot(rel, f.fwd)).toBeLessThanOrEqual(f.depth / 2 - 3 * f.texel + 1e-6);
        }
      }
    }
    // On the old 4% spherical threshold this exact trajectory drew 476 passes,
    // all four on every measured frame. Retain the rapid-turn improvement.
    expect(total).toBeLessThanOrEqual(320);
    expect(all).toBeLessThanOrEqual(2);
    expect(extended).toBeGreaterThan(100);
    const stopped = buildView({ ...state, heading: 4 * 119 }, 1920, 1080, () => 0);
    maps.fit(stopped, sun);
    expect(maps.update(stopped, sun, [119]).length).toBeLessThan(4);
    expect(maps.update(stopped, sun, [119])).toEqual([]);
  });

  it("refreshes all layers after a jump, sun change or quality switch", () => {
    const { maps, step } = setup();
    step(0);
    expect(step(120)).toEqual([0, 1, 2, 3]);
    expect(step(120.1, 0, 0.2)).toEqual([0, 1, 2, 3]);
    maps.quality = "off";
    expect(step(121)).toEqual([]);
    maps.quality = "low";
    expect(step(121.1)).toEqual([0, 1, 2]);
  });
});

describe("shadow atlas lifecycle", () => {
  it("allocates only a valid 1x1 array in Off, then releases and rebinds every quality change",()=>{
    const {maps,step,textures}=setup();
    maps.quality="off";
    expect(step(0)).toEqual([]);
    expect(textures.map(t=>t.size)).toEqual([[1,1,1]]);
    expect(maps.size).toBe(1);
    expect(maps.view).toBe(maps.dummyView);
    expect(maps.count).toBe(0);
    expect(maps.reach).toBe(0);
    expect(maps.fade).toBe(0);

    const g0=maps.generation;
    maps.quality="high";
    expect(step(0)).toEqual([0,1,2,3]);
    const high=maps.view;
    expect(high).not.toBe(maps.dummyView);
    expect(maps.size).toBe(2048);
    expect(textures.at(-1)?.size).toEqual([2048,2048,4]);
    expect(maps.proj.every(Number.isFinite)).toBe(true);
    expect(maps.generation).toBe(g0+1);
    const encoder={beginRenderPass:vi.fn()} as unknown as GPUCommandEncoder;
    maps.beginPass(encoder,3);
    expect(encoder.beginRenderPass).toHaveBeenLastCalledWith(expect.objectContaining({
      depthStencilAttachment:expect.objectContaining({view:expect.objectContaining({options:{dimension:"2d",baseArrayLayer:3,arrayLayerCount:1}})})
    }));
    expect(step(0)).toEqual([]); // stable quality keeps the same atlas and cache

    maps.quality="low";
    expect(step(0)).toEqual([0,1,2]);
    expect(textures[1].destroy).toHaveBeenCalledTimes(1);
    expect(textures.at(-1)?.size).toEqual([1024,1024,3]);
    expect(maps.generation).toBe(g0+2);

    maps.quality="off";
    expect(step(0)).toEqual([]);
    expect(textures[2].destroy).toHaveBeenCalledTimes(1);
    expect(maps.view).toBe(maps.dummyView);
    expect(maps.size).toBe(1);
    expect(maps.generation).toBe(g0+3);
    expect(maps.far).toBe(0);
    expect(step(0)).toEqual([]);
    expect(maps.generation).toBe(g0+3);
    expect(textures[0].destroy).not.toHaveBeenCalled();
    expect(textures).toHaveLength(3);

    maps.quality="high"; // same sun/casters/pose, but now empty layers must all redraw
    expect(step(0)).toEqual([0,1,2,3]);
    expect(maps.generation).toBe(g0+4);
    expect(maps.view).not.toBe(high);
    expect(textures.at(-1)?.size).toEqual([2048,2048,4]);
    expect(step(0)).toEqual([]);
  });
});
