import { DrapeBakeCache } from "./drapeBakeCache";
import { VectorTile } from "@mapbox/vector-tile";
import { PbfReader } from "pbf";
import { loadBiomeMap, type BiomeMap } from "../../world/biomes";
import { TILE_TIMEOUT_MS } from "../../world/nature";
import { vectorTileUrl } from "../../world/tiles";
import { biomeBase, coverBlocks, DRAPE_SIZE, packDrape, paintDrape, parseSource, rasterCover, sourceOf, type DrapeSource } from "./drape";
import { buildShoreDistance, SHORE_SIZE } from "./shoreDistance";

// Drape bake job (bake/drape.ts): fetch the page's OpenMapTiles source tile (cached here: the 16 pages under a z12 tile
// share it), paint the biome base, colour and water mask, rasterise the vegetation cover, hand the pixels back transferred. Same request protocol as the DEM worker.

export type DrapeRequest = { type: "load"; id: number; z: number; x: number; y: number } | { type: "cancel"; id: number };

export type DrapeResponse =
  | { id: number; ok: true; rgba: Uint8Array<ArrayBuffer>; cover: Uint8Array<ArrayBuffer>; shore?: Uint8Array<ArrayBuffer>; blocks: Float32Array<ArrayBuffer>; cached?: boolean; ms: number }
  | { id: number; ok: false; status: number; error: string };

const scope = self as unknown as {
  onmessage: ((e: MessageEvent<DrapeRequest>) => void) | null;
  postMessage(msg: DrapeResponse, transfer?: Transferable[]): void;
};

class HttpError extends Error {
  constructor(readonly status: number) {
    super(`HTTP ${status}`);
  }
}

const SOURCES = 48;
const sources = new Map<string, Promise<DrapeSource>>(); // insertion order = LRU order
const baked = new DrapeBakeCache();
const jobs = new Map<number, AbortController>();
const colour = new OffscreenCanvas(DRAPE_SIZE, DRAPE_SIZE).getContext("2d", { willReadFrequently: true })!;
const water = new OffscreenCanvas(DRAPE_SIZE, DRAPE_SIZE).getContext("2d", { willReadFrequently: true })!;
const paddedWater = new OffscreenCanvas(SHORE_SIZE, SHORE_SIZE).getContext("2d", { willReadFrequently: true })!;
// Without the biome map (failed to load) pages fall back to the meadow fill rather than failing.
const biomes: Promise<BiomeMap | null> = loadBiomeMap().catch((err) => {
  console.error("[engine] biome map", err);
  return null;
});

// Shared by the pages under one source tile, so it is not aborted with any one job; a cancelled job just drops its page.
function source(z: number, x: number, y: number): Promise<DrapeSource> {
  const key = `${z}/${x}/${y}`;
  let p = sources.get(key);
  if (p) {
    sources.delete(key);
    sources.set(key, p);
    return p;
  }
  p = (async () => {
    const url = await vectorTileUrl(z, x, y);
    const res = await fetch(url, { signal: AbortSignal.timeout(TILE_TIMEOUT_MS) });
    // No tile (204/404): open ocean far from any coast. Reported as missing, so the ancestor page (which has the ocean
    // polygon) stands in instead of a meadow-coloured sea.
    if (res.status === 204) throw new HttpError(404);
    if (!res.ok) throw new HttpError(res.status);
    return parseSource(new VectorTile(new PbfReader(await res.arrayBuffer())));
  })();
  sources.set(key, p);
  p.catch(() => sources.get(key) === p && sources.delete(key));
  while (sources.size > SOURCES) sources.delete(sources.keys().next().value!);
  return p;
}

scope.onmessage = (e: MessageEvent<DrapeRequest>) => {
  const m = e.data;
  if (m.type === "cancel") {
    jobs.get(m.id)?.abort();
    return;
  }
  void load(m.id, m.z, m.x, m.y);
};

async function load(id: number, z: number, x: number, y: number): Promise<void> {
  const t0 = performance.now();
  const abort = new AbortController();
  jobs.set(id, abort);
  try {
    const key = `${z}/${x}/${y}`;
    const hit = await baked.get(key);
    if (abort.signal.aborted) throw new DOMException("aborted", "AbortError");
    if (hit) {
      // The shore and RGBA views in a cache hit share one transient backing store.
      scope.postMessage({ id, ok: true, ...hit, ms: performance.now() - t0, cached: true },
        [hit.rgba.buffer, hit.cover.buffer, hit.blocks.buffer]);
      return;
    }
    const s = sourceOf(z, x, y);
    const [src, map] = await Promise.all([source(s.z, s.x, s.y), biomes]);
    if (abort.signal.aborted) throw new DOMException("aborted", "AbortError");
    const base = map && new ImageData(biomeBase(map, z, x, y), DRAPE_SIZE, DRAPE_SIZE);
    const bakeShore = z >= 10;
    paintDrape(colour, water, src, z, x, y, base, bakeShore ? paddedWater : null);
    const mask = water.getImageData(0, 0, DRAPE_SIZE, DRAPE_SIZE).data;
    const rgba = packDrape(colour.getImageData(0, 0, DRAPE_SIZE, DRAPE_SIZE).data, mask);
    const cover = rasterCover(src, z, x, y, mask);
    const blocks = coverBlocks(cover);
    const shore = bakeShore ? buildShoreDistance(paddedWater.getImageData(0, 0, SHORE_SIZE, SHORE_SIZE).data, x, y, 2 ** s.dz) : undefined;
    const transfer = [rgba.buffer, cover.buffer, blocks.buffer];
    if (shore) transfer.push(shore.buffer);
    const result = { id, ok: true as const, rgba, cover, shore, blocks, ms: performance.now() - t0 };
    void baked.put(key, result);
    scope.postMessage(result, transfer);
  } catch (err) {
    const status = abort.signal.aborted ? -1 : err instanceof HttpError ? err.status : 0;
    scope.postMessage({ id, ok: false, status, error: String(err) } satisfies DrapeResponse);
  } finally {
    jobs.delete(id);
  }
}
