import { describe, expect, it } from "vitest";
import { DrapeBakeCache } from "./drapeBakeCache";
import { COVER_BLOCKS, COVER_CHANNELS, DRAPE_SIZE } from "./drape";

describe("session drape cache", () => {
  const size = DRAPE_SIZE ** 2;
  const pixels = { rgba: new Uint8Array(4 * size).fill(90), cover: new Uint8Array(size).fill(51),
    blocks: new Float32Array(COVER_BLOCKS ** 2 * COVER_CHANNELS).fill(.3125) };
  it("restores byte-exact raster, shore and CPU data without retaining the decompressed allocation", async () => {
    const cache = new DrapeBakeCache(), shore = new Uint8Array(size).fill(42);
    await cache.put("12/7/8", { ...pixels, shore });
    const got = await cache.get("12/7/8");
    expect(got?.shore?.[1234]).toBe(42);
    expect(got?.rgba[1234]).toBe(90);
    expect(got?.cover[1234]).toBe(51);
    expect(got?.blocks[123]).toBe(.3125);
    expect(got?.cover.buffer.byteLength).toBe(size);
    expect(got?.blocks.buffer.byteLength).toBe(pixels.blocks.byteLength);
    expect(cache.bytes).toBeLessThan(size);
  });
  it("evicts by key and byte budget rather than keeping a long flight in memory", async () => {
    const cache = new DrapeBakeCache(4096, 1);
    await cache.put("first", pixels);
    await cache.put("second", pixels);
    expect(await cache.get("first")).toBeNull();
    expect((await cache.get("second"))?.shore).toBeUndefined();
    const tiny = new DrapeBakeCache(1);
    await tiny.put("big", pixels);
    expect(tiny.bytes).toBe(0);
  });
});
