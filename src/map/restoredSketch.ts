import { facadeDirection } from "../buildings/facade";
import { BUILDINGS } from "../sim/buildings";
import type { Building, FoundFoundation } from "../sim/types";
import { buildHeritageModel } from "./heritageModels";
import { clamp, orientedBox, prepareRing, PATTERN, type Model, type P3, type XY } from "./modelGeometry";
import { surfaceInk, windowGrid } from "./restoredSketchSurface";
import { buildTownModel } from "./townModels";

export const SKETCH_WIDTH = 660;
export const SKETCH_HEIGHT = 380;
const NEIGHBORS = [-1, 1, -SKETCH_WIDTH, SKETCH_WIDTH];

type Vertex = { x: number; y: number; depth: number; z: number; s: number; roofS: number };
type Point = { x: number; y: number };
type Weights = { bx: number; by: number; cx: number; cy: number };
type Triangle = {
  a: Vertex; b: Vertex; c: Vertex;
  weights: Weights;
  dzdx: number;
  dzdy: number;
  normal: P3;
  midtone: number;
  pattern: number;
  door: number;
  len: number;
  top: number;
  grid: ReturnType<typeof windowGrid>;
  pixelS: number;
  pixelZ: number;
};

const unit = (value: number) => clamp(value, 0, 1);
const fract = (value: number) => value - Math.floor(value);
const dot = (a: P3, b: P3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

// Match the finished model chosen in view/layers/buildings.ts, with a flat drawing surface beneath it.
export function restoredSketchMesh(site: Pick<FoundFoundation, "cls">, building: Building): { model: Model; front: XY } {
  const { footprint, height, template } = building;
  if (building.foundationId && (building.asItWas || BUILDINGS[template]?.monument)) {
    const { ux, uy } = orientedBox(prepareRing(footprint));
    return { model: buildHeritageModel(footprint, height, site.cls ?? ""), front: [uy, -ux] };
  }
  const front = facadeDirection(building);
  return { model: buildTownModel(footprint, height, template, { front, level: building.level, upgrading: !!building.upgrade }), front };
}

function projection(model: Model, front: XY) {
  const [ox, oy] = model.positions;
  const a = -Math.PI * 0.186;
  const cx = front[0] * Math.cos(a) - front[1] * Math.sin(a);
  const cy = front[0] * Math.sin(a) + front[1] * Math.cos(a);
  const tilt = Math.PI * 0.105;
  const sin = Math.sin(tilt), cos = Math.cos(tilt);
  const project = (x: number, y: number, z: number) => {
    const distance = (x - ox) * cx + (y - oy) * cy;
    return { x: -(x - ox) * cy + (y - oy) * cx, y: distance * sin - z * cos, depth: distance * cos + z * sin };
  };

  const points: ReturnType<typeof project>[] = [];
  const shadow: Point[] = [];
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (let i = 0; i < model.positions.length; i += 3) {
    const x = model.positions[i], y = model.positions[i + 1], z = model.positions[i + 2];
    const point = project(x, y, z);
    const ground = project(x, y, 0);
    const cast = { x: ground.x + z * 0.43, y: ground.y + z * 0.045 };
    points.push(point);
    shadow.push(cast);
    minX = Math.min(minX, point.x, cast.x); maxX = Math.max(maxX, point.x, cast.x);
    minY = Math.min(minY, point.y, cast.y); maxY = Math.max(maxY, point.y, cast.y);
  }
  const scale = Math.min((SKETCH_WIDTH - 60) / Math.max(1, maxX - minX), (SKETCH_HEIGHT - 32) / Math.max(1, maxY - minY));
  const shift = (p: Point) => ({
    x: (p.x - (minX + maxX) / 2) * scale + SKETCH_WIDTH / 2,
    y: (p.y - (minY + maxY) / 2) * scale + SKETCH_HEIGHT / 2,
  });
  return { points: points.map((p) => ({ ...p, ...shift(p) })), shadow: shadow.map(shift), light: [cy * 0.53 + cx * 0.3, -cx * 0.53 + cy * 0.3, 0.79] as P3 };
}

function triangleWeights(a: Point, b: Point, c: Point): Weights | undefined {
  const det = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  if (Math.abs(det) < 1e-5) return;
  return { bx: (c.y - a.y) / det, by: (a.x - c.x) / det, cx: (a.y - b.y) / det, cy: (b.x - a.x) / det };
}

function scanTriangle(a: Point, b: Point, c: Point, visit: (i: number, u: number, v: number) => void): void {
  const w = triangleWeights(a, b, c);
  if (!w) return;
  const l = Math.max(0, Math.floor(Math.min(a.x, b.x, c.x)));
  const r = Math.min(SKETCH_WIDTH - 1, Math.ceil(Math.max(a.x, b.x, c.x)));
  const t = Math.max(0, Math.floor(Math.min(a.y, b.y, c.y)));
  const bottom = Math.min(SKETCH_HEIGHT - 1, Math.ceil(Math.max(a.y, b.y, c.y)));
  for (let y = t; y <= bottom; y++) {
    const dy = y + 0.5 - a.y;
    for (let x = l; x <= r; x++) {
      const dx = x + 0.5 - a.x;
      const u = w.bx * dx + w.by * dy, v = w.cx * dx + w.cy * dy;
      if (u >= -1e-5 && v >= -1e-5 && u + v <= 1.00001) visit(y * SKETCH_WIDTH + x, u, v);
    }
  }
}

function hatch(axis: number, along: number, spacing: number): number {
  const row = (axis + 0.51 * Math.sin(along * 0.097 + axis * 0.15)) / spacing;
  const grain = fract((Math.floor(row + 0.5) + 71) * 0.6180339887);
  const dist = Math.abs(row - Math.round(row)) * spacing;
  return unit(1.48 + grain * 0.56 - 1.68 * dist) * unit(0.57 + 0.75 * Math.sin(along * (0.057 + grain * 0.031) + grain * 31));
}

function pigment(data: Uint8ClampedArray, index: number, ink: number): void {
  if (ink <= 0) return;
  const i = index * 4;
  data[i] = 128 - ink * 61;
  data[i + 1] = 88 - ink * 44;
  data[i + 2] = 53 - ink * 27;
  data[i + 3] = 255 * unit(ink);
}

export function drawRestoredSketch(model: Model, front: XY): Uint8ClampedArray<ArrayBuffer> {
  const size = SKETCH_WIDTH * SKETCH_HEIGHT;
  const data = new Uint8ClampedArray(size * 4);
  if (model.indices.length < 3) return data;

  const { points, shadow, light } = projection(model, front);
  const viewZ = new Float32Array(size).fill(-Infinity);
  const faceAt = new Uint32Array(size);
  const castShadow = new Uint8Array(size);
  const faces: Triangle[] = [];
  for (let i = 0; i < model.indices.length; i += 3) {
    const ia = model.indices[i], ib = model.indices[i + 1], ic = model.indices[i + 2];
    scanTriangle(shadow[ia], shadow[ib], shadow[ic], (pixel) => { castShadow[pixel] = 1; });
    const w = triangleWeights(points[ia], points[ib], points[ic]);
    if (!w) continue;

    const j = ia * 3, k = ia * 4;
    const normal: P3 = [model.normals[j], model.normals[j + 1], model.normals[j + 2]];
    const contour = Math.hypot(normal[0], normal[1]);
    const vertex = (v: number): Vertex => ({
      ...points[v],
      z: model.positions[v * 3 + 2],
      s: model.facade[v * 4],
      roofS: contour > 1e-5 ? (-normal[1] * model.positions[v * 3] + normal[0] * model.positions[v * 3 + 1]) / contour : 0,
    });
    const a = vertex(ia), b = vertex(ib), c = vertex(ic);
    const derivative = (v0: number, v1: number, v2: number) => Math.max(0.009,
      Math.hypot((v1 - v0) * w.bx + (v2 - v0) * w.cx, (v1 - v0) * w.by + (v2 - v0) * w.cy));
    const color = 0.21 * model.colors[j] + 0.72 * model.colors[j + 1] + 0.07 * model.colors[j + 2];
    const code = Math.floor(model.facade[k + 3]);
    const door = code < 30 ? Math.floor(code / 10) : 0;
    const pattern = code - door * 10, top = model.facade[k + 2];
    const midtone = unit(0.54 * (1 - dot(normal, light)) + 0.40 * (0.58 - color) + (pattern === PATTERN.roof ? 0.09 : 0));
    const dzdx = (b.depth - a.depth) * w.bx + (c.depth - a.depth) * w.cx;
    const dzdy = (b.depth - a.depth) * w.by + (c.depth - a.depth) * w.cy;
    const id = faces.push({ a, b, c, weights: w, dzdx, dzdy, normal, midtone, pattern, door, top, len: model.facade[k + 1], grid: windowGrid(pattern, top),
      pixelS: pattern === PATTERN.roof ? derivative(a.roofS, b.roofS, c.roofS) : derivative(a.s, b.s, c.s), pixelZ: derivative(a.z, b.z, c.z) });
    scanTriangle(a, b, c, (pixel, u, v) => {
      const depth = a.depth * (1 - u - v) + b.depth * u + c.depth * v;
      if (depth <= viewZ[pixel] + 1e-6) return;
      viewZ[pixel] = depth;
      faceAt[pixel] = id;
    });
  }

  for (let i = 0; i < size; i++) {
    const id = faceAt[i];
    if (!id && !castShadow[i]) continue;
    const x = (i % SKETCH_WIDTH + 0.5) / 2, y = (Math.floor(i / SKETCH_WIDTH) + 0.5) / 2;
    const paper = fract((i ^ (i >>> 9)) * 0.7548776662);
    if (!id) {
      const softness = castShadow[i - 1] && castShadow[i + 1] && castShadow[i - SKETCH_WIDTH] && castShadow[i + SKETCH_WIDTH] ? 1 : 0.47;
      pigment(data, i, softness * (0.015 + 0.026 * paper + 0.16 * hatch(y + x * 0.15, x, 2.8)));
      continue;
    }

    const face = faces[id - 1];
    const { a, b, c, weights, dzdx, dzdy, normal, midtone, pattern, door, grid, len, top, pixelS, pixelZ } = face;
    let rim = 0;
    for (let side = 0; side < 4; side++) {
      const neighbor = i + NEIGHBORS[side];
      const next = faceAt[neighbor];
      if (next === id) continue;
      if (!next) {
        rim = Math.max(rim, 0.8);
      } else {
        const other = faces[next - 1];
        const near = side < 2 ? dzdx : dzdy;
        const far = side < 2 ? other.dzdx : other.dzdy;
        const depthJump = viewZ[i] - viewZ[neighbor] + (side % 2 - 0.5) * (near + far);
        if (depthJump > 0.07 || (depthJump >= -0.07 && dot(normal, other.normal) < 0.79)) rim = Math.max(rim, 0.56);
        else if (depthJump >= -0.07 && Math.abs(midtone - other.midtone) > 0.12) rim = Math.max(rim, 0.25);
      }
    }

    const dx = x * 2 - a.x, dy = y * 2 - a.y;
    const u = weights.bx * dx + weights.by * dy, v = weights.cx * dx + weights.cy * dy;
    const z = a.z * (1 - u - v) + b.z * u + c.z * v;
    const s = a.s * (1 - u - v) + b.s * u + c.s * v;
    const roofS = a.roofS * (1 - u - v) + b.roofS * u + c.roofS * v;
    const eave = top > 0.75 && Math.abs(normal[2]) < 0.15 ? unit(1 - Math.abs(top - z) / 0.53) * 0.21 : 0;
    const shade = unit(midtone + eave + 0.15 * unit(1 - z / 0.8));
    const wash = 0.018 + shade * (0.22 + 0.027 * Math.sin(x * 0.08 + Math.sin(y * 0.079)) + paper * 0.065);
    const h1 = hatch(x * 0.65 + y * 0.76, y - x, 3.25) * unit(shade * 1.34 - 0.08) * (pattern === PATTERN.roof ? 0.36 : 0.48);
    const h2 = hatch(x * -0.83 + y * 0.56, x + y, 3.75) * unit((shade - 0.42) * 1.55) * 0.38;
    const marks = surfaceInk(pattern, door, grid, s, len, z, top, roofS, pixelS, pixelZ, wash + h1 + h2);
    const stroke = rim * (0.78 + 0.18 * Math.sin(x * 0.19 + y * 0.14) + 0.14 * paper);
    pigment(data, i, unit(marks + (1 - marks * 0.56) * stroke));
  }
  return data;
}
