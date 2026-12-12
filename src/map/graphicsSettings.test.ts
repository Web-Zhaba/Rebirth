import { describe, expect, it, vi } from "vitest";
import { ANTIALIAS_MODES, antialias, renderScale, setAntialias, setRenderScale } from "./graphicsSettings";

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
  it("defaults to native resolution and persists the player's choice", () => {
    const setItem = vi.fn();
    vi.stubGlobal("localStorage", { setItem });
    try {
      expect(renderScale.value).toBe(1);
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
