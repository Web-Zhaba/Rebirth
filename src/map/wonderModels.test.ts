import { expect, it } from "vitest";
import { WONDERS, type WonderId } from "../world/wonders";
import { wonderModel } from "./wonderModels";

it.each(Object.keys(WONDERS) as WonderId[])("builds a complete metric mesh at %s", (id) => {
  const model = wonderModel(id);
  const vertices = model.positions.length / 3;
  expect(vertices).toBeGreaterThan(0);
  expect(model.positions.every(Number.isFinite)).toBe(true);
  expect(model.normals.every(Number.isFinite)).toBe(true);
  expect(model.colors.length).toBe(model.positions.length);
  expect(model.normals.length).toBe(model.positions.length);
  expect(Math.max(...model.indices)).toBeLessThan(vertices);
  expect(Math.min(...model.indices)).toBeGreaterThanOrEqual(0);
  expect(model.indices.length % 3).toBe(0);
});

it.each([
  ["ahuTongariki", 11.25], ["elCastillo", 30], ["greatZimbabwe", 10.6], ["borobudur", 35],
] as const)("keeps the %s silhouette at its metric scale and inside its clearing", (id, height) => {
  const { positions } = wonderModel(id);
  let top = 0, footprint = 0;
  for (let i = 0; i < positions.length; i += 3) {
    footprint = Math.max(footprint, Math.hypot(positions[i], positions[i + 1]));
    top = Math.max(top, positions[i + 2]);
  }
  expect(top).toBeCloseTo(height, 1);
  expect(footprint).toBeLessThan(WONDERS[id].clearing);
});
