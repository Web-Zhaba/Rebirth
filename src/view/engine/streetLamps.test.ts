import { describe, expect, it } from "vitest";
import { geodeticToEcef, type Vec3 } from "../../engine/geo/ellipsoid";
import type { ModelItem } from "../../map/modelItems";
import { makeFrame } from "../../world/frame";
import { selectStreetLamps, streetLampOf, type StreetLamp } from "./streetLamps";

const building: ModelItem = {
  id: 1, style: "town", kind: "house", front: [0, -1], lamp: "house", height: 6, progress: 1,
  ring: [[-4, -2], [4, -2], [4, 2], [-4, 2]],
};

describe("street lights", () => {
  it("places the source outside the matching facade at sill height", () => {
    const tf = makeFrame(56, 42);
    const light = streetLampOf(building, tf, () => 101)!;
    const [lng, lat] = tf.toLngLat(0, -2.55);
    expect(light.position).toEqual(geodeticToEcef(lat, lng, 102.75));
    expect(light.kind).toBe(0);
    expect(streetLampOf({ ...building, front: null }, tf, () => 101)).toBeNull();
    expect(streetLampOf({ ...building, progress: 0.8 }, tf, () => 101)).toBeNull();
    expect(streetLampOf({ ...building, damage: 63 + 128 }, tf, () => 101)).toBeNull();
  });

  it("caps active lights, prioritizes proximity, and fades them beyond the street view", () => {
    const lamps: StreetLamp[] = Array.from({ length: 10 }, (_, i) =>
      ({ position: [10 - i, 0, 0], facing: [0, 1, 0], kind: 0, intact: 1 }));
    const eye: Vec3 = [0, 0, 0];
    const lights = selectStreetLamps(lamps, [0.8, 0, 0], eye, 0);
    expect(lights.map(lamp => lamp.position[0])).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(lights[0].strength).toEqual(0.8);
    expect(selectStreetLamps(lamps, [0, 1, 1], eye, 0)).toEqual([]);
    expect(selectStreetLamps(lamps, [1, 1, 1], eye, 1)).toEqual([]);
    const far: StreetLamp = { ...lamps[0], position: [150, 0, 0] };
    expect(selectStreetLamps([far], [0.8, 0, 0], eye, 0)[0].strength).toBeLessThan(0.8);
    far.position = [190, 0, 0];
    expect(selectStreetLamps([far], [0.8, 0, 0], eye, 0)).toEqual([]);
  });
});
