import { edgeFrame, facadeDirection, frontEdge, type PlanPoint as Pt } from "../../buildings/facade";
import { BUILDINGS } from "../../sim/buildings";
import { footRoutes } from "../../sim/footRoutes";
import { lotFront } from "../../sim/people";
import { roadNet } from "../../sim/roadNetCache";
import { ROAD_KINDS } from "../../sim/roads";
import { shelterDoor, shelterPoint, shelterRing, SHELTER_HALF_DEPTH } from "../../sim/shelters";
import type { ClientState } from "../../sim/types";
import { snapToRoad } from "../../sim/walkNet";
import { pointInPolygon, segmentsIntersect } from "../../sim/zones";

type Frontages = Pick<ClientState, "roads" | "buildings" | "zones" | "wildland" | "shelters">;
export interface Approach { id: string; pts: Pt[] }
const gap = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const crosses = (a: Pt, b: Pt, ring: Pt[]) => pointInPolygon(...a, ring) || pointInPolygon(...b, ring)
  || ring.some((p, i) => segmentsIntersect(a, b, p, ring[(i + 1) % ring.length]));

// Dirt is visual, not a road edge. Use the same built-road snap and dry, unobstructed access check as the walkers.
export function frontageApproaches(s: Frontages): Approach[] {
  const net = roadNet(s.roads);
  if (!net.edges.length) return [];
  const foot = footRoutes(s);
  const obstacles = [...s.shelters.map(h => ({ id: "s" + h.id, ring: shelterRing(h) })),
    ...s.zones.fields.map(f => ({ id: "", ring: f.pts }))];
  const out: Approach[] = [];
  const add = (id: string, exit: Pt, wall: Pt) => {
    const nearest = snapToRoad(net, ...exit);
    if (!nearest) return;
    const spec = ROAD_KINDS[s.roads.edges[nearest.edge.id].kind];
    // This is a doorstep, not an informal cross-country road to the nearest town.
    if (spec.crossesWater || nearest.off > 32 + spec.width / 2 || !foot.roadAccess(s.roads, exit, nearest)) return;
    const pts: Pt[] = [exit];
    if (gap(wall, exit) > .05) {
      // The lot gate is commonly two metres in front of the visible facade. On unsurveyed legacy lots the
      // full straight run can be validated by roadAccess even when foot.clear requires a terrain survey.
      const direct = gap(wall, nearest.at);
      const straight = gap(wall, exit) + nearest.off < direct + .02;
      if (foot.clear(wall, exit) || (straight && foot.roadAccess(s.roads, wall, { ...nearest, off: direct }))) pts.unshift(wall);
      else return; // no dirt leading to a dry gate if the water/obstacle is between it and the doorway
    }
    if (gap(pts[pts.length - 1], nearest.at) > .05) pts.push(nearest.at);
    if (pts.length < 2 || pts.slice(1).some((b, i) => obstacles.some(o => o.id !== id && crosses(pts[i], b, o.ring)))) return;
    out.push({ id, pts });
  };
  for (const b of Object.values(s.buildings)) {
    if (b.state === "planned" || BUILDINGS[b.template]?.workSite || b.footprint.length < 3) continue;
    const door = lotFront(b);
    const edge = frontEdge(b.footprint, facadeDirection(b));
    // Irregular old foundations store their own entrance point directly on the outline.
    add("b" + b.id, door, b.door || edge < 0 ? door : edgeFrame(b.footprint, edge).m);
  }
  for (const h of s.shelters) add("s" + h.id, shelterDoor({ shelter: h })!, shelterPoint(h, 0, -SHELTER_HALF_DEPTH));
  return out;
}
