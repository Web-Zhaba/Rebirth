import { pointAlongPath, tripLength, type Rest, type Trip } from "../../map/life";
import type { BucketStage, Vec3 } from "../../map/villagerModel";
import { FRONT_SETBACK } from "../../sim/buildings";
import type { BucketTrip } from "../../sim/bucketCrew";
import type { Building } from "../../sim/types";
import { WALK_SPEED } from "../../sim/walkNet";
import { visualSpeedMps, type MotionParams, type PlacedTrip } from "./lifeMotion";

type XY = [number, number];
type Buildings = Record<number, Building>;
export interface BucketEffect {
  who: number;
  phase: "fill" | "throw";
  progress: number;
  origin: Vec3;
  release?: Vec3;
  dir: XY;
  wellId: number;
  structureId: number;
}

export interface BucketPlacement extends PlacedTrip {
  phase: BucketStage;
  progress: number;
  target: XY;
  assignment: BucketTrip;
}

interface Shuttle {
  assignment: BucketTrip;
  length: number;
  phase: BucketStage;
  progress: number;
  outward: Trip;
  back: Trip;
  wellDir: XY;
  houseDir: XY;
}

const nextStage = { fill: "carry", carry: "throw", throw: "return", return: "fill" } as const;
const FILL = 1.25, THROW = 1.65;
const toward = (a: XY, b: XY): XY => {
  const x = b[0] - a[0], y = b[1] - a[1];
  const d = Math.hypot(x, y);
  return d ? [x / d, y / d] : [0, 1];
};

// Road paths end at lot entrances. Extend the well end to its stone rim,
// and stand back from the target door to leave room for the water arc.
function endpoints(path: XY[], wellSlot: number, houseSlot: number, well?: Building, house?: Building) {
  const pts = path.slice();
  const from = pts[0], door = pts[pts.length - 1];
  const rim: XY = well ? [well.lot.cx, well.lot.cy] : [2 * from[0] - pts[1][0], 2 * from[1] - pts[1][1]];
  if (well?.footprint?.length) {
    rim[0] = rim[1] = 0;
    for (const [x, y] of well.footprint) {
      rim[0] += x / well.footprint.length;
      rim[1] += y / well.footprint.length;
    }
  }
  const wellDir = toward(from, rim);
  if (wellSlot) {
    const angle = [0, 0.83, -0.83, 1.65][wellSlot] ?? 0;
    const [x, y] = wellDir;
    wellDir[0] = x * Math.cos(angle) - y * Math.sin(angle);
    wellDir[1] = y * Math.cos(angle) + x * Math.sin(angle);
  }
  if (well) pts.unshift([rim[0] - 0.96 * wellDir[0], rim[1] - 0.96 * wellDir[1]]);
  const houseDir = house ? toward(door, [house.lot.cx, house.lot.cy]) : toward(pts[pts.length - 2], door);
  if (house) {
    const back = house.door ? 2.8 : 3.65 - FRONT_SETBACK;
    // Leave the doorway clear for the family. Aim each lane at its own patch of wall.
    const lane = house.door ? 0 : ([1.22, -1.22, 1.95][houseSlot] ?? 0);
    pts[pts.length - 1] = [door[0] - back * houseDir[0] + lane * houseDir[1],
      door[1] - back * houseDir[1] - lane * houseDir[0]];
  }
  return { pts, wellDir, houseDir };
}

function turn(from: XY, to: XY, t: number): XY {
  if (t <= 0) return from;
  if (t >= 1) return to;
  const angle = Math.atan2(from[1], from[0]) + t * t * (3 - 2 * t) *
    Math.atan2(from[0] * to[1] - from[1] * to[0], from[0] * to[0] + from[1] * to[1]);
  return [Math.cos(angle), Math.sin(angle)];
}

// The same resident temporarily leaves the daily schedule. Preserve the phase
// across simulation updates and rest-list refreshes, even if a path changes.
export class BucketMotion {
  private routes = new Map<number, Shuttle>();
  private previous?: readonly BucketTrip[];
  private previousRests?: readonly Rest[];
  readonly active = new Map<number, BucketPlacement>();
  readonly effects: BucketEffect[] = [];

  step(orders: readonly BucketTrip[] | undefined, rests: readonly Rest[], dt: number, params: MotionParams, buildings?: Buildings | null): void {
    this.active.clear();
    if (this.previous !== orders || this.previousRests !== rests) {
      this.previous = orders;
      this.previousRests = rests;
      const next = new Map<number, Shuttle>();
      if (orders?.length) {
        const people = new Map(rests.map(r => [r.who, r]));
        const wells = new Map<number, number>(), houses = new Map<number, number>();
        for (const assignment of orders) {
          const { residentId: who, wellId, structureId } = assignment;
          const r = people.get(who);
          if (!r || assignment.pts.length < 2) continue;
          const w = wells.get(wellId) ?? 0, h = houses.get(structureId) ?? 0;
          wells.set(wellId, w + 1);
          houses.set(structureId, h + 1);
          const { pts, wellDir, houseDir } = endpoints(assignment.pts, w, h, buildings?.[wellId], buildings?.[structureId]);
          const length = tripLength(pts);
          if (!length) continue;
          const last = this.routes.get(who);
          const same = last?.assignment.wellId === wellId && last.assignment.structureId === structureId;
          // Even a short-lived fire should show the brigade working at both ends.
          const phase = same ? last.phase : (["fill", "throw", "carry", "return"] as const)[next.size % 4];
          const progress = same ? last.progress : next.size < 2 ? 0 : (next.size * 0.618) % 1;
          const back: Trip = { who, id: -who, sex: r.sex, age: r.age, kind: "walk", purpose: "errand",
            speed: WALK_SPEED, depart: 0, pts: pts.slice().reverse() };
          const outward: Trip = { ...back, pts, carry: true, carryCargo: "water" };
          next.set(who, { assignment, length, phase, progress, outward, back, wellDir, houseDir });
        }
      }
      this.routes = next;
    }
    const rate = params.mode === "fp" ? 1 : Math.min(3, Math.max(0.5, params.gameMinPerSec / 4));
    for (const [who, route] of this.routes) {
      const speed = params.pausedWho === who ? 0 : visualSpeedMps(route.outward, params.mode, params.mpp, params.gameMinPerSec);
      let left = speed > 0 ? dt : 0;
      while (left > 0) {
        const duration = route.phase === "fill" ? FILL / rate : route.phase === "throw" ? THROW / rate : route.length / speed;
        const remaining = (1 - route.progress) * duration;
        if (left < remaining) {
          route.progress += left / duration;
          break;
        }
        left -= remaining;
        route.phase = nextStage[route.phase];
        route.progress = 0;
      }
      const { phase, progress, assignment, length } = route;
      const moving = phase === "carry" || phase === "return";
      const trip = phase === "return" || phase === "throw" ? route.back : route.outward;
      const d = moving ? progress * length : 0;
      const point = pointAlongPath(trip.pts, d, length);
      if (!point) continue;
      const target = phase === "fill" ? route.wellDir : route.houseDir;
      if (!moving) point.dir = turn(target, point.dir, (progress - 0.8) * 5);
      this.active.set(who, { ...point, trip, phase, progress, target, assignment,
        walked: d, speedMps: moving ? speed : 0 });
    }
  }
}
