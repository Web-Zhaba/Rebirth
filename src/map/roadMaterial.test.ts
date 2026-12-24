import { expect, it } from "vitest";
import townShader from "../engine/scene/townMesh.wgsl?raw";
import { buildRoadModel } from "./roadModels";
import { drapeRoad } from "./groundSeat";
import { PATTERN } from "./modelGeometry";

it("uses the same ground road material code and colour on every terrain for a given level", () => {
  for (const [kind, pattern] of [["path", PATTERN.track], ["dirt", PATTERN.ruts], ["stone", PATTERN.groundCobbles]] as const) {
    const a = drapeRoad(buildRoadModel([[0, 0], [24, 0]], kind), () => 10);
    const b = drapeRoad(buildRoadModel([[300, -400], [324, -400]], kind), (x) => 70 + x * 0.1);
    expect(new Set(a.facade.filter((_, i) => i % 4 === 3))).toEqual(new Set([pattern]));
    expect(b.facade).toEqual(a.facade);
    expect(b.colors).toEqual(a.colors);
    expect(b.indices).toEqual(a.indices);
  }
});

it("the road fragment does not read a fractional woodland flag or cut the ribbon into artificial strata", () => {
  // WGSL is exercised visually in WebGPU; protect the exact branch responsible for the old permanent shale patches.
  const fragment = townShader.slice(townShader.indexOf("fn fs("));
  const ribbon = fragment.slice(fragment.indexOf("if (isRoad) {"), fragment.indexOf("} else if (code == 38)"));
  expect(ribbon).toContain("road(v.c, code");
  expect(ribbon).not.toMatch(/\bv\.f\.w\b|\bforestTread\b/);
  expect(ribbon).toContain("stoneRibbon");
  expect(ribbon).toContain("nearRim");
});
it("receives the same common lighting as buildings, with normals seated onto the actual road slope", () => {
  const grade = (x: number, y: number) => 10 + x * 0.2 - y * 0.1;
  const flat = buildRoadModel([[0, 0], [24, 0]], "dirt");
  const hill = drapeRoad(flat, grade);
  const len = Math.hypot(-0.2, 0.1, 1);
  for (let i = 0; i < hill.normals.length; i += 3) {
    expect(hill.normals[i]).toBeCloseTo(-0.2 / len, 6);
    expect(hill.normals[i + 1]).toBeCloseTo(0.1 / len, 6);
    expect(hill.normals[i + 2]).toBeCloseTo(1 / len, 6);
  }
  expect(flat.normals.every((v,i)=>v === (i % 3 === 2 ? 1 : 0))).toBe(true);
  expect(hill.indices).toEqual(flat.indices);
  expect(townShader).toContain("modelLight(nEcef, model.u.xyz, s, model.params.x)");
  expect(townShader).toContain("cloudDim(v.shade)");
});