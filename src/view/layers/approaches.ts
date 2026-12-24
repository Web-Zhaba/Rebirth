import { computed } from "@preact/signals";
import { buildings, frame, roads, state, zones } from "../../simClient";
import { frontageApproaches } from "./approachGeometry";

// Don't re-route every building on a weather/stock tick or every time a crew places another stone.
const builtRoadShape = computed(() => {
  const g = roads.value;
  return !g ? "" : Object.values(g.edges).filter(e => e.done >= e.labor)
    .map(e => `${e.id}:${e.kind}:${g.nodes[e.a].x},${g.nodes[e.a].y},${g.nodes[e.b].x},${g.nodes[e.b].y}`).join(";");
});
const solids = computed(() => Object.values(buildings.value ?? {}).filter(b => b.state !== "planned")
  .map(b => [b.id, b.template, b.side, b.lot.angle, b.lot.d, b.lot.cx, b.lot.cy, b.door, ...b.footprint].join("/")).join(";"));
const huts = computed(() => (state.value?.shelters ?? []).map(h => [h.id, h.x, h.y, h.angle].join(",")).join(";"));
const survey = computed(() => state.value?.wildland);
const terrain = computed(() => zones.value?.terrain);
const fields = computed(() => zones.value?.fields);
export const approaches = computed(() => {
  void frame.value; void solids.value; void huts.value; void survey.value; void terrain.value; void fields.value;
  if (!builtRoadShape.value) return [];
  const st = state.peek();
  return st ? frontageApproaches(st) : [];
});
