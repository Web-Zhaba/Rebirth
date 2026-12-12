import { describe, expect, it } from "vitest";
import { tileKey } from "../geo/mercator";
import { COVER_BLOCKS, DRAPE_SIZE } from "./drape";
import { decodeOverview } from "./overview";
import { BLOCKS, PAGE_SIZE } from "./terrarium";

function pack(): ArrayBuffer {
  const terrain = (PAGE_SIZE ** 2 + BLOCKS ** 2 * 2 + 2) * 4;
  const pixels = DRAPE_SIZE ** 2;
  const buffer = new ArrayBuffer(12 + terrain + pixels * 5 + COVER_BLOCKS ** 2 * 5 * 4);
  const view = new DataView(buffer);
  view.setUint32(0, 0x52424f31); // RBO1
  view.setUint32(4, 1, true);
  view.setUint8(11, 3);
  view.setFloat32(12, -4.25, true);
  view.setFloat32(12 + terrain - 8, -100, true);
  view.setFloat32(12 + terrain - 4, 123, true);
  view.setUint8(12 + terrain + 3, 255);
  view.setUint8(12 + terrain + pixels * 4, 7);
  view.setFloat32(12 + terrain + pixels * 5, 0.5, true);
  return buffer;
}

describe("bundled overview", () => {
  it("reads the existing DEM and drape page layouts from the same tile", () => {
    const { heights: [dem], drapes: [drape] } = decodeOverview(pack());
    expect(dem).toMatchObject({ key: tileKey(0, 0, 0), min: -100, max: 123 });
    expect(dem.heights[0]).toBe(-4.25);
    expect(drape.key).toBe(dem.key);
    expect(drape.rgba[3]).toBe(255);
    expect(drape.cover[0]).toBe(7);
    expect(drape.blocks[0]).toBe(0.5);
  });

  it("rejects an invalid tile or a truncated payload", () => {
    const buffer = pack();
    expect(() => decodeOverview(buffer.slice(0, -1))).toThrow("Invalid overview size");
    new DataView(buffer).setUint8(9, 1);
    expect(() => decodeOverview(buffer)).toThrow("Invalid overview header");
  });
});
