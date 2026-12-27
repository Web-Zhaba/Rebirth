import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cameraFov,
  cameraRotateSens,
  cameraZoomSens,
  DEFAULT_CAMERA_FOV,
  invertPitch,
  resetCameraSettings,
  setCameraFov,
  setCameraRotateSens,
  setCameraZoomSens,
  setInvertPitch,
  setShowFps,
  showFps,
} from "./userSettings";

afterEach(() => {
  resetCameraSettings();
  setShowFps(true);
  vi.unstubAllGlobals();
});

describe("userSettings", () => {
  it("persists showFps and camera preferences", () => {
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
    });

    expect(showFps.value).toBe(true);
    setShowFps(false);
    expect(showFps.value).toBe(false);
    expect(store.get("rebirth.showFps")).toBe("0");

    setCameraRotateSens(1.6);
    setCameraZoomSens(0.8);
    setInvertPitch(true);
    setCameraFov(50);

    expect(cameraRotateSens.value).toBe(1.6);
    expect(cameraZoomSens.value).toBe(0.8);
    expect(invertPitch.value).toBe(true);
    expect(cameraFov.value).toBe(50);
    expect(store.get("rebirth.cameraRotateSens")).toBe("1.6");
    expect(store.get("rebirth.cameraZoomSens")).toBe("0.8");
    expect(store.get("rebirth.invertPitch")).toBe("1");
    expect(store.get("rebirth.cameraFov")).toBe("50");
  });

  it("clamps camera values to bounds and resets cleanly", () => {
    setCameraRotateSens(99);
    setCameraZoomSens(0);
    setCameraFov(120);
    expect(cameraRotateSens.value).toBe(2);
    expect(cameraZoomSens.value).toBe(0.5);
    expect(cameraFov.value).toBe(60);

    setCameraFov(10);
    expect(cameraFov.value).toBe(25);

    resetCameraSettings();
    expect(cameraRotateSens.value).toBe(1);
    expect(cameraZoomSens.value).toBe(1);
    expect(invertPitch.value).toBe(false);
    expect(cameraFov.value).toBe(DEFAULT_CAMERA_FOV);
  });
});
