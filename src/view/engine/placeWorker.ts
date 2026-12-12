import { VectorTile } from "@mapbox/vector-tile";
import { PbfReader } from "pbf";
import { lang } from "../../i18n";
import { TILE_TIMEOUT_MS } from "../../world/nature";
import { readPlaceTile, type Place } from "./placeTile";

// Place names of one OpenMapTiles vector tile, read off the main thread (placeLabels.ts): the low-zoom tiles a view
// from afar asks for weigh a megabyte or more, and parsing a few of them at once stalled the page for 50-110 ms.

export type ToPlaceWorker = { id: number; url: string; z: number; x: number; y: number };
export type FromPlaceWorker = { id: number; ok: true; places: Place[] } | { id: number; ok: false; error: string };

interface Scope {
  onmessage: ((e: MessageEvent<ToPlaceWorker>) => void) | null;
  postMessage(msg: FromPlaceWorker): void;
}
const scope = self as unknown as Scope;

async function places({ url, z, x, y }: ToPlaceWorker): Promise<Place[]> {
  const res = await fetch(url, { signal: AbortSignal.timeout(TILE_TIMEOUT_MS) });
  if (res.status === 404 || res.status === 204) return []; // no features there, e.g. open ocean
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  const { layers } = new VectorTile(new PbfReader(await res.arrayBuffer()));
  return readPlaceTile(layers, z, x, y, lang);
}

scope.onmessage = (e) => {
  const msg = e.data;
  places(msg).then(
    (list) => scope.postMessage({ id: msg.id, ok: true, places: list }),
    (err) => scope.postMessage({ id: msg.id, ok: false, error: String(err) }),
  );
};
