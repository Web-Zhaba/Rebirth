import type { Drawable } from "../engine";
import type { Vec3 } from "../geo/ellipsoid";

// Allow two centimetres of shadow-tip travel per metre of height. The shader expands its
// caster bound by the same amount. The actual lighting and shadow projection stay live.
export const CASTER_MARGIN = 0.02;

// The camera, pages and mask are covered by the forest job key. These additional inputs
// decide whether the existing instance and indirect buffers still match the current view.
export class ForestVisibility {
  private objects: Drawable[] = [];
  private versions: number[] = [];
  private terrain = -1;
  private hiz = -1;
  private grow = -1;
  private reach: Vec3 = [0, 0, 0];

  changed(jobsChanged: boolean, grow: number, reach: Vec3, hiz: number, terrain: number, drawables: readonly Drawable[]): boolean {
    const prev = this.reach;
    const dx = prev[0] - reach[0], dy = prev[1] - reach[1], dz = prev[2] - reach[2];
    let dirty = jobsChanged || grow !== this.grow || hiz !== this.hiz || terrain !== this.terrain ||
      dx * dx + dy * dy + dz * dz > CASTER_MARGIN * CASTER_MARGIN ||
      prev.every(v => v === 0) !== reach.every(v => v === 0);
    let i = 0;
    for (const d of drawables) {
      if (!d.occluder) continue;
      const version = d.depthVersion;
      if (version === undefined || this.objects[i] !== d || this.versions[i] !== version) dirty = true;
      this.objects[i] = d;
      this.versions[i++] = version ?? -1;
    }
    if (i < this.objects.length) {
      dirty = true;
      this.objects.length = this.versions.length = i;
    }
    if (dirty) {
      this.terrain = terrain;
      this.hiz = hiz;
      this.grow = grow;
      // Compare against the last dispatch, so small changes accumulate.
      this.reach = reach;
    }
    return dirty;
  }
}
