import { makeFrame } from "./frame";
import { loadOldWorld, OLDWORLD_ZOOM, type Foundation, type Street } from "./oldworld";
import { metersPerPixel } from "./mercator";

// A village reuses these bounded observations for growth. Do not mix them into
// the player's excavation records or save an invented building as an OSM find.
type MapLayout = { streets: Street[]; foundations: Foundation[] };
const maps = new Map<string, Promise<MapLayout>>();
export async function neighborMapAt(lat: number, lng: number, population: number, frontier = 0): Promise<MapLayout | undefined> {
  const base = population > 45 ? 550 : 340;
  // Request the next ring only when the frontier reaches it. Bound the tile
  // count even near the poles; absent observations never turn into traced streets.
  const cap = Math.max(base, Math.min(2048, Math.floor(2 * 256 * metersPerPixel(lat, OLDWORLD_ZOOM))));
  const radius = Math.max(base, Math.min(cap, Math.ceil((frontier + 160) / 256) * 256));
  const key = [lat, lng, radius].join("|");
  let load = maps.get(key);
  if (!load) {
    load = loadOldWorld(makeFrame(lat, lng), [{ x: 0, y: 0, r: radius }]).then(({ streets, foundations }) => ({ streets, foundations }));
    if (maps.size >= 16) maps.delete(maps.keys().next().value!);
    maps.set(key, load);
  }
  try { return await load; }
  catch {
    // The historical layer is optional; the independent land and DEM surveys are not.
    if (maps.get(key) === load) maps.delete(key);
    return undefined;
  }
}
