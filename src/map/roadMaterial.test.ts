import { expect, it } from "vitest";
import townShader from "../engine/scene/townMesh.wgsl?raw";
import { buildRoadModel } from "./roadModels";
import { drapeRoad } from "./groundSeat";
import { PATTERN } from "./modelGeometry";

it("uses the same ground road material code and colour on every terrain for a given level", () => {
  for (const [kind, pattern] of [["path", PATTERN.track], ["dirt", PATTERN.ruts], ["stone", PATTERN.cobbles]] as const) {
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
  expect(ribbon).not.toMatch(/\bv\.f\.w\b|\bdiscard\b/);
});