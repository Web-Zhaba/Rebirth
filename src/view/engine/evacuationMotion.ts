import { pointAlongPath, tripLength, unit, type Rest, type Trip } from "../../map/life";
import { FRONT_SETBACK } from "../../sim/buildings";
import type { Evacuee } from "../../sim/evacuation";
import type { Building } from "../../sim/types";
import { WALK_SPEED } from "../../sim/walkNet";
import { visualSpeedMps, type MotionParams, type PlacedTrip } from "./lifeMotion";

type XY = [number, number];
interface Escape {
  home: number;
  length: number;
  distance: number;
  trip: Trip;
  slot: number;
  returning: boolean;
}

// One short path per doorway. Residents fan out as they leave, wait facing
// their home and retrace the same path if the building remains habitable.
export class EvacuationMotion {
  readonly active = new Map<number, PlacedTrip>();
  readonly pending = new Set<number>();
  private routes = new Map<number, Escape>();
  private previous?: readonly Evacuee[];
  private previousRests?: readonly Rest[];

  step(orders: readonly Evacuee[] | undefined, rests: readonly Rest[], dt: number, params: MotionParams,
    buildings?: Record<number, Building> | null) {
    this.active.clear();
    this.pending.clear();
    if (orders !== this.previous || rests !== this.previousRests) {
      this.previous = orders;
      this.previousRests = rests;
      const people = new Map(rests.map(r => [r.who, r]));
      const slots = new Map<number, number>();
      for (const route of this.routes.values()) route.returning = true;
      for (const { residentId: who, structureId: home, pts, child } of orders ?? []) {
        const r = people.get(who);
        if (!r || !pts.length) continue;
        const old = this.routes.get(who);
        const slot = slots.get(home) ?? 0;
        slots.set(home, slot + 1);
        const house = buildings?.[home];
        let path = pts;
        if (house && !house.door && pts.length > 1) {
          const [x, y] = pts[0];
          const dx = house.lot.cx - x, dy = house.lot.cy - y;
          const k = (FRONT_SETBACK - 0.25) / (Math.hypot(dx, dy) || 1);
          path = [[x + dx * k, y + dy * k], ...pts];
        }
        const length = tripLength(path);
        const trip: Trip = { id: -who, who, sex: r.sex, age: r.age, pts: path, depart: 0, kind: "walk",
          purpose: "errand", speed: WALK_SPEED * (child ? 1.24 : 1.15) };
        const distance = old?.home === home ? Math.min(length, old.distance) : -Math.min(3, slot * 0.62);
        this.routes.set(who, { home, trip, length, slot, distance, returning: false });
      }
      for (const [who, route] of this.routes) {
        if (!people.has(who) || (route.returning && buildings?.[route.home]?.state !== "active")) this.routes.delete(who);
      }
    }
    for (const [who, r] of this.routes) {
      const { trip, length, slot, returning } = r;
      const speed = who === params.pausedWho ? 0 : visualSpeedMps(trip, params.mode, params.mpp, params.gameMinPerSec);
      r.distance = Math.min(length, r.distance + (returning ? -1 : 1) * speed * dt);
      if (returning && r.distance <= 0) {
        this.routes.delete(who);
        continue;
      }
      if (r.distance < 0) this.pending.add(who);
      const d = Math.max(0, r.distance);
      const p = pointAlongPath(trip.pts, d, length);
      const at: XY = [...(p?.at ?? trip.pts[0])];
      const dir: XY = p?.dir ?? [0, 1];
      const waiting = !returning && d >= length;
      const angle = slot * 2.39996 + unit(r.home, 58) * 6.28;
      const radius = Math.min(2.4, Math.sqrt(slot) * 0.67);
      const fan = length ? Math.min(1, d / length * 1.4) : 1;
      at[0] += Math.cos(angle) * radius * fan;
      at[1] += Math.sin(angle) * radius * fan;
      if (waiting || returning) { dir[0] *= -1; dir[1] *= -1; }
      this.active.set(who, { trip, at, dir, walked: returning ? length - d : d, speedMps: waiting ? 0 : speed });
    }
  }
}
