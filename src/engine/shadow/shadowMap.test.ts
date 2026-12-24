import { afterEach, describe, expect, it, vi } from "vitest";
import { buildView, defaultCamera } from "../camera/camera";
import { ShadowMap } from "./shadowMap";

afterEach(() => vi.unstubAllGlobals());

function setup() {
  vi.stubGlobal("GPUTextureUsage", { TEXTURE_BINDING: 4, RENDER_ATTACHMENT: 16 });
  const device = {
    createSampler: () => ({}),
    createTexture: ({ size }: { size: number[] }) => ({ width: size[0], createView: () => ({}), destroy: vi.fn() }),
  };
  const maps = new ShadowMap(device as unknown as GPUDevice);
  const state = { ...defaultCamera(), lat: 0, lng: 0, distance: 15, pitch: 80 };
  const step = (heading: number, version = 0, sunAngle = 0) => {
    const view = buildView({ ...state, heading }, 1920, 1080, () => 0);
    const sun: [number, number, number] = [Math.cos(sunAngle), Math.sin(sunAngle), 0];
    maps.fit(view, sun);
    return maps.update(view, sun, [version]);
  };
  return { maps, step };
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
