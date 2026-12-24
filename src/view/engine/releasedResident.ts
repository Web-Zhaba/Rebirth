import { pointAlongPath, tripLength, type Trip } from "../../map/life";
import type { RoadGraph } from "../../sim/types";
import { buildNet, snapToRoad, spotTree, walkTo, WALK_SPEED, type Net } from "../../sim/walkNet";
import { visualSpeedMps, type MotionParams, type PlacedTrip } from "./lifeMotion";

type XY = [number, number];
export interface ReleasePose {
  residentId: number;
  age: number;
  sex: "m" | "f";
  x: number;
  y: number;
  heading: number;
}
interface Entry {
  person: ReleasePose;
  at: XY;
  dir: XY;
  goal?: XY;
  route?: Trip;
  graph?: RoadGraph | null;
  distance: number;
  walked: number;
  length: number;
  fresh: boolean;
}

const dist = (a: XY, b: XY) => Math.hypot(a[0] - b[0], a[1] - b[1]);

function path(from: XY, to: XY, roads: RoadGraph | null, net: Net | null): XY[] {
  const direct = [from, to];
  if (!net || !roads || dist(from, to) < 3) return direct;
  const a = snapToRoad(net, ...from), b = snapToRoad(net, ...to);
  if (!a || !b) return direct;
  const walk = walkTo(spotTree(net, a, Infinity), a, b, Infinity);
  if (!walk) return direct;
  return [from, a.at, ...walk.nodes.map((id): XY => [roads.nodes[id].x, roads.nodes[id].y]), b.at, to]
    .filter((p, i, pts) => i === 0 || dist(pts[i - 1], p) > 1e-5);
}

// While a released character is returning to their routine, this is their one
// real map position. Departure/time changes replan from that point, not the schedule.
export class ReleasedResidents {
  private people = new Map<number, Entry>();
  private roads: RoadGraph | null = null;
  private net: Net | null = null;
  readonly active = new Map<number, PlacedTrip>();

  get size(): number { return this.people.size; }

  reset() {
    this.people.clear();
    this.active.clear();
  }

  remove(who: number) {
    this.people.delete(who);
    this.active.delete(who);
  }

  add(person: ReleasePose) {
    const rad = person.heading * Math.PI / 180;
    this.people.set(person.residentId, { person, at: [person.x, person.y], dir: [Math.sin(rad), Math.cos(rad)], distance: 0, walked: 0, length: 0, fresh: true });
  }

  position(who: number): { at: XY; dir: XY } | null {
    return this.people.get(who) ?? null;
  }

  step(dt: number, params: MotionParams, roads: RoadGraph | null, task: (who: number) =>
    { goal: XY; walk?: PlacedTrip | null; musterSpeed?: number; hold?: boolean } | null,
  ): void {
    this.active.clear();
    if (!this.people.size) return;
    if (roads !== this.roads) {
      this.roads = roads;
      this.net = roads ? buildNet(roads) : null;
    }
    for (const [who, e] of this.people) {
      const current = task(who);
      if (!current) { this.remove(who); continue; }
      const { goal, walk } = current;
      if (!e.route || !e.goal || dist(e.goal, goal) > 0.02 || e.graph !== roads) {
        const { age, sex } = e.person;
        const pts = path(e.at, goal, roads, this.net);
        e.route = { id: -who, who, age, sex, kind: "walk", speed: WALK_SPEED, pts, depart: 0, purpose: walk?.trip.purpose };
        e.goal = goal;
        e.graph = roads;
        e.distance = 0;
        e.length = tripLength(pts);
      }
      const speed = who === params.pausedWho ? 0
        : current.musterSpeed ?? Math.min(7, visualSpeedMps(e.route, params.mode, params.mpp, params.gameMinPerSec));
      const step = e.fresh ? 0 : speed * dt;
      e.fresh = false;
      // Either meet a moving resident on their route, or reach today's work/home point.
      if (walk && dist(e.at, walk.at) <= step) {
        this.remove(who);
        continue;
      }
      const travel = Math.min(e.length - e.distance, step);
      e.distance += travel;
      e.walked += travel;
      const pt = travel > 0 ? pointAlongPath(e.route.pts, e.distance, e.length) : null;
      if (pt) { e.at = pt.at; e.dir = pt.dir; }
      if (!walk && !current.hold && e.distance >= e.length) {
        this.remove(who);
        continue;
      }
      this.active.set(who, { trip: e.route, at: e.at, dir: e.dir, walked: e.walked, speedMps: travel > 0 ? speed : 0 });
    }
  }
}
