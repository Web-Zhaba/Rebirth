import { pointAlongPath, tripLength, type Trip } from "../../map/life";
import { WALK_SPEED } from "../../sim/walkNet";

export type LifeViewMode = "fp" | "eye" | "map";

export interface MotionParams {
  mode: LifeViewMode;
  mpp: number;
  gameMinPerSec: number;
  pausedWho?: number | null;
}

export interface PlacedTrip {
  trip: Trip;
  at: [number, number];
  dir: [number, number];
  walked: number;
  speedMps: number;
}

interface ActiveEntry {
  trip: Trip;
  total: number;
  dist: number;
  walked: number;
}

const DAY_MIN = 1440;
const SEED_WINDOW_MIN = 120;
const JUMP_FWD_MIN = 45;
const JITTER_BWD_MIN = 15;

const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));
const modDay = (m: number): number => ((m % DAY_MIN) + DAY_MIN) % DAY_MIN;

function crossedDepart(prevMin: number, fwd: number, depart: number): boolean {
  if (fwd <= 0) return false;
  const d = modDay(depart);
  const delta = modDay(d - prevMin);
  return delta > 0 && delta <= fwd;
}

// Visual ground speed (m/s) decoupled from the sim's time-compressed commute constant.
export function visualSpeedMps(trip: Trip, mode: LifeViewMode, mpp: number, gameMinPerSec: number): number {
  if (!(gameMinPerSec > 0)) return 0;
  const trait =
    trip.kind === "walk"
      ? clamp(trip.speed / WALK_SPEED, 0.5, 1.3)
      : trip.kind === "boat"
        ? clamp(trip.speed / (WALK_SPEED * 0.72), 0.5, 1.3)
        : 1;

  if (mode === "fp") {
    if (trip.kind === "cart") return 1.45;
    if (trip.kind === "boat") return 1.25 * trait;
    return 1.65 * trait;
  }

  if (mode === "eye") {
    const simMul = clamp(gameMinPerSec / 4, 0.25, 6);
    if (trip.kind === "cart") return 1.6 * simMul;
    if (trip.kind === "boat") return 1.4 * trait * simMul;
    return 1.9 * trait * simMul;
  }

  // Overhead city-builder view: smooth blend from close-up 3D figures to zoomed-out dot traffic.
  const simMul = clamp(gameMinPerSec / 4, 0.25, 16);
  const z = clamp((Math.log2(Math.max(mpp, 0.05)) - Math.log2(0.12)) / (Math.log2(3.0) - Math.log2(0.12)), 0, 1);
  if (trip.kind === "cart") return (2.2 + (12.0 - 2.2) * z) * simMul;
  if (trip.kind === "boat") return (2.0 + (10.0 - 2.0) * z) * trait * simMul;
  return (2.6 + (15.0 - 2.6) * z) * trait * simMul;
}

// Stateful real-time tracker for visual trips: spawns on departure, integrates distance in metres per second,
// freezes cleanly on pause or dialogue, and survives trip-list refreshes without teleporting active walkers.
export class LifeMotion {
  private active = new Map<number, ActiveEntry>();
  private byResident = new Map<number, number>();
  private placedByWho = new Map<number, PlacedTrip>();
  private lengths = new Map<number, number>();
  private lastTrips: readonly Trip[] | null = null;
  private lastMinute: number | null = null;

  reset(): void {
    this.active.clear();
    this.byResident.clear();
    this.placedByWho.clear();
    this.lengths.clear();
    this.lastTrips = null;
    this.lastMinute = null;
  }

  activeOf(who: number): PlacedTrip | null {
    return this.placedByWho.get(who) ?? null;
  }

  private lengthOf(trip: Trip): number {
    let total = this.lengths.get(trip.id);
    if (total === undefined) {
      total = tripLength(trip.pts);
      this.lengths.set(trip.id, total);
    }
    return total;
  }

  private spawn(trip: Trip, dist: number): void {
    const total = this.lengthOf(trip);
    if (!(total > 0) || !(trip.speed > 0) || dist >= total) return;
    if (trip.who !== undefined) {
      const prevId = this.byResident.get(trip.who);
      if (prevId !== undefined && prevId !== trip.id) this.active.delete(prevId);
      this.byResident.set(trip.who, trip.id);
    }
    this.active.set(trip.id, { trip, total, dist, walked: dist });
  }

  step(trips: readonly Trip[], minuteOfDay: number, dtSec: number, params: MotionParams): PlacedTrip[] {
    if (trips.length === 0) {
      this.active.clear();
      this.byResident.clear();
      this.placedByWho.clear();
      this.lastTrips = trips;
      this.lastMinute = null;
      return [];
    }

    if (trips !== this.lastTrips) {
      this.lastTrips = trips;
      this.lengths.clear();
      for (const t of trips) this.lengths.set(t.id, tripLength(t.pts));
    }

    const m = modDay(minuteOfDay);
    const dt = clamp(Number.isFinite(dtSec) ? dtSec : 0, 0, 0.25);
    const prev = this.lastMinute;
    const fwd = prev === null ? 0 : modDay(m - prev);
    const bwd = prev === null ? 0 : modDay(prev - m);
    const smallJitter = prev !== null && bwd > 0 && bwd < JITTER_BWD_MIN;
    const shouldSeed = prev === null || (!smallJitter && fwd > JUMP_FWD_MIN);

    if (shouldSeed) {
      this.active.clear();
      this.byResident.clear();
      const chosenByWho = new Map<number, { trip: Trip; dist: number; elapsed: number }>();
      const unowned: { trip: Trip; dist: number }[] = [];
      for (const trip of trips) {
        if (trip.pts.length < 2 || !(trip.speed > 0)) continue;
        const total = this.lengthOf(trip);
        if (!(total > 0)) continue;
        const elapsed = modDay(m - trip.depart);
        if (elapsed > SEED_WINDOW_MIN) continue;
        const seedMpm =
          params.mode === "fp"
            ? visualSpeedMps(trip, "fp", params.mpp, 1)
            : visualSpeedMps(trip, params.mode, params.mpp, 4) / 4;
        const dist = elapsed * seedMpm;
        if (dist >= total) continue;
        if (trip.who !== undefined) {
          const best = chosenByWho.get(trip.who);
          if (!best || elapsed < best.elapsed) chosenByWho.set(trip.who, { trip, dist, elapsed });
        } else {
          unowned.push({ trip, dist });
        }
      }
      for (const u of unowned) this.spawn(u.trip, u.dist);
      for (const c of chosenByWho.values()) this.spawn(c.trip, c.dist);
      this.lastMinute = m;
    } else if (!smallJitter) {
      if (fwd > 0 && prev !== null) {
        for (const trip of trips) {
          if (trip.pts.length < 2 || !(trip.speed > 0)) continue;
          if (crossedDepart(prev, fwd, trip.depart)) this.spawn(trip, 0);
        }
      }
      this.lastMinute = m;
    }

    const out: PlacedTrip[] = [];
    this.placedByWho.clear();
    for (const [id, entry] of this.active) {
      const paused = params.pausedWho != null && entry.trip.who === params.pausedWho;
      const speedMps = paused ? 0 : visualSpeedMps(entry.trip, params.mode, params.mpp, params.gameMinPerSec);
      const stepD = speedMps * dt;
      entry.dist += stepD;
      entry.walked += stepD;
      if (entry.dist >= entry.total) {
        this.active.delete(id);
        if (entry.trip.who !== undefined && this.byResident.get(entry.trip.who) === id) {
          this.byResident.delete(entry.trip.who);
        }
        continue;
      }
      const pt = pointAlongPath(entry.trip.pts, entry.dist, entry.total);
      if (!pt) {
        this.active.delete(id);
        continue;
      }
      const placed: PlacedTrip = {
        trip: entry.trip,
        at: pt.at,
        dir: pt.dir,
        walked: entry.walked,
        speedMps,
      };
      out.push(placed);
      if (entry.trip.who !== undefined) this.placedByWho.set(entry.trip.who, placed);
    }
    return out;
  }
}
