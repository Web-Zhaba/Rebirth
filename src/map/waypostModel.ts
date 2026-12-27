import { cylinder, Mesh, rgb, type Model, type P3, type XY } from "./modelGeometry";
import { L } from "../i18n";
import type { Waypost } from "./regionalWayposts";
import {
  buildBakedModel,
  WAYPOST_BASE_DATA,
  WAYPOST_BENCH_DATA,
  WAYPOST_CAIRN_DATA,
  WAYPOST_CAP_DATA,
  type BakedModelData,
} from "./scultaAssets/props";

const wood = rgb("#745137"), end = rgb("#ad8661"), board = rgb("#573b2c"), paint = rgb("#ffedb9"), iron = rgb("#3a3530");
const box = (x: number, y: number, dx = 1, dy = 0) => ({ cx: x, cy: y, ux: dx, uy: dy, len: 1, wid: 1 });
type Stroke = [number, number, number, number];
type Inscription = { w: number; h: number; rects: Stroke[] };
const names = new Map<string, Inscription>();

// Rasterise the actual localized name once. Coalesce equal spans vertically, so both faces share
// one compact paint pattern with no font atlas, new shader, DOM overlays or per-frame text work.
function inscription(s: string): Inscription {
  const cached = names.get(s); if (cached) return cached;
  const canvas = document.createElement("canvas"), ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  const font = "bold 20px Georgia, serif"; ctx.font = font;
  const words = s.split(/\s+/), lines: string[] = [];
  let line = "";
  for (const w of words) {
    const next = line ? line + " " + w : w;
    if (line && ctx.measureText(next).width > 185) { lines.push(line); line = w; } else line = next;
  }
  lines.push(line);
  canvas.width = Math.max(2, Math.min(1024, Math.ceil(Math.max(...lines.map(l => ctx.measureText(l).width))) + 3));
  canvas.height = lines.length * 23; ctx.font = font; ctx.fillStyle = "white"; ctx.textAlign = "center";
  lines.forEach((s, i) => ctx.fillText(s, canvas.width / 2, i * 23 + 19, canvas.width - 2));
  const { width: w, height: h } = canvas, pixels = ctx.getImageData(0, 0, w, h).data, rects: Stroke[] = [];
  let prev = new Map<string, Stroke>();
  for (let y = 0; y < h; y++) {
    const row = new Map<string, Stroke>();
    for (let x = 0; x < w;) {
      if (pixels[(y * w + x) * 4 + 3] < 92) { x++; continue; }
      const start = x;
      while (x < w && pixels[(y * w + x) * 4 + 3] >= 92) x++;
      const key = start + ":" + x, prior = prev.get(key);
      const rect: Stroke = prior ?? [start, y, x, y + 1]; rect[3] = y + 1; if (!prior) rects.push(rect); row.set(key, rect);
    }
    prev = row;
  }
  const value = { w, h, rects }; if (names.size >= 128) names.clear(); names.set(s, value); return value;
}

function append(out: Model, m: Model) {
  const k = out.positions.length / 3;
  for (const p of m.positions) out.positions.push(p);
  for (const n of m.normals) out.normals.push(n);
  for (const c of m.colors) out.colors.push(c);
  for (const f of m.facade) out.facade.push(f);
  for (const i of m.indices) out.indices.push(i + k);
}

function appendBaked(out: Model, data: BakedModelData, dx: number, dy: number, dz: number, yaw = 0) {
  append(out, buildBakedModel(data, { dx, dy, dz, yaw }));
}

export function waypostModel(post: Waypost, at: XY, ground: number, detailGround: number | null, text: boolean): Model {
  const mesh = new Mesh(box(...at)), g = ground;
  const h = 1.98 + 0.38 * (post.arrows.length - 1);
  // Baked stone & iron footing collar (sunk 2 cm for slope seating) + variable-height octagonal shaft + carved cap finial.
  appendBaked(mesh.m, WAYPOST_BASE_DATA, at[0], at[1], g - 0.02);
  cylinder(mesh, [0, 0, g - 0.24], [0, 0, g + h + 0.04], 0.115, wood, end, 8);
  appendBaked(mesh.m, WAYPOST_CAP_DATA, at[0], at[1], g + h - 0.02);
  post.arrows.forEach((a, i) => {
    const m = new Mesh(box(...at, a.dx, a.dy)), z = g + h - i * 0.38;
    const name = L(...a.name);
    const ink = text ? inscription(name) : null, len = Math.min(2.28, Math.max(1.20, 0.50 + 0.102 * [...name].length));
    const tail = -0.14, tip = len + 0.18, hh = 0.168;
    // Five-corner wooden fingerboard: the tip is in the outgoing route tangent, never a compass bearing to town.
    const profile: XY[] = [[tail, -hh], [len, -hh], [tip, 0], [len, hh], [tail, hh]];
    const p = (j: number, d: number): P3 => [profile[j][0], d, z + profile[j][1]];
    for (const side of [-0.066, 0.066]) for (let n = 1; n < 4; n++) m.flat(p(0, side), p(n, side), p(n + 1, side), board, undefined, [0, side, 0]);
    for (let j = 0; j < 5; j++) { const k = (j + 1) % 5; m.flat(p(j, -0.066), p(k, -0.066), p(k, 0.066), end); m.flat(p(j, -0.066), p(k, 0.066), p(j, 0.066), end); }
    for (const side of [-1, 1]) {
      const d = side * 0.069, n: P3 = [0, side, 0];
      // The right-hand direction reverses on the far face; the inscription never appears mirrored.
      if (ink) {
        const scale = Math.min((len - 0.25) / ink.w, 0.247 / ink.h), left = (len + 0.14 - ink.w * scale) / 2;
        for (const [x0, y0, x1, y1] of ink.rects) {
          const x = (u: number) => left + (side < 0 ? u : ink.w - u) * scale;
          const y = (v: number) => z + (ink.h / 2 - v) * scale;
          const q = m.vert(x(x0), d, y(y0), n, paint); m.vert(x(x1), d, y(y0), n, paint); m.vert(x(x1), d, y(y1), n, paint); m.vert(x(x0), d, y(y1), n, paint);
          m.idx(q, q + 1, q + 2); m.idx(q, q + 2, q + 3);
        }
      }
      cylinder(m, [0, d, z], [0, d + side * 0.012, z], 0.029, iron, iron, 5);
    }
    append(mesh.m, m.m);
  });
  const dr = Math.hypot(at[0] - post.at[0], at[1] - post.at[1]);
  if (post.detail && detailGround !== null && dr > 0) {
    const dx = (at[0] - post.at[0]) / dr, dy = (at[1] - post.at[1]) / dr;
    const ox = at[0] + dx * 1.65, oy = at[1] + dy * 1.65;
    // Align baked +X along (-dy, dx), matching the original roadside box tangent.
    const yaw = Math.atan2(dx, -dy);
    if (post.detail === "bench") appendBaked(mesh.m, WAYPOST_BENCH_DATA, ox, oy, detailGround - 0.02, yaw);
    else appendBaked(mesh.m, WAYPOST_CAIRN_DATA, ox, oy, detailGround - 0.02, yaw);
  }
  return mesh.m;
}
