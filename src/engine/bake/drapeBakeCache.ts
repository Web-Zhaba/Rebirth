import { COVER_BLOCKS, COVER_CHANNELS, DRAPE_SIZE } from "./drape";

export interface BakedPixels {
  rgba: Uint8Array<ArrayBuffer>;
  cover: Uint8Array<ArrayBuffer>;
  blocks: Float32Array<ArrayBuffer>;
  shore?: Uint8Array<ArrayBuffer>;
}
const PIXELS = DRAPE_SIZE * DRAPE_SIZE;
const FLOATS = COVER_BLOCKS * COVER_BLOCKS * COVER_CHANNELS;

// A worker lifetime fixes the tileset URL, biome and baker revision. A bounded cache of
// final pixels lets an evicted GPU layer return without fetching or rasterising it again.
// No new persistent storage and no extra GPU texture. Compression never blocks an upload.
export class DrapeBakeCache {
  private readonly entries = new Map<string, Blob>();
  private compressing = 0;
  bytes = 0;

  constructor(private readonly maxBytes = 12 * 1024 * 1024, private readonly maxKeys = 384) {}

  async put(key: string, page: BakedPixels): Promise<void> {
    if (this.compressing >= 8 || typeof CompressionStream === "undefined" || typeof DecompressionStream === "undefined") return;
    this.compressing++;
    try {
      // Snapshot the payload before the transferable buffers leave the worker.
      const source = new Blob([page.rgba, page.cover, page.blocks, ...(page.shore ? [page.shore] : [])]);
      const packed = await new Response(source.stream().pipeThrough(new CompressionStream("deflate"))).blob();
      this.remove(key);
      this.entries.set(key, packed);
      this.bytes += packed.size;
      while (this.bytes > this.maxBytes || this.entries.size > this.maxKeys) this.remove(this.entries.keys().next().value!);
    } catch {
      // A cache miss costs a bake. Never let a compression failure break a live page.
    } finally {
      this.compressing--;
    }
  }

  async get(key: string): Promise<BakedPixels | null> {
    const packed = this.entries.get(key);
    if (!packed) return null;
    this.entries.delete(key);
    this.entries.set(key, packed);
    try {
      const data = await new Response(packed.stream().pipeThrough(new DecompressionStream("deflate"))).arrayBuffer();
      const end = 5 * PIXELS + 4 * FLOATS;
      if (data.byteLength !== end && data.byteLength !== end + PIXELS) throw Error("Invalid cached drape length");
      // Only coverage/classes and the block summary live on after upload. Small, independent
      // buffers prevent a retained typed-array view from holding the full decompressed raster.
      return {
        rgba: new Uint8Array(data, 0, 4 * PIXELS),
        cover: new Uint8Array(data, 4 * PIXELS, PIXELS).slice(),
        blocks: new Float32Array(data, 5 * PIXELS, FLOATS).slice(),
        shore: data.byteLength > end ? new Uint8Array(data, end, PIXELS) : undefined,
      };
    } catch {
      if (this.entries.get(key) === packed) this.remove(key);
      return null;
    }
  }

  private remove(key: string): void {
    this.bytes -= this.entries.get(key)?.size ?? 0;
    this.entries.delete(key);
  }
}
