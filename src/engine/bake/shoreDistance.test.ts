import { describe, expect, it } from "vitest";
import { DRAPE_SIZE } from "./drape";
import { buildShoreDistance, SHORE_PAD, SHORE_SIZE } from "./shoreDistance";

function mask(alphaAt: (x: number, y: number) => number) {
  const pixels = new Uint8ClampedArray(SHORE_SIZE * SHORE_SIZE * 4);
  for (let y = 0; y < SHORE_SIZE; y++) {
    for (let x = 0; x < SHORE_SIZE; x++) {
      pixels[(y * SHORE_SIZE + x) * 4] = alphaAt(x - SHORE_PAD, y - SHORE_PAD);
    }
  }
  return pixels;
}

function texels(field: Uint8Array, x: number, y: number) {
  return (field[y * DRAPE_SIZE + x] / 255) * SHORE_PAD;
}

describe("shore distance", () => {
  it("finds a shore in padding and agrees across a boundary inside the source tile", () => {
    const edge = DRAPE_SIZE + 3;
    const left = buildShoreDistance(mask((x) => x < edge ? 255 : 0), 10, 10, 2)!;
    const right = buildShoreDistance(mask((x) => x + DRAPE_SIZE < edge ? 255 : 0), 11, 10, 2)!;
    expect(texels(left, DRAPE_SIZE - 1, 100)).toBeCloseTo(3.5, 1);
    expect(texels(right, 0, 100)).toBeCloseTo(2.5, 1);
    expect(texels(right, 2, 100)).toBeCloseTo(0.5, 1);
    expect(left[100 * DRAPE_SIZE]).toBe(255);
  });

  it("does not use clipped source edges or the padded canvas boundary as land", () => {
    const clipped = mask((x, y) => x >= 0 && x < DRAPE_SIZE && y >= 0 && y < DRAPE_SIZE ? 255 : 0);
    expect(buildShoreDistance(clipped, 7, 3, 1)).toBeUndefined();
    expect(buildShoreDistance(mask(() => 0), 7, 3, 1)).toBeUndefined();
  });

  it("starts the distance at subtexel water coverage and follows diagonal shores", () => {
    const field = buildShoreDistance(mask((x, y) => x < 40 && y < 40 ? 127 : 255), 7, 3, 1)!;
    expect(field[39 * DRAPE_SIZE + 39]).toBe(0);
    expect(texels(field, 40, 40)).toBeCloseTo(Math.SQRT2, 1);
    const antialiased = buildShoreDistance(mask((x) => x < 40 ? 0 : x === 40 ? 192 : 255), 7, 3, 1)!;
    expect(texels(antialiased, 40, 50)).toBeCloseTo(0.25, 1);
    expect(texels(antialiased, 41, 50)).toBeCloseTo(1.25, 1);
  });
});
