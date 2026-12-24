import { describe, expect, it } from "vitest";
import { facadeDirection } from "../buildings/facade";
import { MONUMENT_TEMPLATE } from "../sim/heritage";
import type { Building } from "../sim/types";
import { buildHeritageModel } from "./heritageModels";
import { Mesh, orientedBox, PATTERN, type XY } from "./modelGeometry";
import { drawRestoredSketch, restoredSketchMesh, SKETCH_HEIGHT, SKETCH_WIDTH } from "./restoredSketch";
import { buildTownModel } from "./townModels";

const footprint: XY[] = [[13, 30], [38, 30], [38, 39], [27, 39], [27, 49], [13, 49]];
const building: Building = {
  id: 1, template: "school", zone: "placed", lot: { cx: 25.5, cy: 39.5, angle: 0, w: 25, d: 19 }, side: 1,
  footprint, height: 8, state: "active", labor: 60, done: 60, created: 0, paid: true, level: 2, streak: 0, foundationId: "school",
};

describe("restored sketch", () => {
  it("draws the mesh shown on the map for both kinds of restoration", () => {
    const cls = "school";
    const expected = buildHeritageModel(footprint, building.height, cls);
    expect(restoredSketchMesh({ cls }, { ...building, asItWas: true }).model).toEqual(expected);
    expect(restoredSketchMesh({ cls }, { ...building, template: MONUMENT_TEMPLATE }).model).toEqual(expected);
  });

  it("draws a repurposed site as its working building, with the door facing the street", () => {
    const withDoor: Building = { ...building, door: [13, 37] };
    const front = facadeDirection(withDoor);
    expect(restoredSketchMesh({ cls: "place_of_worship" }, withDoor)).toEqual({
      model: buildTownModel(footprint, building.height, building.template, { front, level: building.level }), front,
    });
  });

  it("draws sepia pigment at notebook resolution over a transparent background", () => {
    const { model, front } = restoredSketchMesh({ cls: "place_of_worship" }, { ...building, asItWas: true });
    const pixels = drawRestoredSketch(model, front);
    expect(pixels.length).toBe(SKETCH_WIDTH * SKETCH_HEIGHT * 4);
    let transparent = 0, wash = 0, ink = 0, sepia = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      const alpha = pixels[i + 3];
      if (!alpha) transparent++;
      else if (alpha >= 128) ink++;
      else wash++;
      if (alpha && pixels[i] > pixels[i + 1] && pixels[i + 1] > pixels[i + 2]) sepia++;
    }
    expect(transparent).toBeGreaterThan(SKETCH_WIDTH * SKETCH_HEIGHT / 2);
    expect(wash).toBeGreaterThan(10000);
    expect(ink).toBeGreaterThan(1000);
    expect(sepia).toBe(wash + ink);
  });

  it("leaves triangle diagonals invisible on an unbroken wall", () => {
    const mesh = new Mesh(orientedBox([[0, -4], [20, -4], [20, 4], [0, 4]]));
    mesh.wall([-10, -4], [10, -4], 0, 0, 8, 8, [0, -1, 0], [0.61, 0.53, 0.43], 0, 20, 20, 8, PATTERN.hall);
    const a = drawRestoredSketch(mesh.m, [0, -1]);
    const b = drawRestoredSketch({ ...mesh.m, indices: [0, 1, 3, 1, 2, 3] }, [0, -1]);
    let changed = 0;
    for (let i = 3; i < a.length; i += 4) if (Math.abs(a[i] - b[i]) > 3) changed++;
    expect(changed).toBeLessThan(12);
  });
});
