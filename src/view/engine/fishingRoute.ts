import { CAST_DISTANCE as CAST } from "../../map/fishingPose";

export type XY = [number, number];

export interface FishingRoute {
  bank: XY;
  dir: XY;
  launch?: XY;
  spot?: XY;
}

const OPEN_WATER = 24;
const RAYS = 24;

/** Trace the first shoreline from the hut. Simulation fishing patches are only hints:
 * the rendered shoreline can differ, and a patch can be on the far side of an island. */
export function fishingRoute(
  door: XY,
  target: XY,
  index: number,
  preferBoat: boolean,
  waterAt: (x: number, y: number) => number | null,
  reach: number,
): FishingRoute | null {
  if ((waterAt(...door) ?? 1) >= 0.5) return null;
  const bearing = Math.atan2(target[1] - door[1], target[0] - door[0]);
  // Spread crews around a shared target, then search alternately to either side.
  const offset = (i: number) => (i % 2 ? 1 : -1) * Math.ceil(i / 2);
  const start = bearing + offset(index) * 0.21;
  let shore: FishingRoute | null = null;
  for (let i = 0; i < RAYS; i++) {
    const angle = start + offset(i) * (2 * Math.PI / RAYS);
    const dx = Math.cos(angle), dy = Math.sin(angle);
    const point = (d: number): XY => [door[0] + dx * d, door[1] + dy * d];
    const sample = (d: number, side = 0) => waterAt(door[0] + dx * d - dy * side, door[1] + dy * d + dx * side);
    const wet = (d: number, side = 0) => (sample(d, side) ?? 0) >= 0.5;

    let d = 1;
    while (d <= reach && (sample(d) ?? 1) < 0.5) d++;
    if (d > reach || !wet(d)) continue;
    // The last dry sample leaves the fisher just inland. Check the cast on
    // this same stretch of water, even when a second pool lies close behind it.
    const bank = d - 1;
    if (bank + CAST > reach || !wet(d + 1) || !wet(d + 2) || !wet(bank + CAST)) continue;
    const route: FishingRoute = { bank: point(bank), dir: [dx, dy] };
    if (!preferBoat) return route;
    shore ??= route;
    if (d + OPEN_WATER > reach) continue;

    // Leave room for the stern at launch and the full oar sweep underway.
    // A long ray along a narrow stream alone does not qualify as open water.
    const spot = d + OPEN_WATER - CAST;
    if (wet(spot) && clearChannel(d, wet)) return { ...route, launch: point(d + 2), spot: point(spot) };
  }
  return shore;
}

function clearChannel(edge: number, wet: (d: number, side?: number) => boolean): boolean {
  for (let m = 2; m <= OPEN_WATER; m++) {
    const d = edge + m;
    if (!wet(d) || !wet(d, -1) || !wet(d, 1)) return false;
    if (m < 6 || m % 2 !== 0) continue;
    if (!wet(d, -3) || !wet(d, 3) || !wet(d, -6) || !wet(d, 6)) return false;
  }
  return true;
}
