import { describe, expect, it, vi } from "vitest";
import {
  ANTIALIAS_MODES,
  antialias,
  detailDensity,
  DRAW_DISTANCE_QUALITIES,
  drawDistance,
  drawDistanceConfig,
  effectiveDrawDistanceConfig,
  fields3dOn,
  forest3dOn,
  GRAPHICS_BOUNDS,
  hasDrawDistanceOverrides,
  lifeFigureBudget,
  meadowDensity,
  motionOn,
  nightLight,
  precipDensityScale,
  RENDER_SCALES,
  renderScale,
  resetDrawDistanceOverrides,
  resetGraphicsToDefaults,
  setAntialias,
  setClusterBudgetOverride,
  setDetailDensity,
  setDistantTownFarOverride,
  setDrawDistance,
  setFields3d,
  setForest3d,
  setIndividualTreeFarOverride,
  setLifeFigureBudget,
  setMaxDistantTownsOverride,
  setMeadowDensity,
  setMeadowFarOverride,
  setMeshFarOverride,
  setMotion,
  setNightLight,
  setPrecipDensityScale,
  setRegionalRoadFarOverride,
  setRenderScale,
  setShadowQuality,
  setSmoke3d,
  setTreeBudgetOverride,
  setTreeFarOverride,
  shadowQuality,
  smoke3dOn,
} from "./graphicsSettings";

function stubMemoryStorage() {
  const store = new Map<string, string>();
  const setItem = vi.fn((k: string, v: string) => void store.set(k, v));
  const removeItem = vi.fn((k: string) => void store.delete(k));
  const getItem = vi.fn((k: string) => store.get(k) ?? null);
  vi.stubGlobal("localStorage", { getItem, setItem, removeItem });
  return { store, getItem, setItem, removeItem };
}

// The map's multisampling is a start-up choice (engine/gpu/device.ts): the count is baked into the pipelines, so the
// settings dialog can only offer what the engine knows how to build.

describe("antialiasing setting", () => {
  it("offers the sample counts the map can be built with", () => {
    expect(ANTIALIAS_MODES).toEqual([1, 4]); // WebGPU: four samples or none
  });

  it("defaults to four samples and follows the player's choice", () => {
    expect(antialias.value).toBe(4); // no storage in a test process: the default, as before the setting existed
    setAntialias(1);
    expect(antialias.value).toBe(1);
    setAntialias(4);
    expect(antialias.value).toBe(4);
  });
});

describe("map render scale setting", () => {
  it("supports 50%, 75%, and 100%, defaulting to native resolution and persisting choices", () => {
    const { setItem } = stubMemoryStorage();
    try {
      expect(RENDER_SCALES).toEqual([0.5, 0.75, 1]);
      expect(renderScale.value).toBe(1);
      setRenderScale(0.5);
      expect(renderScale.value).toBe(0.5);
      expect(setItem).toHaveBeenLastCalledWith("rebirth.renderScale", "0.5");
      setRenderScale(0.75);
      expect(renderScale.value).toBe(0.75);
      expect(setItem).toHaveBeenLastCalledWith("rebirth.renderScale", "0.75");
      setRenderScale(1);
      expect(renderScale.value).toBe(1);
      expect(setItem).toHaveBeenLastCalledWith("rebirth.renderScale", "1");
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("draw distance setting", () => {
  it("defaults to high, persists choices, and scales monotonically across presets", () => {
    const { setItem } = stubMemoryStorage();
    try {
      expect(DRAW_DISTANCE_QUALITIES).toEqual(["medium", "high", "ultra"]);
      expect(drawDistance.value).toBe("high");
      setDrawDistance("ultra");
      expect(drawDistance.value).toBe("ultra");
      expect(setItem).toHaveBeenCalledWith("rebirth.drawDistance", "ultra");
      setDrawDistance("medium");
      expect(drawDistance.value).toBe("medium");
      expect(setItem).toHaveBeenCalledWith("rebirth.drawDistance", "medium");
      setDrawDistance("high");
    } finally {
      vi.unstubAllGlobals();
    }
    const m = drawDistanceConfig("medium");
    const h = drawDistanceConfig("high");
    const u = drawDistanceConfig("ultra");
    for (const key of Object.keys(m) as (keyof typeof m)[]) {
      expect(m[key], key).toBeLessThan(h[key]);
      expect(h[key], key).toBeLessThan(u[key]);
    }
  });

  it("applies every fine-grained draw distance and object budget override and keeps invariants", () => {
    const { store } = stubMemoryStorage();
    try {
      resetDrawDistanceOverrides();
      expect(hasDrawDistanceOverrides()).toBe(false);

      setTreeFarOverride(12_000);
      setIndividualTreeFarOverride(14_000); // exceeds treeFar -> effective config clamps it <= treeFar
      setMeshFarOverride(600);
      setMeadowFarOverride(0);
      setDistantTownFarOverride(20_000);
      setRegionalRoadFarOverride(10_000);
      setTreeBudgetOverride(50_000);
      setClusterBudgetOverride(16_000);
      setMaxDistantTownsOverride(8);

      expect(hasDrawDistanceOverrides()).toBe(true);
      const eff = effectiveDrawDistanceConfig();
      expect(eff.treeFar).toBe(12_000);
      expect(eff.individualTreeFar).toBe(12_000);
      expect(eff.meshFar).toBe(600);
      expect(eff.lod0Far).toBeLessThanOrEqual(eff.meshFar);
      expect(eff.meadowFar).toBe(0);
      expect(eff.distantTownFar).toBe(20_000);
      expect(eff.midTownFar).toBeLessThanOrEqual(eff.distantTownFar);
      expect(eff.regionalRoadFar).toBe(10_000);
      expect(eff.treeBudget).toBe(50_000);
      expect(eff.clusterBudget).toBe(16_000);
      expect(eff.maxDistantTowns).toBe(8);
      expect(store.get("rebirth.gfx.treeFar")).toBe("12000");
      expect(store.get("rebirth.gfx.meadowFar")).toBe("0");
      expect(store.get("rebirth.gfx.maxDistantTowns")).toBe("8");

      // Clamping to bounds
      setTreeFarOverride(999_999);
      expect(effectiveDrawDistanceConfig().treeFar).toBe(GRAPHICS_BOUNDS.treeFar.max);
      setTreeBudgetOverride(-500);
      expect(effectiveDrawDistanceConfig().treeBudget).toBe(GRAPHICS_BOUNDS.treeBudget.min);

      // Switching preset clears overrides so the preset takes effect cleanly
      setDrawDistance("medium");
      expect(hasDrawDistanceOverrides()).toBe(false);
      expect(effectiveDrawDistanceConfig()).toEqual(drawDistanceConfig("medium"));
      setDrawDistance("high");
    } finally {
      resetDrawDistanceOverrides();
      vi.unstubAllGlobals();
    }
  });
});

describe("density multipliers and resetGraphicsToDefaults", () => {
  it("clamps, persists, and resets all density and effect toggles", () => {
    const { store } = stubMemoryStorage();
    try {
      setDetailDensity(0.4);
      setMeadowDensity(0);
      setLifeFigureBudget(0.3);
      setPrecipDensityScale(0.6);
      setShadowQuality("off");
      setForest3d(false);
      setFields3d(false);
      setSmoke3d(false);
      setMotion(false);
      setNightLight(3);
      setRenderScale(0.5);
      setTreeBudgetOverride(40_000);

      expect(detailDensity.value).toBe(0.4);
      expect(meadowDensity.value).toBe(0);
      expect(lifeFigureBudget.value).toBe(0.3);
      expect(precipDensityScale.value).toBe(0.6);
      expect(store.get("rebirth.gfx.meadowDensity")).toBe("0");
      expect(store.get("rebirth.gfx.lifeFigureBudget")).toBe("0.3");
      expect(store.get("rebirth.gfx.precipDensity")).toBe("0.6");

      setDetailDensity(5);
      expect(detailDensity.value).toBe(1);
      setPrecipDensityScale(-1);
      expect(precipDensityScale.value).toBe(0);

      resetGraphicsToDefaults();
      expect(drawDistance.value).toBe("high");
      expect(hasDrawDistanceOverrides()).toBe(false);
      expect(shadowQuality.value).toBe("high");
      expect(renderScale.value).toBe(1);
      expect(forest3dOn.value).toBe(true);
      expect(fields3dOn.value).toBe(true);
      expect(smoke3dOn.value).toBe(true);
      expect(motionOn.value).toBe(true);
      expect(nightLight.value).toBe(2);
      expect(detailDensity.value).toBe(1);
      expect(meadowDensity.value).toBe(1);
      expect(lifeFigureBudget.value).toBe(1);
      expect(precipDensityScale.value).toBe(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
