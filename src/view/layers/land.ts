import { computed, signal, type ReadonlySignal } from "@preact/signals";
import type { Feature, FeatureCollection, GeoJsonProperties } from "geojson";
import { unit } from "../../map/life";
import { isCleared } from "../../sim/clearing";
import { fieldCentroid } from "../../sim/fields";
import type { ClientState } from "../../sim/types";
import { pointInPolygon } from "../../sim/zones";
import { frame, state } from "../../simClient";
import type { Frame } from "../../world/frame";
import { fieldDraft, selectedBuilding, selectedClearing } from "../selection";
import { tool } from "../../map/tools";
import type { View } from "../view";

// The land the player works: fields, clearings and the field being drawn, as GeoJSON in lng/lat. The engine
// (view/engine/gameLayers.ts) only decides how it looks.

const collection = (features: Feature[]): FeatureCollection => ({ type: "FeatureCollection", features });
const EMPTY = collection([]);

const polygon = (ring: [number, number][], props: GeoJsonProperties = {}): Feature => ({ type: "Feature", properties: props, geometry: { type: "Polygon", coordinates: [ring] } });

const closed = (pts: [number, number][], f: Frame): [number, number][] => {
  const ring = pts.map(([x, y]) => f.toLngLat(x, y));
  return [...ring, ring[0]];
};

// Burn marks share the terrain overlay. Rebuild only on changes to the scar
// or a recovery stage, never on a change of flame intensity or a camera move.
const scarKey = computed(() => {
  let key = "";
  for (const p of state.value?.fieldPatches ?? []) {
    if (p.burned) key += `${p.x},${p.y},${Math.floor(p.progress * 5)};`;
  }
  return key;
});
export const fireScars: ReadonlySignal<FeatureCollection> = computed(() => {
  const f = frame.value;
  if (!f || !scarKey.value) return EMPTY;
  const marks: Feature[] = [];
  for (const p of state.peek()?.fieldPatches ?? []) {
    if (!p.burned) continue;
    const ring: [number, number][] = [];
    const seed = Math.imul(p.x, 73856093) ^ p.y;
    const x = p.x + (unit(seed, 12) - 0.5) * p.r;
    const y = p.y + (unit(seed, 13) - 0.5) * p.r;
    for (let j = 0; j < 9; j++) {
      const a = (j + unit(seed, 10)) * Math.PI * 2 / 9;
      const r = p.r * (1.32 + 1.0 * unit(seed, j));
      ring.push([x + Math.cos(a) * r, y + Math.sin(a) * r]);
    }
    marks.push(polygon(closed(ring, f), { ash: (0.28 + unit(seed, 11) * 0.20) * (1 - p.progress) }));
  }
  return collection(marks);
});

// Clearings (`done`: cleared, drawn as meadow; otherwise an outline) and the percent labels of unfinished ones.
const clearingList = computed(() => state.value?.clearings ?? []);
// The same list while no clearing appeared, went or was finished: cutting moves `done` every tick, the shapes stay.
let drawnClearings: ClientState["clearings"] = [];
let drawnSig = "";
const clearingShapes = computed(() => {
  const list = clearingList.value;
  const sig = list.map((c) => `${c.id}:${isCleared(c) ? 1 : 0}`).join();
  if (sig !== drawnSig) {
    drawnSig = sig;
    drawnClearings = list;
  }
  return drawnClearings;
});
export const clearings: ReadonlySignal<FeatureCollection> = computed(() => {
  const f = frame.value;
  const list = clearingShapes.value;
  return f && list.length ? collection(list.map((c) => polygon(closed(c.pts, f), { id: c.id, done: isCleared(c) }))) : EMPTY;
});
export const clearingLabels: ReadonlySignal<FeatureCollection> = computed(() => {
  const f = frame.value;
  if (!f) return EMPTY;
  const out: Feature[] = [];
  for (const c of clearingList.value) {
    if (isCleared(c)) continue;
    const [x, y] = fieldCentroid(c);
    out.push({ type: "Feature", properties: { text: `${Math.floor((c.done / c.labor) * 100)} %` }, geometry: { type: "Point", coordinates: f.toLngLat(x, y) } });
  }
  return collection(out);
});

export const fieldDraftShape: ReadonlySignal<FeatureCollection> = computed(() => {
  const d = fieldDraft.value;
  const f = frame.value;
  if (!d || !f) return EMPTY;
  const lngLat = d.pts.map(([x, y]) => f.toLngLat(x, y));
  if (lngLat.length >= 3) return collection([polygon([...lngLat, lngLat[0]], { ok: d.ok })]);
  if (lngLat.length === 2) return collection([{ type: "Feature", properties: { ok: d.ok }, geometry: { type: "LineString", coordinates: lngLat } }]);
  return EMPTY;
});
export const fieldDraftPoints: ReadonlySignal<FeatureCollection> = computed(() => {
  const d = fieldDraft.value;
  const f = frame.value;
  if (!d || !f) return EMPTY;
  return collection(d.pts.map(([x, y]) => ({ type: "Feature", properties: {}, geometry: { type: "Point", coordinates: f.toLngLat(x, y) } })));
});

// Click selects an unfinished clearing while no tool is active (a building under the click wins, see buildings.ts).
export function attachClearingPick(view: View): void {
  view.on("click", (e) => {
    if (tool.value || e.original.defaultPrevented) return; // a resident took the click (view/engine/life.ts)
    const f = frame.peek();
    const [x, y] = f ? f.toLocal(e.lngLat[0], e.lngLat[1]) : [0, 0];
    const hit = f ? state.peek()?.clearings.find((c) => !isCleared(c) && pointInPolygon(x, y, c.pts)) : undefined;
    selectedClearing.value = hit?.id ?? null;
    if (hit) selectedBuilding.value = null;
  });
}
