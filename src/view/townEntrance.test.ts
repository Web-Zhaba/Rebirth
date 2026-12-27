import { afterEach, describe, expect, it, vi } from "vitest";
import {
  advanceTownEntrance, ENTRANCE_MS, enterTown, skipTownEntrance, townBlend, townEntrance, townFlight, townGoal,
} from "./townEntrance";
import type { LngLat, View } from "./view";

const center: LngLat = [14, 46];
function scene() {
  return {
    size: () => [1600, 900],
    camera: () => ({ center, distance: 92, pitch: 55, heading: -24 }),
    jumpTo: vi.fn(),
    flyTo: vi.fn(),
  } as unknown as View;
}

afterEach(() => {
  advanceTownEntrance(1e9);
  vi.unstubAllGlobals();
});

describe("new settlement handoff", () => {
  it("uses the first drawn frame as time zero and lets the environment settle before the HUD", () => {
    const view = scene();
    expect(townBlend()).toBe(1);
    enterTown(view, center);
    expect(view.flyTo).toHaveBeenCalledOnce();
    advanceTownEntrance(50000);
    expect(townBlend()).toBe(0);
    expect(townEntrance.value).toBe("leaving");
    let previous = 0;
    for (let i = 1; i < 100; i++) {
      advanceTownEntrance(50000 + i * ENTRANCE_MS / 100);
      expect(townBlend()).toBeGreaterThanOrEqual(previous);
      expect(townBlend() - previous).toBeLessThan(.02);
      previous = townBlend();
      if (i === 40) expect(townEntrance.value).toBe("flight");
      if (i === 90) {
        expect(previous).toBe(1);
        expect(townEntrance.value).toBe("controls");
      }
    }
    advanceTownEntrance(50000 + ENTRANCE_MS);
    expect(townEntrance.value).toBeNull();
    expect(townBlend()).toBe(1);
  });

  it("returns control on skip without switching the weather in one frame", () => {
    const view = scene();
    enterTown(view, center);
    advanceTownEntrance(0);
    advanceTownEntrance(1600);
    const before = townBlend();
    skipTownEntrance(view);
    expect(view.jumpTo).toHaveBeenCalledWith(townGoal(center, [1600, 900]));
    expect(townEntrance.value).toBeNull();
    expect(townBlend()).toBe(before);
    advanceTownEntrance(performance.now() + 1000);
    expect(townBlend()).toBe(1);
  });

  it("skips the camera and title for reduced motion", () => {
    vi.stubGlobal("matchMedia", () => ({ matches: true }));
    const view = scene();
    enterTown(view, center);
    expect(view.flyTo).not.toHaveBeenCalled();
    expect(view.jumpTo).toHaveBeenCalledOnce();
    expect(townEntrance.value).toBeNull();
    advanceTownEntrance(performance.now() + 1000);
    expect(townBlend()).toBe(1);
  });

  it("keeps the plaza framed and finishes without a change of position", () => {
    const shot = townFlight(92, 55);
    expect(shot(0)).toEqual({ travel: 0, tilt: 0, turn: 0, distanceScale: 1, pitchOffset: 0 });
    expect(shot(.35).distanceScale).toBeLessThan(.5);
    expect(shot(.35).pitchOffset + 55).toBe(76);
    expect(shot(1)).toEqual({ travel: 1, tilt: 1, turn: 1, distanceScale: 1, pitchOffset: 0 });
    expect(townFlight(20, 78)(.35).distanceScale).toBe(1);
    expect(townGoal(center, [390, 844]).distance).toBeGreaterThan(townGoal(center, [844, 390]).distance);
  });
});
