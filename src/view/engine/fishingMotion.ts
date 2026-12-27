import { unit, whereAt, type Rest, type Trip } from "../../map/life";
import type { FishingGesture } from "../../map/fishingPose";
import type { Action } from "../../map/villagerModel";
import { WALK_SPEED } from "../../sim/walkNet";
import { fishingRoute, type FishingRoute, type XY } from "./fishingRoute";
import { visualSpeedMps, type MotionParams, type PlacedTrip } from "./lifeMotion";

type Phase = FishingGesture | "hut" | "approach" | "board" | "rowOut" | "turn" | "rowBack" | "stepOff" | "carry";
interface Leg {
  phase: Phase;
  from: XY;
  to: XY;
  length: number;
  seconds: number;
  aboard: boolean;
  returning: boolean;
}
interface Outing {
  door: XY;
  route: FishingRoute;
  legs: Leg[];
  leg: number;
  progress: number;
  walked: number;
  cycle: number;
}
export interface FishingPlacement extends PlacedTrip {
  phase: Phase;
  progress: number;
  action: Action;
  gesture?: FishingGesture;
  moored?: XY;
  lift: number;
}
interface Context {
  waterAt(x: number, y: number): number | null;
  skipWho(who: number): boolean;
  storm?: boolean;
}

function itinerary(door: XY, route: FishingRoute, wait: number): Leg[] {
  const { bank, launch, spot } = route;
  const legs: Leg[] = [];
  let at = door, aboard = false, returning = false;
  const add = (phase: Phase, seconds = 0, to = at) => {
    const length = Math.hypot(to[0] - at[0], to[1] - at[1]);
    if (seconds || length) legs.push({ phase, from: at, to, length, seconds, aboard, returning });
    at = to;
  };
  add("approach", 0, bank);
  if (launch && spot) {
    add("board", 1.45, launch);
    aboard = true;
    add("rowOut", 0, spot);
  }
  add("cast", 1.65);
  add("wait", wait);
  add("reel", 1.65);
  add("land", 1.25);
  add("turn", aboard ? 1.85 : .65);
  returning = true;
  if (launch && spot) {
    add("rowBack", 0, launch);
    aboard = false;
    add("stepOff", 1.45, bank);
  }
  add("carry", 0, door);
  add("unload", 1.6);
  return legs;
}

function duration(leg: Leg, params: MotionParams): number {
  if (leg.seconds) {
    const rate = params.mode === "fp" ? 1 : Math.min(16, Math.max(.25, params.gameMinPerSec / 4));
    return leg.seconds / rate;
  }
  const speed = visualSpeedMps({
    id: 0, kind: leg.aboard ? "boat" : "walk", pts: [], depart: 0,
    speed: WALK_SPEED * (leg.aboard ? .72 : leg.returning ? .84 : 1),
  }, params.mode, params.mpp, params.gameMinPerSec || 4);
  return leg.length / speed;
}

function place(rest: Rest, outing: Outing, speedMps: number): FishingPlacement {
  const { route, walked, progress: p } = outing;
  const { phase, from, to, aboard, returning } = outing.legs[outing.leg];
  const [dx, dy] = route.dir;
  const angle = phase === "turn" ? Math.PI * p * p * (3 - 2 * p) : returning ? Math.PI : 0;
  const dir: XY = [dx * Math.cos(angle) - dy * Math.sin(angle), dy * Math.cos(angle) + dx * Math.sin(angle)];
  const at: XY = [from[0] + (to[0] - from[0]) * p, from[1] + (to[1] - from[1]) * p];
  const gesture = phase === "cast" || phase === "wait" || phase === "reel" || phase === "land" || phase === "unload" ? phase : undefined;
  const carry = phase === "carry" || phase === "stepOff" || (phase === "unload" && p < .62) || (!aboard && phase === "turn");
  const action: Action = carry ? "carry" : phase === "rowOut" || phase === "rowBack" ? "row"
    : phase === "approach" || phase === "board" ? "walk" : gesture ? "work" : "idle";
  const step = phase === "board" ? p : phase === "stepOff" ? 1 - p : 0;
  return {
    phase, progress: p, gesture, action, at, dir, speedMps, walked,
    moored: !aboard ? route.launch : undefined,
    lift: .1 * step + .46 * Math.sin(Math.PI * step),
    trip: {
      id: -rest.who, who: rest.who, age: rest.age, sex: rest.sex, purpose: "work", midday: true,
      kind: aboard ? "boat" : "walk", pts: [from, to], depart: 0, speed: WALK_SPEED * (aboard ? .72 : 1),
      ...(carry ? { carry: true, carryCargo: "food" } : {}),
    },
  };
}

/** The worker's daily trips are coarse estimates. Only the view can resolve the actual water mask.
 * Keep each chosen route until the catch is delivered, even as the simulation rotates fishing patches. */
export class FishingMotion {
  readonly active = new Map<number, FishingPlacement>();
  private outings = new Map<number, Outing>();
  private lastTrips?: readonly Trip[];
  private scheduled: readonly Trip[] = [];

  // The simulation still needs scheduled boat legs for off-screen whereabouts. Letting those
  // spawn in LifeMotion would interrupt the much slower visible morning walk to the hut.
  travelTrips(trips: readonly Trip[]): readonly Trip[] {
    if (trips !== this.lastTrips) {
      this.lastTrips = trips;
      this.scheduled = trips.some(t => t.kind === "boat")
        ? trips.filter(t => !(t.kind === "boat" && t.midday && t.purpose === "work")) : trips;
    }
    return this.scheduled;
  }

  reset() {
    this.outings.clear();
    this.active.clear();
    this.lastTrips = undefined;
    this.scheduled = [];
  }

  step(rests: readonly Rest[], walks: ReadonlyMap<number, readonly Trip[]> | null, minute: number,
    dtSec: number, params: MotionParams, ctx: Context) {
    this.active.clear();
    for (const rest of rests) {
      const crew = rest.work?.fishing;
      const door = rest.workDoor;
      if (!crew || !door || !rest.work?.at || ctx.skipWho(rest.who)) continue;
      const trips = walks?.get(rest.who) ?? [];
      if (whereAt(rest, trips, minute).where !== "work") continue;
      const paused = params.gameMinPerSec <= 0 || params.pausedWho === rest.who;
      let outing = this.outings.get(rest.who);
      if (outing && !paused && outing.progress >= 1) {
        outing.progress = 0;
        outing.leg++;
      }
      if (!outing || outing.door[0] !== door[0] || outing.door[1] !== door[1] || outing.leg >= outing.legs.length) {
        const cycle = outing ? outing.cycle + Number(outing.legs[0].phase !== "hut") : 0;
        // A sole hand alternates. Larger crews always leave someone on shore.
        const preferBoat = rest.work.boat && !ctx.storm && (crew.index === 0 ? cycle % 2 === 0 : crew.index % 2 === 1);
        const route = fishingRoute(door, rest.work.at, crew.index, !!preferBoat, ctx.waterAt, crew.reach);
        let legs = route ? itinerary(door, route, 4 + 4 * unit(rest.who, cycle + 21)) : [];
        const end = trips.find(t => t.purpose === "home" && !t.midday)?.depart ?? rest.work.to;
        const remaining = end - minute;
        // Wait inside the yard if the map is still streaming or the next outing would overrun the shift.
        if (!legs.length || legs.reduce((s, l) => s + duration(l, params) + .1, 0) * (params.gameMinPerSec || 4) > remaining) {
          legs = [{ phase: "hut", from: door, to: door, length: 0, seconds: 3, aboard: false, returning: false }];
        }
        outing = { door, legs, route: legs[0].phase === "hut" ? { bank: door, dir: [0, 1] } : route!,
          progress: 0, walked: 0, leg: 0, cycle };
        this.outings.set(rest.who, outing);
      }
      const leg = outing.legs[outing.leg];
      const dt = paused ? 0 : Math.max(0, Math.min(.25, dtSec));
      const advance = Math.min(1 - outing.progress, dt / duration(leg, params));
      outing.progress += advance;
      outing.walked += advance * leg.length;
      this.active.set(rest.who, place(rest, outing, dt > 0 ? advance * leg.length / dt : 0));
    }
    for (const who of this.outings.keys()) if (!this.active.has(who)) this.outings.delete(who);
  }
}
