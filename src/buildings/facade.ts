// The front wall is selected the same way by the exterior mesh and the interior layout.
export type PlanPoint = [number, number];

export function edgeFrame(ring: readonly PlanPoint[], i: number): { m: PlanPoint; t: PlanPoint; n: PlanPoint; len: number } {
  const a = ring[i], b = ring[(i + 1) % ring.length];
  const dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy) || 1;
  return { m: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], t: [dx / len, dy / len], n: [dy / len, -dx / len], len };
}

export function frontEdge(ring: readonly PlanPoint[], front: PlanPoint | null): number {
  if (!front) return -1;
  let best = -1, score = 0;
  for (let i = 0; i < ring.length; i++) {
    const e = edgeFrame(ring, i);
    const d = e.n[0] * front[0] + e.n[1] * front[1];
    const s = d * Math.min(e.len, 6);
    if (d > 0.5 && e.len >= 1.6 && s > score) (score = s), (best = i);
  }
  return best;
}

export function facadeDirection(b: { lot: { cx: number; cy: number; angle: number }; side: number; door?: PlanPoint }): PlanPoint {
  if (b.door) {
    const dx = b.door[0] - b.lot.cx, dy = b.door[1] - b.lot.cy;
    const len = Math.hypot(dx, dy);
    if (len > 1e-6) return [dx / len, dy / len];
  }
  return [Math.sin(b.lot.angle) * b.side, -Math.cos(b.lot.angle) * b.side];
}
