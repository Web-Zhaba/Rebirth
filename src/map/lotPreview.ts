import { L } from "../i18n";
import type { BuildingTemplate } from "../sim/buildings";
import type { Frame } from "../world/frame";

type Pt = [number, number];

export const NO_FRONTAGE = L("Здесь нет места вдоль дороги", "No room along the road here");

// An unsnapped preview is a silhouette, never a buildable lot.
export function unsnappedFootprint(t: Pick<BuildingTemplate, "along" | "deep">, [x, y]: Pt): Pt[] {
  const w = t.along / 2;
  const d = t.deep / 2;
  return [[x - w, y - d], [x + w, y - d], [x + w, y + d], [x - w, y + d]];
}

export function previewPolygon(frame: Frame, pts: readonly Pt[], properties: Record<string, unknown> = {}): GeoJSON.Feature<GeoJSON.Polygon> {
  const coordinates = pts.map(([x, y]) => frame.toLngLat(x, y));
  return { type: "Feature", properties, geometry: { type: "Polygon", coordinates: [[...coordinates, coordinates[0]]] } };
}
