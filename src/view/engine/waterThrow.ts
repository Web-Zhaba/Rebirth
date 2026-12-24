import type { Engine } from "../../engine/engine";
import { BucketSpray } from "../../engine/scene/bucketSpray";
import type { Building } from "../../sim/types";
import type { Frame } from "../../world/frame";
import type { BucketEffect } from "./bucketMotion";

// Intersect the actual outline, including skewed doors on old foundations.
// End slightly in front of the wall so the burst survives depth testing.
export function wallRange(x: number, y: number, dx: number, dy: number, ring: Building["footprint"]) {
  let nearest = 6;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ax, ay] = ring[j];
    const u = ring[i][0] - ax, v = ring[i][1] - ay;
    const det = dx * v - dy * u;
    if (Math.abs(det) < 1e-7) continue;
    const f = ((ax - x) * dy - (ay - y) * dx) / det;
    const d = ((ax - x) * v - (ay - y) * u) / det;
    if (f >= 0 && f <= 1 && d > 0) nearest = Math.min(nearest, d);
  }
  return Math.max(0.35, nearest - 0.13);
}

export function updateWater(engine: Engine, spray: BucketSpray | undefined, effects: BucketEffect[],
  frame: Frame, buildings: Record<number, Building> | null | undefined, mpp: number) {
  if (spray) spray.count = 0;
  if (!buildings || mpp > 0.18) return spray;
  for (const fx of effects) {
    const filling = fx.phase === "fill";
    if (filling ? fx.progress < 0.21 || fx.progress > 0.72 : fx.progress < 0.36) continue;
    const b = buildings[filling ? fx.wellId : fx.structureId];
    const woodland = !filling && fx.structureId === 0;
    if (!b && !woodland) continue;
    if (!spray) {
      spray = new BucketSpray(engine);
      engine.drawables.push(spray);
    }
    const [x, y, z] = fx.release ?? fx.origin;
    const [dx, dy] = fx.dir;
    const [lng, lat] = frame.toLngLat(x, y);
    const reach = filling ? 0 : woodland ? 2.2 : wallRange(x, y, dx, dy, b.footprint);
    const rise = filling ? 0 : Math.min(1.8, 0.56 * reach, woodland ? 0.9 : b.height * 0.42);
    spray.add(lat, lng, z, dx, dy, fx.progress, reach, rise, fx.who);
  }
  return spray;
}
