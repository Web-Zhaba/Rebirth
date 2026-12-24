import { describe, expect, it } from "vitest";
import { cameraAxes, defaultCamera } from "../../engine/camera/camera";
import { firstPersonFlight } from "./firstPersonTransition";

const gap = (a: readonly number[], b: readonly number[]) => Math.hypot(...a.map((v, i) => v - b[i]));

describe("first-person camera flight", () => {
  const overview = { ...defaultCamera(), lat: 59.13, lng: 37.9, h: 40, distance: 300, heading: 350, pitch: 32 };
  const eye = { ...overview, lng: 37.901, h: 41.6, distance: 10, heading: 10, pitch: 90, fovY: 65, eyeAnchor: true };
  it("passes continuously through intermediate eye positions in both directions", () => {
    for (const [a, b] of [[overview, eye], [eye, overview]]) {
      const sample = firstPersonFlight(a, b, () => 40);
      expect(gap(cameraAxes(sample(0)).eye, cameraAxes(a).eye)).toBeLessThan(1e-4);
      expect(gap(cameraAxes(sample(1)).eye, cameraAxes(b).eye)).toBeLessThan(1e-4);
      const mid = sample(0.5);
      expect(gap(cameraAxes(mid).eye, cameraAxes(a).eye)).toBeGreaterThan(20);
      expect(gap(cameraAxes(mid).eye, cameraAxes(b).eye)).toBeGreaterThan(20);
      expect(mid.heading % 360).toBe(0);
      expect(mid.distance).toBeGreaterThan(10);
      expect(mid.distance).toBeLessThan(300);
    }
  });
  it("takes the short way around the date line and stays above known terrain", () => {
    const a = { ...eye, lng: 179.99 };
    const b = { ...eye, lng: -179.99 };
    const ground = (_lat: number, lng: number) => Math.abs(lng) > 179.995 ? 90 : 40;
    const mid = firstPersonFlight(a, b, ground)(0.5);
    expect(Math.abs(mid.lng)).toBeCloseTo(180, 6);
    expect(mid.h).toBeCloseTo(91.6, 6);
  });
});
