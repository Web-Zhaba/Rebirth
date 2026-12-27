import { L } from "../i18n";
import type { Frame } from "../world/frame";
import type { Region, RegionalLink } from "./region";
import type { SimState } from "./types";

type Pt = [number, number];

// Players can claim (to build along) or demolish regional road segments freely
// within 2 km of the settlement center, and further away only near their buildings.
export const REGIONAL_EDIT_RADIUS_M = 2000;
export const REGIONAL_BUILDING_REACH_M = 120;
export const REGIONAL_CHUNK_M = 64;
export const MAX_REMOVED_LINKS = 4096;

const KEY_RE = /^-?\d+,-?\d+;-?\d+,-?\d+$/;

const dist = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1]);

const pointSegDist = (px: number, py: number, ax: number, ay: number, bx: number, by: number): number => {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 1e-12) return Math.hypot(px - ax, py - ay);
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  return Math.hypot(px - ax - t * dx, py - ay - t * dy);
};

const lngLatKey = (p: Pt): string => `${Math.round(p[0] * 1e6)},${Math.round(p[1] * 1e6)}`;

// Orientation-independent key for a regional road piece (lng/lat, rounded to ~0.1 m).
export function regionalSegmentKeyLngLat(a: Pt, b: Pt): string {
  const ka = lngLatKey(a);
  const kb = lngLatKey(b);
  return ka < kb ? `${ka};${kb}` : `${kb};${ka}`;
}

export function validRemovedLinks(v: unknown): v is string[] {
  if (!Array.isArray(v) || v.length > MAX_REMOVED_LINKS) return false;
  const seen = new Set<string>();
  for (const k of v) {
    if (typeof k !== "string" || !KEY_RE.test(k) || seen.has(k)) return false;
    seen.add(k);
  }
  return true;
}

export function removedLinkSet(region?: Pick<Region, "removedLinks">): Set<string> {
  return new Set(region?.removedLinks ?? []);
}

export function buildingNear(sim: Pick<SimState, "buildings">, x: number, y: number, reach = REGIONAL_BUILDING_REACH_M): boolean {
  for (const b of Object.values(sim.buildings)) {
    const fp = b.footprint;
    if (!fp.length) continue;
    let cx = 0;
    let cy = 0;
    for (const p of fp) {
      if (Math.hypot(p[0] - x, p[1] - y) <= reach) return true;
      cx += p[0];
      cy += p[1];
    }
    if (Math.hypot(cx / fp.length - x, cy / fp.length - y) <= reach) return true;
  }
  return false;
}

export function canEditRegionalRoad(sim: Pick<SimState, "buildings">, x: number, y: number): boolean {
  return Math.hypot(x, y) <= REGIONAL_EDIT_RADIUS_M || buildingNear(sim, x, y);
}

export const REGIONAL_TOO_FAR = () =>
  L(
    "Можно только в радиусе 2 км от центра или рядом с вашими постройками",
    "Only allowed within 2 km of the center or near your buildings",
  );

// Split a ground segment into canonical <= 64 m pieces (orientation-independent so both
// ends of a bidirectional link produce identical station keys).
export function regionalGroundChunks(aLngLat: Pt, bLngLat: Pt, frame: Frame): { a: Pt; b: Pt; aLngLat: Pt; bLngLat: Pt; key: string }[] {
  const ka = lngLatKey(aLngLat);
  const kb = lngLatKey(bLngLat);
  const [pLL, qLL] = ka <= kb ? [aLngLat, bLngLat] : [bLngLat, aLngLat];
  const p = frame.toLocal(pLL[0], pLL[1]);
  const q = frame.toLocal(qLL[0], qLL[1]);
  const len = dist(p, q);
  if (len <= 0.01) return [];
  const n = Math.max(1, Math.ceil(len / REGIONAL_CHUNK_M));
  const out: { a: Pt; b: Pt; aLngLat: Pt; bLngLat: Pt; key: string }[] = [];
  let prev = p;
  let prevLL = pLL;
  for (let i = 1; i <= n; i++) {
    const t = i / n;
    const next: Pt = i === n ? q : [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
    const nextLL: Pt = i === n ? qLL : frame.toLngLat(next[0], next[1]);
    out.push({ a: prev, b: next, aLngLat: prevLL, bLngLat: nextLL, key: regionalSegmentKeyLngLat(prevLL, nextLL) });
    prev = next;
    prevLL = nextLL;
  }
  return out;
}

export interface FoundRegionalSegment {
  a: Pt;
  b: Pt;
  aLngLat: Pt;
  bLngLat: Pt;
  level: RegionalLink["level"];
  key: string;
  bridge: boolean;
  source?: "generated";
}

// Finds the closest non-removed regional road piece (64 m ground chunk or atomic bridge span)
// within `tol` metres of local point (x, y).
export function findRegionalSegment(
  region: Region | undefined,
  frame: Frame,
  x: number,
  y: number,
  tol: number,
  groundOnly = false,
): FoundRegionalSegment | null {
  if (!region?.links?.length) return null;
  const removed = removedLinkSet(region);
  let best: FoundRegionalSegment | null = null;
  let bestD = tol;
  for (const link of region.links) {
    for (let s = 0; s < link.sections.length; s++) {
      const sec = link.sections[s];
      if (sec.bridge) {
        if (groundOnly) continue;
        // Group contiguous bridge sections as one atomic span.
        const ptsLL = [...sec.points];
        while (link.sections[s + 1]?.bridge) ptsLL.push(...link.sections[++s].points.slice(1));
        if (ptsLL.length < 2) continue;
        const key = regionalSegmentKeyLngLat(ptsLL[0], ptsLL.at(-1)!);
        if (removed.has(key)) continue;
        const pts = ptsLL.map((p) => frame.toLocal(p[0], p[1]));
        let d = Infinity;
        for (let i = 1; i < pts.length; i++) d = Math.min(d, pointSegDist(x, y, pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1]));
        if (d <= bestD) {
          bestD = d;
          best = { a: pts[0], b: pts.at(-1)!, aLngLat: ptsLL[0], bLngLat: ptsLL.at(-1)!, level: link.level, key, bridge: true, ...(link.source && { source: link.source }) };
        }
        continue;
      }
      for (let i = 1; i < sec.points.length; i++) {
        const aRaw = frame.toLocal(sec.points[i - 1][0], sec.points[i - 1][1]);
        const bRaw = frame.toLocal(sec.points[i][0], sec.points[i][1]);
        // Fast reject before subdividing long regional legs.
        if (pointSegDist(x, y, aRaw[0], aRaw[1], bRaw[0], bRaw[1]) > bestD + 1) continue;
        for (const ch of regionalGroundChunks(sec.points[i - 1], sec.points[i], frame)) {
          if (removed.has(ch.key)) continue;
          const d = pointSegDist(x, y, ch.a[0], ch.a[1], ch.b[0], ch.b[1]);
          if (d <= bestD) {
            bestD = d;
            best = { ...ch, level: link.level, bridge: false, ...(link.source && { source: link.source }) };
          }
        }
      }
    }
  }
  return best;
}
