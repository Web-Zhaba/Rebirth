import { tileKey } from "../geo/mercator";
import type { DemPage } from "../stream/demStream";
import type { DrapePage } from "../terrain/drapePages";
import { COVER_BLOCKS, DRAPE_SIZE } from "./drape";
import { BLOCKS, PAGE_SIZE } from "./terrarium";

export const OVERVIEW_ZOOM = 0;
const PIXELS = DRAPE_SIZE ** 2;
const MAGIC = 0x52424f31; // RBO1
const PACK_BYTES = 12 + (PAGE_SIZE ** 2 + BLOCKS ** 2 * 2 + 2) * 4 + PIXELS * 5 + COVER_BLOCKS ** 2 * 5 * 4;

interface Overview {
  heights: DemPage[];
  drapes: DrapePage[];
}

// The header identifies one z0/0/0 tile with both live worker payloads. Floats are little-endian.
export function decodeOverview(buffer: ArrayBuffer): Overview {
  if (buffer.byteLength !== PACK_BYTES) throw new Error("Invalid overview size");
  const view = new DataView(buffer);
  if (view.getUint32(0) !== MAGIC || view.getUint32(4, true) !== 1 || view.getUint32(8) !== 3) {
    throw new Error("Invalid overview header");
  }
  let offset = 12;
  function floats(length: number): Float32Array<ArrayBuffer> {
    const data = new Float32Array(buffer, offset, length).slice();
    offset += length * 4;
    return data;
  }
  function bytes(length: number): Uint8Array<ArrayBuffer> {
    const data = new Uint8Array(buffer, offset, length).slice();
    offset += length;
    return data;
  }
  const key = tileKey(OVERVIEW_ZOOM, 0, 0);
  const heights = floats(PAGE_SIZE ** 2);
  const blocks = floats(BLOCKS ** 2 * 2);
  const min = view.getFloat32(offset, true);
  const max = view.getFloat32(offset + 4, true);
  offset += 8;
  return {
    heights: [{ key, heights, blocks, min, max }],
    drapes: [{ key, rgba: bytes(PIXELS * 4), cover: bytes(PIXELS), blocks: floats(COVER_BLOCKS ** 2 * 5) }],
  };
}

export async function loadOverview(): Promise<Overview | null> {
  try {
    // A .gz extension lets some static servers add Content-Encoding and decode the pack before it reaches us.
    const url = new URL("./overview.pack", import.meta.url);
    const response = await fetch(url, { signal: AbortSignal.timeout(4000) });
    if (!response.ok || !response.body) return null;
    const decoded = response.body.pipeThrough(new DecompressionStream("gzip"));
    return decodeOverview(await new Response(decoded).arrayBuffer());
  } catch {
    // The ordinary tile streams supply the same coarse pages if the bundled asset cannot be read.
    return null;
  }
}
