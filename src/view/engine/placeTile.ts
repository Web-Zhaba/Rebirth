import type { VectorTileFeature } from "@mapbox/vector-tile";
import { tileToLngLat } from "../../engine/geo/mercator";
import type { Lang } from "../../i18n";
import { isNatureWaterway, localizedMapName } from "../../world/nature";
import { labelPriority, PLACE_CLASSES, type LabelClass, type PlaceClass } from "./labelLayout";

export interface Place {
  key: string;
  name: string;
  cls: LabelClass;
  priority: number;
  lng: number;
  lat: number;
  group?: string;
}

type Point = { x: number; y: number };
type LabelFeature = Pick<VectorTileFeature, "type" | "properties"> & { loadGeometry(): Point[][] };
type LabelLayer = { extent: number; length: number; feature(i: number): LabelFeature };

// Use the arc-length midpoint of the longest part whose midpoint belongs to this tile. A midpoint of
// vertices or of the bounding box can land far from the water, particularly in a winding river.
function waterAnchor(lines: readonly (readonly Point[])[], contains: (pt: Point) => boolean): Point | undefined {
  let best: Point | undefined;
  let length = 0;
  for (const line of lines) {
    const ends = [0];
    for (let i = 1; i < line.length; i++) ends.push(ends[i - 1] + Math.hypot(line[i].x - line[i - 1].x, line[i].y - line[i - 1].y));
    const total = ends[ends.length - 1];
    if (total <= length) continue;
    const i = ends.findIndex((end) => end >= total / 2);
    const a = line[i - 1];
    const b = line[i];
    const t = (total / 2 - ends[i - 1]) / (ends[i] - ends[i - 1]);
    const p = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
    if (contains(p)) {
      best = p;
      length = total;
    }
  }
  return best;
}

const WATER_CLASSES = new Set(["lake", "sea", "ocean", "bay", "strait"]);
const NATURAL_PRIORITY = { river: 1200, water: 1150, peak: 1250 } as const;

export function readPlaceTile(layers: Record<string, LabelLayer | undefined>, z: number, x: number, y: number, language: Lang): Place[] {
  const out: Place[] = [];
  const formatElevation = new Intl.NumberFormat(language, { maximumFractionDigits: 0 });
  for (const source of ["place", "waterway", "water_name", "mountain_peak"] as const) {
    const layer = layers[source];
    if (!layer) continue;
    const contains = (p: Point) => p.x >= 0 && p.y >= 0 && p.x < layer.extent && p.y < layer.extent;
    for (let i = 0; i < layer.length; i++) {
      const f = layer.feature(i);
      const p = f.properties;
      let cls: LabelClass;
      if (source === "place") {
        if (f.type !== 1 || !PLACE_CLASSES.includes(p.class as PlaceClass)) continue;
        cls = p.class as PlaceClass;
      } else if (source === "waterway") {
        if (f.type !== 2 || !isNatureWaterway(p) || (p.class === "stream" && z < 13)) continue;
        cls = "river";
      } else if (source === "water_name") {
        if ((f.type !== 1 && f.type !== 2) || typeof p.class !== "string" || !WATER_CLASSES.has(p.class)) continue;
        cls = "water";
      } else {
        if (f.type !== 1 || (p.class !== "peak" && p.class !== "volcano")) continue;
        cls = "peak";
      }
      const name = localizedMapName(p, language);
      if (!name) continue;
      const rank = typeof p.rank === "number" && Number.isFinite(p.rank) ? p.rank : 99;
      if (cls === "peak" && z < 10 && rank > 3) continue;
      const geom = f.loadGeometry();
      const pt = f.type === 2 ? waterAnchor(geom, contains) : geom[0]?.[0];
      if (!pt || !contains(pt)) continue; // buffer belongs to neighbouring tiles
      const { lng, lat } = tileToLngLat(z, x, y, pt.x / layer.extent, pt.y / layer.extent);
      const key = `${cls}|${name}|${lng.toFixed(4)}|${lat.toFixed(4)}`;
      const priority = cls === "peak" || cls === "river" || cls === "water" ? NATURAL_PRIORITY[cls] + (cls === "peak" ? rank : 0) : labelPriority(cls, rank);
      const label: Place = { key, name, cls, priority, lng, lat };
      if (cls === "river" || cls === "water") label.group = `${cls}|${name}`;
      if (cls === "peak" && typeof p.ele === "number" && Number.isFinite(p.ele)) {
        label.name = `${name} · ${formatElevation.format(p.ele)} ${language === "ru" ? "м" : "m"}`;
      }
      out.push(label);
    }
  }
  return out;
}
