import { lang } from "../i18n";
import { pointInRing } from "../sim/excavation";
import { foundationIndex } from "../sim/foundationLots";
import { memoLast } from "../sim/memo";
import type { Finds, FoundFoundation } from "../sim/types";
import { distToSegment } from "../world/landcover";
import { distToPolyline, HINT_BAND, type NamedStreet } from "../world/oldworld";

const EDGE_MARGIN = 0.02; // m: finds and footprints are rounded to centimetres in the save
const byNumber = new Intl.Collator(lang, { numeric: true });

function onFootprint(x: number, y: number, ring: FoundFoundation["ring"]): boolean {
  if (pointInRing(x, y, ring)) return true;
  return ring.some(([ax, ay], i) => {
    const [bx, by] = ring[(i + 1) % ring.length];
    return distToSegment(x, y, ax, ay, bx, by) <= EDGE_MARGIN;
  });
}

function nearbyStreet(ring: FoundFoundation["ring"], finds: Finds, addressStreets: readonly NamedStreet[]): string | undefined {
  const perimeter = [...ring, ring[0]];
  let street: string | undefined;
  let best = HINT_BAND;
  const measure = (name: string, line: NamedStreet["pts"]) => {
    // The facade is more useful than the centroid for wide or deep buildings.
    const fromHouse = ring.reduce((d, [x, y]) => Math.min(d, distToPolyline(x, y, line)), Infinity);
    const distance = line.reduce((d, [x, y]) => Math.min(d, distToPolyline(x, y, perimeter)), fromHouse);
    if (distance < best) {
      street = name;
      best = distance;
    }
  };
  for (const { name, pts } of addressStreets) measure(name, pts);
  for (const { name, lines } of finds.streets) for (const line of lines ?? []) measure(name, line);
  return street;
}

// An address point belongs to the only footprint that holds it. The street is a separate map-derived hint.
export const foundationAddress = memoLast((site: FoundFoundation, finds: Finds, addressStreets: readonly NamedStreet[] = []) => {
  if (site.ghost) return null;
  const index = foundationIndex(finds.foundations);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of site.ring) {
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    x1 = Math.max(x1, x);
    y1 = Math.max(y1, y);
  }
  const numbers = new Set<string>();
  for (const { kind, name, x, y } of finds.features ?? []) {
    if (kind !== "number" || !name || numbers.has(name) || x < x0 - EDGE_MARGIN || y < y0 - EDGE_MARGIN || x > x1 + EDGE_MARGIN || y > y1 + EDGE_MARGIN) continue;
    if (!onFootprint(x, y, site.ring)) continue;
    const candidates = index.near(x - EDGE_MARGIN, y - EDGE_MARGIN, x + EDGE_MARGIN, y + EDGE_MARGIN);
    if (candidates.some(({ f }) => f.id !== site.id && onFootprint(x, y, f.ring))) continue;
    numbers.add(name);
  }
  const street = nearbyStreet(site.ring, finds, addressStreets);
  if (!numbers.size && !street) return null;
  return { numbers: [...numbers].sort(byNumber.compare), street };
});
