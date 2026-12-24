import { describe, expect, it } from "vitest";
import { readStarPack } from "./sky";

const catalogue = (): ArrayBuffer => {
  const heads = 48 * 48 * 6 + 1;
  const indexSize = (heads + 1) * 4;
  const data = new ArrayBuffer(8 + indexSize + 16);
  const words = new DataView(data);
  words.setUint32(0, 48, true);
  words.setUint32(4, indexSize, true);
  words.setUint32(8, heads, true);
  for (let i = 1; i < heads; i++) words.setUint32(8 + 4 * i, heads + 1, true);
  // One catalogue entry; all bins but the first are empty.
  return data;
};

describe("star pack fallback", () => {
  it("accepts a complete catalogue", () => {
    const data = catalogue();
    const { indexSize, catalogueSize } = readStarPack(data);
    expect(indexSize + catalogueSize + 8).toBe(data.byteLength);
  });

  it("rejects incomplete data and inconsistent shader bounds", () => {
    expect(() => readStarPack(new ArrayBuffer(4))).toThrow("Invalid star pack");
    const data = catalogue();
    const view = new DataView(data);
    view.setUint32(12, 0, true); // the second bin cannot precede the first
    expect(() => readStarPack(data)).toThrow("Invalid star bin order");
  });
});
