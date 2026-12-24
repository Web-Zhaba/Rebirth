import { describe, expect, it } from "vitest";
import { dot, enuAt, sub } from "../geo/ellipsoid";
import { buildView, cameraAxes, EYE_CLEARANCE, MIN_DISTANCE, rayDir, type CameraState } from "./camera";

const cam = (o: Partial<CameraState> = {}): CameraState => ({ lat: 47.27, lng: 11.4, h: 0, distance: 100, heading: 30, pitch: 80, fovY: 36.87, ...o });

describe("orbit clearance", () => {
  it("leaves a camera that clears the ground alone", () => {
    const s = cam();
    const v = buildView(s, 1280, 720, () => 0);
    expect(v.eye).toEqual(cameraAxes(s).eye);
  });

  it("backs off on steep terrain without losing the requested pitch", () => {
    const s = cam();
    const v = buildView(s, 1280, 720, () => 70);
    expect(v.eyeAboveGround).toBeCloseTo(EYE_CLEARANCE, 5);
    expect(dot(v.forward, enuAt(s.lat, s.lng).up)).toBeLessThan(-0.4);
    expect(s.pitch).toBe(80);
    expect(buildView(s, 1280, 720, () => 0).forward).toEqual(cameraAxes(s).forward);
  });

  it("keeps the horizon and the target in frame at minimum zoom on flat ground", () => {
    const s = cam({ distance: MIN_DISTANCE });
    const v = buildView(s, 1280, 720, () => 0);
    expect(v.eyeAboveGround).toBeCloseTo(EYE_CLEARANCE, 5);
    expect(v.forward).toEqual(cameraAxes(s).forward);
    expect(dot(rayDir(v, 0, 1), enuAt(s.lat, s.lng).up)).toBeGreaterThan(0);
    const target = sub(v.target, v.eye);
    expect(Math.abs(dot(v.up, target) / dot(v.forward, target))).toBeLessThan(v.tanHalfY);
  });

  it("keeps a nearby cliff-top target beyond the near plane while looking down its edge", () => {
    const s = cam({ h: 800, distance: MIN_DISTANCE });
    const v = buildView(s, 1280, 720, () => 0);
    expect(v.eyeAboveGround).toBeGreaterThan(800);
    expect(v.near).toBeGreaterThan(0);
    expect(v.near).toBeLessThan(dot(v.forward, sub(v.target, v.eye)));
    const orbit = buildView(cam({ distance: 12_000_000 }), 1280, 720, () => 0);
    expect(orbit.proj.every(Number.isFinite)).toBe(true);
    expect(orbit.near).toBeLessThan(dot(orbit.forward, sub(orbit.target, orbit.eye)));
  });

  it("leaves unknown terrain and the resident's eye alone", () => {
    const s = cam({ distance: MIN_DISTANCE });
    expect(buildView(s, 1280, 720, () => null).eye).toEqual(cameraAxes(s).eye);
    const walking = cam({ eyeAnchor: true, h: 1.65, pitch: 95 });
    expect(buildView(walking, 1280, 720, () => 0).eye).toEqual(cameraAxes(walking).eye);
  });
});
