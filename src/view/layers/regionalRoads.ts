import { computed } from "@preact/signals";
import type { FeatureCollection } from "geojson";
import { state } from "../../simClient";
import { regionalBridgeKind } from "../../roadStandards";

const links = computed(() => state.value?.region?.links);

// A single date-line crossing must not become a 360-degree chord in the overlay raster.
function unwrap(line: [number, number][]): [number, number][] {
  let lon = line[0][0];
  return line.map(([lng, lat]) => {
    lon = lng + 360 * Math.round((lon - lng) / 360);
    return [lon, lat];
  });
}

export const regionalRoadLines = computed<FeatureCollection>(() => ({
  type: "FeatureCollection",
  features: (links.value ?? []).flatMap((l) => l.sections.map((s) => ({
    type: "Feature" as const,
    properties: { level: l.level, bridge: s.bridge, ...(s.bridge && l.source === "generated" && {model: regionalBridgeKind(l.level)}), from: l.from, to: l.to },
    geometry: { type: "LineString" as const, coordinates: unwrap(s.points) },
  }))),
}));
