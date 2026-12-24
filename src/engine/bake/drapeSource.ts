import { VectorTile } from "@mapbox/vector-tile";
import { PbfReader } from "pbf";
import { TILE_TIMEOUT_MS } from "../../world/nature";
import { vectorTileUrl } from "../../world/tiles";
import { parseSource, type DrapeSource } from "./drape";
export class HttpError extends Error {
  constructor(readonly status: number) {
    super(`HTTP ${status}`);
  }
}

const SOURCES = 48;
const sources = new Map<string, Promise<DrapeSource>>(); // insertion order = LRU order
// Shared by the pages under one source tile, so it is not aborted with any one job; a cancelled job just drops its page.
export function source(z: number, x: number, y: number): Promise<DrapeSource> {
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
  // Keep a verified absence in the bounded cache. Otherwise each fine subpage
  // would fetch the same absent vector source again.
  p.catch(err => {
    if (!(err instanceof HttpError && (err.status===404 || err.status===410)) && sources.get(key)===p) sources.delete(key);
  });
  while (sources.size > SOURCES) sources.delete(sources.keys().next().value!);
  return p;
}

