import {navigationRoads} from "./navigationRoads";
import { ADULT_MIN, ageOf, burningStructures, isFinishedHouse, lotFront } from "./people";
import { roadNet } from "./roadNetCache";
import type { Building, SimState } from "./types";
import { snapToRoad } from "./walkNet";
import { CELL_SIZE, pointInPolygon, qkey } from "./zones";

type XY = [number, number];
export interface Evacuee {
  residentId: number;
  structureId: number;
  child: boolean;
  pts: XY[];
}

// One short route per occupied address. Prefer the street on the side away
// from other burning buildings. Open ground also works at a disconnected lot.
function escapePath(s: SimState, b: Building, unsafe: ReadonlySet<number>): XY[] {
  const door = lotFront(b);
  const [x, y] = door;
  const fire = s.weather.fire!;
  const trees = [fire, ...(fire.neighbors ?? [])].filter(p =>
    !p.structureId && Math.abs(p.x - x) <= 42 && Math.abs(p.y - y) <= 42);
  const nearby: Building[] = [];
  for (const key in s.buildings) {
    const other = s.buildings[key];
    if (other.state === "planned") continue;
    const { cx, cy, w, d } = other.lot;
    const r = 40 + CELL_SIZE * (w + d) / 2;
    if (Math.abs(cx - x) <= r && Math.abs(cy - y) <= r) nearby.push(other);
  }

  let best: XY[] = [door];
  let score = -Infinity;
  function trace(from: XY, dx: number, dy: number, distance: number, street: boolean): XY | null {
    let end: XY | null = null;
    for (let i = 1; i <= Math.ceil(distance); i++) {
      const px = from[0] + dx * Math.min(i, distance), py = from[1] + dy * Math.min(i, distance);
      if (s.zones.terrain[qkey(px, py)]?.land === "water") break;
      if (trees.some(p => (p.x - px) ** 2 + (p.y - py) ** 2 < 25)) break;
      if (nearby.some(other => pointInPolygon(px, py, other.footprint))) break;
      end = [px, py];
    }
    if (!end) return null;
    // Prefer endpoints with the greatest clearance, capped to keep a group
    // near the exit when there is already enough space.
    let clearance = 18;
    for (const other of nearby) {
      if (!unsafe.has(other.id)) continue;
      const { cx, cy, w, d } = other.lot;
      clearance = Math.min(clearance, Math.hypot(end[0] - cx, end[1] - cy) - Math.max(w, d) * CELL_SIZE / 2);
    }
    for (const p of trees) clearance = Math.min(clearance, Math.hypot(end[0] - p.x, end[1] - p.y) - 4);
    const value = clearance + (street ? 6 : 0);
    if (value > score) {
      score = value;
      best = from === door ? [door, end] : [door, from, end];
    }
    return end;
  }

  const road = snapToRoad(roadNet(navigationRoads(s)), x, y);
  if (road && road.off <= 12) {
    const { edge, at, off, t } = road;
    const join = off < 0.1 ? door : trace(door, (at[0] - x) / off, (at[1] - y) / off, off, false);
    if (join && Math.hypot(join[0] - at[0], join[1] - at[1]) < 0.1 && edge.length > 0) {
      const dx = edge.dx / edge.length, dy = edge.dy / edge.length;
      trace(join, dx, dy, Math.min(24, edge.length - t), true);
      trace(join, -dx, -dy, Math.min(24, t), true);
    }
  }
  if (score < 16) {
    const outward = Math.atan2(y - b.lot.cy, x - b.lot.cx);
    for (const turn of [0, 1, -1, 2, -2]) {
      const angle = outward + turn * Math.PI / 4;
      trace(door, Math.cos(angle), Math.sin(angle), 20, false);
    }
  }
  return best;
}

// Derived for presentation on snapshot, never persisted. Ownership, jobs and
// family relationships survive a rescue. Closure hands displaced families
// to the same tent and resettlement rules as other uninhabitable homes.
export function evacuationOrders(s: SimState): Evacuee[] {
  const unsafe = burningStructures(s.weather.fire);
  if (!unsafe) return [];
  const paths = new Map<number, XY[]>();
  const children: Evacuee[] = [], adults: Evacuee[] = [];
  for (const key in s.households) {
    const h = s.households[key];
    if (!h.home || !unsafe.has(h.home)) continue;
    const b = s.buildings[h.home];
    if (!isFinishedHouse(b)) continue;
    let pts = paths.get(h.home);
    if (!pts) {
      pts = escapePath(s, b, unsafe);
      paths.set(h.home, pts);
    }
    for (const id of h.members) {
      const r = s.residents[id];
      if (!r || (s.fp?.active && s.fp.residentId === id)) continue;
      const child = ageOf(r.born, s.gameMinutes) < ADULT_MIN;
      (child ? children : adults).push({ residentId: id, structureId: h.home, child, pts });
    }
  }
  return children.concat(adults);
}
