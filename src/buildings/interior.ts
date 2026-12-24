import type { Building } from "../sim/types";
import { edgeFrame, facadeDirection, frontEdge, type PlanPoint } from "./facade";
import { isTemplateId, RULES } from "./rules";
import type { BuildingRules } from "./types";

const rules: Record<string, BuildingRules> = RULES;

export type RoomPoint = [number, number, number];
export type Fixture = "door" | "table" | "bench" | "bed" | "stove";
type Furniture = Fixture | "chest";
export type HouseAction = "eat" | "rest" | "sleep" | "warm";
export const fixtureFor: Record<HouseAction, Fixture> = { eat: "table", rest: "bench", sleep: "bed", warm: "stove" };
export type RoomBox = readonly [u0: number, v0: number, u1: number, v1: number];
export interface RoomFixture { id: Furniture; box: RoomBox; height: number }
export interface InteriorLayout {
  id: number;
  ring: PlanPoint[];
  doorEdge: number;
  toLocal(x: number, y: number): PlanPoint;
  toWorld(u: number, v: number): PlanPoint;
  toLocalHeading(heading: number): number;
  outside: PlanPoint;
  inward: number;
  spawn: PlanPoint;
  height: number;
  fixtures: RoomFixture[];
}

const RAD = Math.PI / 180;
const WALL = .19;
const DOOR_HALF = .57;
const BODY_R = .34;
const INDOOR_REACH = 2.15;
const EXTERIOR_REACH = 2.7;
const cache = new WeakMap<Building, InteriorLayout | null>();
const wrap = (deg: number) => ((deg % 360) + 360) % 360;

function inside(ring: readonly PlanPoint[], u: number, v: number, pad = 0): boolean {
  let yes = false;
  for (let i = 0; i < ring.length; i++) {
    const [x, y] = ring[i], [nx, ny] = ring[(i + 1) % ring.length];
    const dx = nx - x, dy = ny - y;
    if ((y > v) !== (ny > v) && u < x + dx * (v - y) / dy) yes = !yes;
    const t = Math.max(0, Math.min(1, ((u - x) * dx + (v - y) * dy) / (dx * dx + dy * dy)));
    if (Math.hypot(u - x - dx * t, v - y - dy * t) < pad - 1e-5) return false;
  }
  return yes;
}

function firstWall(ring: readonly PlanPoint[], u: number, v: number, du: number, dv: number): number {
  let nearest = Infinity;
  for (let i = 0; i < ring.length; i++) {
    const [x, y] = ring[i], [nx, ny] = ring[(i + 1) % ring.length];
    const dx = nx - x, dy = ny - y, det = du * dy - dv * dx;
    if (Math.abs(det) < 1e-6) continue;
    const t = ((x - u) * dy - (y - v) * dx) / det;
    const along = ((x - u) * dv - (y - v) * du) / det;
    if (along >= 0 && along <= 1 && t > 1e-5 && t < nearest) nearest = t;
  }
  return nearest;
}

function roomFor(b: Building): InteriorLayout | null {
  if (b.state !== "active" || b.asItWas || !isTemplateId(b.template) || rules[b.template].interior !== "dwelling") return null;
  let outline = b.footprint.filter(([x, y], i, a) => Math.hypot(x - a[(i + 1) % a.length][0], y - a[(i + 1) % a.length][1]) > 1e-4);
  if (outline.length < 3) return null;
  const area = outline.reduce((s, [x, y], i) => {
    const [tx, ty] = outline[(i + 1) % outline.length];
    return s + x * ty - y * tx;
  }, 0);
  if (area < 0) outline = outline.reverse();
  const doorEdge = frontEdge(outline, facadeDirection(b));
  if (doorEdge < 0) return null;
  const { m, t, n } = edgeFrame(outline, doorEdge);
  const inward = wrap(Math.atan2(-n[0], -n[1]) / RAD);
  const toLocal = (x: number, y: number): PlanPoint => {
    const dx = x - m[0], dy = y - m[1];
    return [dx * t[0] + dy * t[1], -dx * n[0] - dy * n[1]];
  };
  const toWorld = (u: number, v: number): PlanPoint => [m[0] + t[0] * u - n[0] * v, m[1] + t[1] * u - n[1] * v];
  // Keep the full footprint, including re-entrant corners of a restored foundation; the visible walls and collision
  // both use this same plan. The door's local origin comes from the same facade edge as the exterior mesh.
  const ring = outline.map(([x, y]) => toLocal(x, y));
  const minU = Math.min(...ring.map(p => p[0])), maxU = Math.max(...ring.map(p => p[0]));
  const minV = Math.min(...ring.map(p => p[1])), depth = Math.max(...ring.map(p => p[1]));
  const width = maxU - minU;
  const spawnV = [1.2, .95, .72].find(v => inside(ring, 0, v, BODY_R));
  if (spawnV === undefined) return null;
  const spawn = toWorld(0, spawnV);
  const fixtures: RoomFixture[] = [{ id: "door", box: [-DOOR_HALF, WALL - .025, DOOR_HALF, WALL + .09], height: 2.03 }];
  const place = (id: Furniture, u: number, v: number, w: number, d: number, height: number) => {
    const boxAt = (x: number, y: number): RoomBox => [x - w / 2, y - d / 2, x + w / 2, y + d / 2];
    const fits = ([x0, y0, x1, y1]: RoomBox) => {
      const corners: PlanPoint[] = [[x0,y0],[x1,y0],[x1,y1],[x0,y1]];
      if (!corners.every(([px,py],i) => {
        const [nx,ny] = corners[(i+1) % corners.length];
        return inside(ring, px, py, .14) && firstWall(ring, px, py, nx-px, ny-py) > 1;
      })) return false;
      if (x0 < .65 && x1 > -.65 && y0 < spawnV + .6 && y1 > 0) return false;
      return fixtures.every(({box: [a,b,c,d]}) => x1 < a - .7 || x0 > c + .7 || y1 < b - .7 || y0 > d + .7);
    };
    let choice = boxAt(u, v);
    if (!fits(choice)) {
      let best = Infinity;
      for (let i = 1; i < 16; i++) for (let j = 1; j < 16; j++) {
        const x = minU + i * width / 16, y = minV + j * (depth - minV) / 16;
        const dist = (x-u)**2 + (y-v)**2;
        if (dist >= best) continue;
        const candidate = boxAt(x,y);
        if (fits(candidate)) { best = dist; choice = candidate; }
      }
      if (!Number.isFinite(best)) return;
    }
    fixtures.push({ id, box: choice, height });
  };
  place("table", minU + width * .71, depth * .42, Math.min(1.7, width * .27), .93, .96);
  place("bench", minU + width * .83, depth * .69, Math.min(1.65, width * .27), .53, .89);
  place("bed", minU + width * .20, depth - 1.48, 1.18, 2.14, 1.04);
  place("stove", minU + width * .23, depth * .32, 1.18, 1.22, 1.34);
  if (fixtures.length !== 5) return null;
  if (width > 9.5 && depth > 10.5) {
    place("bed", minU + width * .41, depth - 1.48, 1.18, 2.14, 1.04);
    place("chest", minU + width * .34, depth * .60, .98, .62, .60);
  }
  return { id: b.id, ring, doorEdge, toLocal, toWorld, toLocalHeading: h => wrap(h - inward), inward, spawn, outside: toWorld(0, -1.25), height: Math.max(2.5, Math.min(3.4, b.height * .58)), fixtures };
}

export function interiorLayout(b: Building | undefined): InteriorLayout | null {
  if (!b) return null;
  if (!cache.has(b)) cache.set(b, roomFor(b));
  return cache.get(b) ?? null;
}

function rayBox(origin: RoomPoint, direction: RoomPoint, lo: RoomPoint, hi: RoomPoint): number | null {
  let near = 0, far = Infinity;
  for (let a = 0; a < 3; a++) {
    if (Math.abs(direction[a]) < 1e-6) {
      if (origin[a] < lo[a] || origin[a] > hi[a]) return null;
    } else {
      const t0 = (lo[a] - origin[a]) / direction[a], t1 = (hi[a] - origin[a]) / direction[a];
      near = Math.max(near, Math.min(t0, t1));
      far = Math.min(far, Math.max(t0, t1));
      if (near > far) return null;
    }
  }
  return near;
}

interface Aim { x: number; y: number; heading: number; elevation?: number; roomEyeHeight?: number }

export function aimAtEntrance(layout: InteriorLayout, pose: Aim): number | null {
  const [u, v] = layout.toLocal(pose.x, pose.y);
  if (v >= -.2 || Math.abs(u) > EXTERIOR_REACH) return null;
  const yaw = layout.toLocalHeading(pose.heading) * RAD;
  const pitch = (pose.elevation ?? 0) * RAD;
  const d = rayBox([u, v, pose.roomEyeHeight ?? 1.54], [Math.sin(yaw) * Math.cos(pitch), Math.cos(yaw) * Math.cos(pitch), Math.sin(pitch)],
    [-DOOR_HALF - .06, -.1, .06], [DOOR_HALF + .06, .05, 2.27]);
  return d !== null && d <= EXTERIOR_REACH ? d : null;
}

type Interactable = RoomFixture & { id: Fixture };

export function aimInRoom(layout: InteriorLayout, pose: Aim): { fixture: Interactable; dist: number } | null {
  const [u, v] = layout.toLocal(pose.x, pose.y);
  const yaw = layout.toLocalHeading(pose.heading) * RAD, pitch = (pose.elevation ?? 0) * RAD;
  const direction: RoomPoint = [Math.sin(yaw) * Math.cos(pitch), Math.cos(yaw) * Math.cos(pitch), Math.sin(pitch)];
  const wall = firstWall(layout.ring, u, v, direction[0], direction[1]);
  let hit: { fixture: RoomFixture; dist: number } | null = null;
  for (const f of layout.fixtures) {
    const [x0, y0, x1, y1] = f.box;
    const dist = rayBox([u, v, pose.roomEyeHeight ?? 1.5], direction, [x0 - .06, y0 - .06, 0], [x1 + .06, y1 + .06, f.height + .08]);
    if (dist !== null && dist <= INDOOR_REACH && dist <= wall && (!hit || dist < hit.dist)) hit = { fixture: f, dist };
  }
  return hit && hit.fixture.id !== "chest" ? { fixture: { ...hit.fixture, id: hit.fixture.id }, dist: hit.dist } : null;
}

export function fixtureInReach(layout: InteriorLayout, id: Fixture, pose: Aim): boolean {
  // The worker verifies real room, position and heading. The view additionally picks the visible prop in 3D.
  const [u, v] = layout.toLocal(pose.x, pose.y);
  if (!inside(layout.ring, u, v, BODY_R - .025)) return false;
  const yaw = layout.toLocalHeading(pose.heading) * RAD;
  const du = Math.sin(yaw), dv = Math.cos(yaw);
  const wall = firstWall(layout.ring, u, v, du, dv);
  return layout.fixtures.some(f => {
    if (f.id !== id) return false;
    const [x0, y0, x1, y1] = f.box;
    const d = rayBox([u, v, .5], [du, dv, 0], [x0 - .09, y0 - .09, 0], [x1 + .09, y1 + .09, f.height + .1]);
    return d !== null && d <= INDOOR_REACH + .04 && d <= wall;
  });
}

export function canStandInRoom(layout: InteriorLayout, pos: PlanPoint, padding = 0): boolean {
  const [u, v] = layout.toLocal(...pos);
  const r = BODY_R - padding;
  return inside(layout.ring, u, v, r) && layout.fixtures.every(({ box: [x0, y0, x1, y1] }) => {
    const dx = Math.max(x0 - u, u - x1, 0), dy = Math.max(y0 - v, v - y1, 0);
    return Math.hypot(dx, dy) >= r;
  });
}

export function moveInRoom(layout: InteriorLayout, from: PlanPoint, to: PlanPoint): PlanPoint {
  if (canStandInRoom(layout, to)) return to;
  const [u, v] = layout.toLocal(...from), [nu, nv] = layout.toLocal(...to);
  const a = layout.toWorld(nu, v), b = layout.toWorld(u, nv);
  return canStandInRoom(layout, a) ? a : canStandInRoom(layout, b) ? b : from;
}
