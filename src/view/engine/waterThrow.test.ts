import { expect, it } from "vitest";
import { wallRange } from "./waterThrow";

it("splashes just outside the nearest wall and ignores edges behind the thrower", () => {
  const outline: [number, number][] = [[-4, 3], [4, 3], [4, 5], [-4, 5]];
  expect(wallRange(0, 0, 0, 1, outline)).toBeCloseTo(2.87);
  expect(wallRange(0, 0, 0.6, 0.8, outline)).toBeCloseTo(3.62);
  expect(wallRange(0, 0, 0, -1, outline)).toBeCloseTo(5.87);
  expect(wallRange(0, 0, 0, 1, [])).toBeCloseTo(5.87);
});
