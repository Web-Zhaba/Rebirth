import { edgeDistance, furrowDirection } from "./fieldMesh";
import type { Ground } from "./groundSeat";
import { cylinder, Mesh, pointInRing, prepareRing, prism, revolve, rgb, rng, shade, square, type Model, type RGB, type XY } from "./modelGeometry";
import { TOWN_COLORS } from "../ui/palette";

export interface FieldModelOptions {
  worked: boolean;
  harvBand: number; // 0..1 quantized harvest progress for stook placement
  ploughed: boolean;
  gateTarget?: XY | null;
}

const FENCE_STEP = 4.8; // m between fence posts
const GATE_WIDTH = 4.2; // m opening for carts
const MIN_GATE_EDGE = 10; // m minimum edge length to host a gate
const STOOK_STEP = 20; // m grid for harvested grain stooks
const STOOK_MARGIN = 4.5; // m inside polygon edge
const MAX_STOOKS = 20;

const pick = (rand: () => number, list: readonly string[]): RGB => rgb(list[Math.min(list.length - 1, Math.floor(rand() * list.length))]);

function chooseGateEdge(ring: readonly XY[], worked: boolean, gateTarget?: XY | null): number {
  if (!worked) return -1;
  let best = -1;
  let bestScore = gateTarget ? Infinity : -1;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len < MIN_GATE_EDGE) continue;
    if (gateTarget) {
      const mx = (a[0] + b[0]) * 0.5;
      const my = (a[1] + b[1]) * 0.5;
      const d = Math.hypot(mx - gateTarget[0], my - gateTarget[1]);
      if (d < bestScore) {
        bestScore = d;
        best = i;
      }
    } else if (len > bestScore) {
      bestScore = len;
      best = i;
    }
  }
  return best;
}

/** Builds a 3D model for a farm field: wooden perimeter fences, cart gates, corner stone cairns, and harvest stooks. */
export function buildFieldModel(ringIn: readonly XY[], opts: FieldModelOptions, seed: number, ground: Ground | null): Model {
  const m = new Mesh({ cx: 0, cy: 0, ux: 1, uy: 0, len: 0, wid: 0 });
  if (ringIn.length < 3) return m.m;
  const ring = prepareRing(ringIn);
  if (ring.length < 3) return m.m;

  const zAt = (x: number, y: number): number => (ground ? ground(x, y) : 0);
  const rand = rng(seed || 1);
  const plank = pick(rand, TOWN_COLORS.planks);
  const logCol = pick(rand, TOWN_COLORS.logs);
  const thatch = pick(rand, TOWN_COLORS.thatch);
  const stone = pick(rand, TOWN_COLORS.stone);
  const postCol = opts.worked ? plank : shade(plank, 0.78);
  const railCol = opts.worked ? shade(plank, 0.94) : shade(plank, 0.72);

  // 1. Perimeter wooden rail fence + cart gate
  const gateEdge = chooseGateEdge(ring, opts.worked, opts.gateTarget);
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len < 1) continue;
    const at = (t: number): XY => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    const halfGap = GATE_WIDTH / (2 * len);
    const runs: [number, number][] = i === gateEdge ? [[0, 0.5 - halfGap], [0.5 + halfGap, 1]] : [[0, 1]];

    for (let rIdx = 0; rIdx < runs.length; rIdx++) {
      const [t0, t1] = runs[rIdx];
      const runLen = (t1 - t0) * len;
      if (runLen < 0.4) continue;
      const steps = Math.max(1, Math.round(runLen / FENCE_STEP));
      const pts: { p: XY; z: number }[] = [];
      for (let k = 0; k <= steps; k++) {
        const p = at(t0 + ((t1 - t0) * k) / steps);
        pts.push({ p, z: zAt(p[0], p[1]) });
      }
      const spanDrawn: boolean[] = [];
      for (let k = 0; k < steps; k++) {
        const drawSpan = opts.worked || rand() < 0.35;
        spanDrawn.push(drawSpan);
        if (!drawSpan) continue;
        const p0 = pts[k];
        const p1 = pts[k + 1];
        for (const rz of [0.44, 0.82]) {
          cylinder(m, [p0.p[0], p0.p[1], p0.z + rz], [p1.p[0], p1.p[1], p1.z + rz], 0.04, railCol, railCol, 5);
        }
      }
      for (let k = 0; k <= steps; k++) {
        // Skip the very end corner post of a closed edge since the next edge draws k = 0 there.
        if (k === steps && t1 >= 1 - 1e-6) continue;
        const isGatePost = i === gateEdge && ((rIdx === 0 && k === steps) || (rIdx === 1 && k === 0));
        const hasSpan = (k < steps && spanDrawn[k]) || (k > 0 && spanDrawn[k - 1]);
        if (!opts.worked && k !== 0 && !hasSpan) continue;
        const { p, z } = pts[k];
        const side = isGatePost ? 0.16 : 0.12;
        const top = isGatePost ? 1.35 : 0.95 + rand() * 0.15;
        const col = isGatePost ? logCol : postCol;
        prism(m, square(p[0], p[1], side), z - 0.25, z + top, col, col);
      }
    }
  }

  // 2. Small corner field-stone cairns on worked fields
  if (opts.worked) {
    const cairnIndices = ring.length >= 4 ? [0, Math.floor(ring.length / 2)] : [0];
    for (const idx of cairnIndices) {
      const prev = ring[(idx + ring.length - 1) % ring.length];
      const curr = ring[idx];
      const next = ring[(idx + 1) % ring.length];
      const d1x = prev[0] - curr[0];
      const d1y = prev[1] - curr[1];
      const l1 = Math.hypot(d1x, d1y) || 1;
      const d2x = next[0] - curr[0];
      const d2y = next[1] - curr[1];
      const l2 = Math.hypot(d2x, d2y) || 1;
      const bx = d1x / l1 + d2x / l2;
      const by = d1y / l1 + d2y / l2;
      const bl = Math.hypot(bx, by);
      if (bl < 1e-3) continue;
      const cx = curr[0] + (bx / bl) * 0.85;
      const cy = curr[1] + (by / bl) * 0.85;
      if (!pointInRing(cx, cy, ring)) continue;
      const cz = zAt(cx, cy) - 0.08;
      const r = 0.32 + 0.12 * rand();
      const h = 0.38 + 0.14 * rand();
      revolve(m, cx, cy, cz, [[r, 0], [r * 0.85, h * 0.5], [0, h]], stone, 6);
    }
  }

  // 3. Conical grain stooks (копны) in the harvested portion during autumn
  if (opts.worked && !opts.ploughed && opts.harvBand > 0) {
    const dir = furrowDirection(ring);
    const perp: XY = [-dir[1], dir[0]];
    const hsh = ((Math.imul((seed || 0) + 1, 2654435761) >>> 0) % 100000) / 100000;
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
    for (const [x, y] of ring) {
      const u = x * dir[0] + y * dir[1];
      const v = x * perp[0] + y * perp[1];
      u0 = Math.min(u0, u);
      u1 = Math.max(u1, u);
      v0 = Math.min(v0, v);
      v1 = Math.max(v1, v);
    }
    const span = Math.max(u1 - u0, 1);
    const iu0 = Math.floor(u0 / STOOK_STEP);
    const iu1 = Math.floor(u1 / STOOK_STEP);
    const iv0 = Math.floor(v0 / STOOK_STEP);
    const iv1 = Math.floor(v1 / STOOK_STEP);
    let stooks = 0;
    for (let iu = iu0; iu <= iu1 && stooks < MAX_STOOKS; iu++) {
      for (let iv = iv0; iv <= iv1 && stooks < MAX_STOOKS; iv++) {
        const u = (iu + 0.5 + (rand() - 0.5) * 0.4) * STOOK_STEP;
        const v = (iv + 0.5 + (rand() - 0.5) * 0.4) * STOOK_STEP;
        const x = dir[0] * u + perp[0] * v;
        const y = dir[1] * u + perp[1] * v;
        if (!pointInRing(x, y, ring) || edgeDistance(ring, x, y) < STOOK_MARGIN) continue;
        let uh = (u - u0) / span;
        if (hsh > 0.5) uh = 1 - uh;
        if (uh > opts.harvBand) continue;
        const z = zAt(x, y) - 0.1;
        const r = 0.58 + 0.14 * rand();
        const h = 1.25 + 0.25 * rand();
        revolve(m, x, y, z, [[r, 0], [r * 0.92, h * 0.38], [r * 0.48, h * 0.82], [0, h]], shade(thatch, 0.92 + 0.14 * rand()), 7);
        stooks++;
      }
    }
  }

  return m.m;
}
