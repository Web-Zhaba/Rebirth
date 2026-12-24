import { townSeat } from "../../map/townModels";
import { BUILDINGS } from "../../sim/buildings";
import { distToEdge, ROAD_KINDS } from "../../sim/roads";
import { SHELTER_HALF_DEPTH, SHELTER_HALF_WIDTH, shelterRing } from "../../sim/shelters";
import type { Building, RoadGraph, TemporaryShelter } from "../../sim/types";
import { pointInPolygon } from "../../sim/zones";

export const WALK_SPEED_MPS = 3.2;
export const SPRINT_SPEED_MPS = 5.4;
export const PLAYER_RADIUS = 0.45;
export const EYE_BOB_AMP = 0.038;

const RAD = Math.PI / 180;

// Local metres frame: +x east, +y north; heading 0 = north (+y), 90 = east (+x).
export function moveStep(
  x: number,
  y: number,
  headingDeg: number,
  forwardInput: number,
  rightInput: number,
  dtSec: number,
  speed: number,
): [number, number] {
  if (dtSec <= 0 || speed <= 0) return [x, y];
  const mag = Math.hypot(forwardInput, rightInput);
  if (mag < 1e-6) return [x, y];
  const f = forwardInput / mag;
  const r = rightInput / mag;
  const rad = headingDeg * RAD;
  const sh = Math.sin(rad);
  const ch = Math.cos(rad);
  // forward unit = (sh, ch), right unit = (ch, -sh)
  const vx = f * sh + r * ch;
  const vy = f * ch - r * sh;
  const step = speed * dtSec;
  return [x + vx * step, y + vy * step];
}

function nearestPointOnSeg(px: number, py: number, ax: number, ay: number, bx: number, by: number): [number, number] {
  const dx = bx - ax;
  const dy = by - ay;
  const l2 = dx * dx + dy * dy;
  if (l2 < 1e-12) return [ax, ay];
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2));
  return [ax + t * dx, ay + t * dy];
}

function pushOutOfPolygon(x: number, y: number, poly: readonly [number, number][], radius: number): [number, number] {
  if (poly.length < 3) return [x, y];
  let minD2 = Infinity;
  let bestNx = 0;
  let bestNy = 0;
  let bestD = 0;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [ax, ay] = poly[j];
    const [bx, by] = poly[i];
    const [cx, cy] = nearestPointOnSeg(x, y, ax, ay, bx, by);
    const dx = x - cx;
    const dy = y - cy;
    const d2 = dx * dx + dy * dy;
    if (d2 < minD2) {
      minD2 = d2;
      bestD = Math.sqrt(d2);
      if (bestD > 1e-6) {
        bestNx = dx / bestD;
        bestNy = dy / bestD;
      } else {
        // Exactly on edge: outward normal of CCW edge (a -> b) is (by - ay, -(bx - ax)).
        const ex = bx - ax;
        const ey = by - ay;
        const el = Math.hypot(ex, ey) || 1;
        bestNx = ey / el;
        bestNy = -ex / el;
      }
    }
  }
  const inside = pointInPolygon(x, y, poly as [number, number][]);
  if (inside) {
    return [x - bestNx * (bestD + radius), y - bestNy * (bestD + radius)];
  }
  if (bestD < radius) {
    const push = radius - bestD;
    return [x + bestNx * push, y + bestNy * push];
  }
  return [x, y];
}

const PLINTH_MIN_STEP = 0.05; // groundSeat.ts MIN_STEP

function hasRaisedPad(b: Building, ground?: (x: number, y: number) => number): boolean {
  const mode = townSeat(b.template);
  if (!ground || b.footprint.length < 3 || mode === "piles" || mode === "drape") return false;
  let sx = 0;
  let sy = 0;
  let top = -Infinity;
  let low = Infinity;
  for (const [x, y] of b.footprint) {
    sx += x;
    sy += y;
    const h = ground(x, y);
    if (h > top) top = h;
    if (h < low) low = h;
  }
  const ch = ground(sx / b.footprint.length, sy / b.footprint.length);
  if (ch > top) top = ch;
  if (ch < low) low = ch;
  return top - low >= PLINTH_MIN_STEP;
}

function isSolidBuilding(b: Building, ground?: (x: number, y: number) => number): boolean {
  if (b.state === "planned") return false;
  const t = BUILDINGS[b.template];
  if (!t) return true;
  if (t.workSite) return false;
  if (t.openGround && !t.water) return hasRaisedPad(b, ground);
  return true;
}

// Resolves player circle against solid building footprints (2 iterations so corners slide cleanly).
export function resolveBuildingCollision(
  x: number,
  y: number,
  buildings: Record<number, Building> | null | undefined,
  radius = PLAYER_RADIUS,
  ground?: (x: number, y: number) => number,
): [number, number] {
  if (!buildings) return [x, y];
  let cx = x;
  let cy = y;
  const list = Object.values(buildings);
  const pad = radius + 1;
  for (let pass = 0; pass < 2; pass++) {
    for (const b of list) {
      if (b.footprint.length < 3) continue;
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      for (const [fx, fy] of b.footprint) {
        if (fx < minX) minX = fx;
        if (fx > maxX) maxX = fx;
        if (fy < minY) minY = fy;
        if (fy > maxY) maxY = fy;
      }
      if (cx < minX - pad || cx > maxX + pad || cy < minY - pad || cy > maxY + pad) continue;
      if (!isSolidBuilding(b, ground)) continue;
      [cx, cy] = pushOutOfPolygon(cx, cy, b.footprint, radius);
    }
  }
  return [cx, cy];
}

export function resolveShelterCollision(
  x: number,
  y: number,
  shelters: readonly TemporaryShelter[] | undefined,
  radius = PLAYER_RADIUS,
): [number, number] {
  const reach = Math.hypot(SHELTER_HALF_WIDTH, SHELTER_HALF_DEPTH) + radius;
  for (const h of shelters ?? []) {
    if (Math.abs(x - h.x) > reach || Math.abs(y - h.y) > reach) continue;
    [x, y] = pushOutOfPolygon(x, y, shelterRing(h), radius);
  }
  return [x, y];
}

export interface RuinCollider {
  ring: readonly [number, number][];
  pieces: readonly { quad: readonly [number, number][]; h: number }[] | null;
}

export interface CircleCollider {
  x: number;
  y: number;
  r: number;
}

// Resolves player circle against excavated ruin wall pieces (2 iterations so corners slide cleanly).
export function resolveRuinCollision(
  x: number,
  y: number,
  ruins: readonly RuinCollider[] | null | undefined,
  radius = PLAYER_RADIUS,
): [number, number] {
  if (!ruins || ruins.length === 0) return [x, y];
  let cx = x;
  let cy = y;
  for (let pass = 0; pass < 2; pass++) {
    for (const ruin of ruins) {
      if (!ruin.pieces || ruin.pieces.length === 0 || ruin.ring.length < 3) continue;
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      for (const [rx, ry] of ruin.ring) {
        if (rx < minX) minX = rx;
        if (rx > maxX) maxX = rx;
        if (ry < minY) minY = ry;
        if (ry > maxY) maxY = ry;
      }
      const pad = radius + 2;
      if (cx < minX - pad || cx > maxX + pad || cy < minY - pad || cy > maxY + pad) continue;
      for (const piece of ruin.pieces) {
        if (piece.quad.length < 3) continue;
        [cx, cy] = pushOutOfPolygon(cx, cy, piece.quad, radius);
      }
    }
  }
  return [cx, cy];
}

// Resolves player circle against circular obstacles such as tree trunks (2 iterations).
export function resolveCircleCollision(
  x: number,
  y: number,
  circles: readonly CircleCollider[] | null | undefined,
  radius = PLAYER_RADIUS,
): [number, number] {
  if (!circles || circles.length === 0) return [x, y];
  let cx = x;
  let cy = y;
  for (let pass = 0; pass < 2; pass++) {
    for (const c of circles) {
      const minD = c.r + radius;
      const dx = cx - c.x;
      const dy = cy - c.y;
      const d2 = dx * dx + dy * dy;
      if (d2 >= minD * minD) continue;
      const d = Math.sqrt(d2);
      if (d > 1e-6) {
        const scale = minD / d;
        cx = c.x + dx * scale;
        cy = c.y + dy * scale;
      } else {
        cx = c.x + minD;
        cy = c.y;
      }
    }
  }
  return [cx, cy];
}

export function isOnBridge(x: number, y: number, roads: RoadGraph | null | undefined): boolean {
  if (!roads) return false;
  for (const e of Object.values(roads.edges)) {
    if (e.done < e.labor) continue;
    if (e.kind !== "footbridge" && e.kind !== "bridge" && e.kind !== "stonebridge") continue;
    const band = ROAD_KINDS[e.kind].width * 0.75 + 1.5;
    if (distToEdge(roads, e, x, y) <= band) return true;
  }
  return false;
}

// Signed shortest angle in [-180, 180] from headingDeg to vector (from -> to).
export function angleDiffDeg(headingDeg: number, fromX: number, fromY: number, toX: number, toY: number): number {
  const dx = toX - fromX;
  const dy = toY - fromY;
  if (dx * dx + dy * dy < 1e-8) return 0;
  const targetDeg = ((Math.atan2(dx, dy) * 180) / Math.PI + 360) % 360;
  let diff = ((targetDeg - headingDeg) % 360 + 540) % 360 - 180;
  if (diff === -180) diff = 180;
  return diff;
}

export function bobOffset(phase: number, moving: boolean, sprinting: boolean, reducedMotion: boolean): number {
  if (!moving || reducedMotion) return 0;
  return Math.sin(phase) * EYE_BOB_AMP * (sprinting ? 1.45 : 1);
}
