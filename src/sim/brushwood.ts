import { clearedAt } from "./clearing";
import type { SimState } from "./types";
import { pointInPolygon } from "./zones";

export const BRUSHWOOD_RANGE = 4;
type Point = { x: number; y: number };
export type BrushwoodTarget = Point & { hitX: number; hitY: number };
type LandUse = Pick<SimState, "clearings" | "fieldPatches" | "buildings" | "zones">;

export function brushwoodAimMatches(player: Point & { heading: number }, target: BrushwoodTarget): boolean {
  const dx = target.hitX - player.x, dy = target.hitY - player.y;
  const heading = player.heading * Math.PI / 180;
  const d = Math.hypot(dx, dy);
  // A small margin accounts for the camera's eye sitting ahead of the feet. Pitch and
  // mesh occlusion are checked at the crosshair in the view, not by the headless worker.
  return d <= BRUSHWOOD_RANGE + .3 && dx * Math.sin(heading) + dy * Math.cos(heading) >= d * .95;
}

// Woodland and the visible tree come from the same streamed landcover in the view. The
// asynchronous fire/wild-food survey is coarse and town-sized, so it cannot veto a tree.
// The worker still validates reach, facing and mutable uses of the land before awarding wood.
export function brushwoodInReach(s: LandUse, player: Point, tree: Point): boolean {
  const d = Math.hypot(tree.x - player.x, tree.y - player.y);
  if (!(d > 0 && d <= BRUSHWOOD_RANGE)) return false;
  const openToGathering = ({ x, y }: Point) => !clearedAt(x, y, s.clearings)
    && !s.fieldPatches.some(p => p.kind === "forestry" && p.phase === "depleted" && Math.hypot(x - p.x, y - p.y) <= p.r)
    && !s.zones.fields.some(f => pointInPolygon(x, y, f.pts))
    && !Object.values(s.buildings).some(b => Math.abs(b.lot.cx - x) <= 70 && Math.abs(b.lot.cy - y) <= 70
      && pointInPolygon(x, y, b.footprint));
  return openToGathering(player) && openToGathering(tree);
}
