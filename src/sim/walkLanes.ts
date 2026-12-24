import { unit } from "../map/life";

type XY = [number, number];

// A stable, per-resident line inside each road's paved width. Ease back to the
// centreline at turns, driveways and the ends of bridges; carts retain their path.
export function pedestrianLanes(pts: readonly XY[], widths: readonly number[], who: number): XY[] {
  if (pts.length < 2) return [...pts];
  const lane = 2 * unit(who, 321) - 1;
  const out: XY[] = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    const [x, y] = pts[i - 1];
    const [u, v] = pts[i];
    const dx = u - x, dy = v - y;
    const len = Math.hypot(dx, dy);
    if (len < 1e-8) continue;
    const off = lane * Math.max(0, Math.min(1.6, (widths[i - 1] ?? 0) * 0.5 - 0.38));
    if (Math.abs(off) > 0.025 && len > 0.18) {
      const ramp = Math.min(0.45, Math.max(0.8, 2 * Math.abs(off)) / len);
      for (const [t, f] of [[ramp / 2, 0.5], [ramp, 1], [1 - ramp, 1], [1 - ramp / 2, 0.5]]) {
        out.push([x + dx * t - dy * off * f / len, y + dy * t + dx * off * f / len]);
      }
    }
    out.push(pts[i]);
  }
  return out;
}
