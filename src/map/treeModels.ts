import { calendar, DAYS_PER_SEASON } from "../sim/clock";
import { TREE_COLORS } from "../ui/palette";
import { Mesh, revolve, rgb, type Model, type P3, type RGB } from "./modelGeometry";
import { TREE_HEIGHT, TREE_KINDS, type TreeKind } from "../world/trees";
import { deciduousSprays } from "./deciduousSprays";
import { needleBoughs } from "./needleBoughs";
import { SHAPES, TREE_LOOK, type Branch } from "./treeShapes";

// One tree of each kind, 1 m tall, on the shared mesh of modelGeometry.ts; the forest (engine/scene/treeAtlas.ts) scales, turns
// and sways each instance. `crown` marks the vertices of the foliage (1) against the trunk (0): the layer recolours
// seasonal crowns and whitens snow on them. The small details (a bush, a clump of reeds, a boulder) are built the same
// way and drawn by the same layer: a boulder is all "crown" (snow lies on its top), its colour kept through the year.

export interface TreeModel extends Model {
  crown: number[]; // per vertex
  resourceShape?: TreeModel; // unchanged mesh for axe/crosshair picking; only decorated species need one
}

export const leafOf = (kind: TreeKind): string => TREE_LOOK[kind].leaf;
export const KIND_INFO = Object.fromEntries(TREE_KINDS.map((kind) => [
  kind, { tall: TREE_HEIGHT[kind], season: TREE_LOOK[kind].season, sway: TREE_LOOK[kind].sway },
])) as Record<TreeKind, { tall: number; season: "leaf" | "reed" | null; sway: number }>;

const hash1 = (k: number) => {
  const x = Math.sin(k * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
};

// A clump of reeds: thin blades leaning out from the middle, a few with a brown head (not recoloured, no snow).
function reeds(mesh: Mesh): number {
  const green = rgb(TREE_COLORS.reed), head = rgb(TREE_COLORS.cattail);
  for (let b = 0; b < 12; b++) {
    const a = hash1(b) * Math.PI * 2, r0 = 0.05 * hash1(b + 50), lean = 0.1 + 0.3 * hash1(b + 100), h = 0.6 + 0.4 * hash1(b + 150);
    const c = Math.cos(a), s = Math.sin(a), w = 0.11; // blades are drawn broader than real leaves: thinner than a pixel they would vanish
    const bx = c * r0, by = s * r0, tx = c * (r0 + lean), ty = s * (r0 + lean);
    const n: [number, number, number] = [c, s, 0.3];
    const p = [mesh.vert(bx - s * w, by + c * w, 0, n, green), mesh.vert(bx + s * w, by - c * w, 0, n, green), mesh.vert(tx, ty, h, n, green)];
    mesh.idx(p[0], p[1], p[2]);
  }
  const first = mesh.m.positions.length / 3;
  for (let b = 0; b < 2; b++) {
    const a = hash1(b + 200) * Math.PI * 2, r = 0.06 + 0.1 * hash1(b + 250), h = 0.68 + 0.14 * hash1(b + 300);
    revolve(mesh, Math.cos(a) * r, Math.sin(a) * r, h, [[0.02, 0], [0.028, 0.04], [0.028, 0.12], [0, 0.16]], head, 4);
  }
  return first; // the heads start here
}

// A fractured block, with asymmetric planar faces and a buried wedge rather than a round pebble.
function boulder(mesh: Mesh): void {
  const base: P3[] = [[-0.62, -0.22, -0.45], [0.28, -0.29, -0.37], [0.64, -0.04, -0.45], [0.28, 0.27, -0.42], [-0.52, 0.26, -0.45]];
  const shoulder: P3[] = [[-0.60, -0.18, 0.45], [0.23, -0.33, 0.18], [0.67, -0.08, 0.14], [0.27, 0.29, 0.22], [-0.55, 0.27, 0.48]];
  const crown: P3[] = [[-0.37, -0.02, 0.88], [0.14, -0.23, 0.60], [0.47, -0.06, 0.36], [0.10, 0.21, 0.64], [-0.29, 0.18, 0.82]];
  const top: P3 = [0.06, 0.01, 0.67];
  const stone = rgb(TREE_COLORS.stone);
  for (let i = 0; i < base.length; i++) {
    const j = (i + 1) % base.length;
    const hint: P3 = [shoulder[i][0] + shoulder[j][0], shoulder[i][1] + shoulder[j][1], 0];
    const tint = 0.87 + hash1(i + 360) * 0.18;
    const side = stone.map((v) => v * tint) as RGB;
    const upper = stone.map((v) => v * Math.min(1.08, tint + 0.06)) as RGB;
    mesh.flat(base[i], base[j], shoulder[j], side, undefined, hint);
    mesh.flat(base[i], shoulder[j], shoulder[i], side, undefined, hint);
    mesh.flat(shoulder[i], shoulder[j], crown[j], upper, undefined, hint);
    mesh.flat(shoulder[i], crown[j], crown[i], upper, undefined, hint);
    mesh.flat(crown[i], crown[j], top, upper);
  }
}

// Levels of detail: 0 full, 1 an impostor of the full tree for the distance (treeImpostor.ts, built from level 0), 2 a
// flat crown seen from straight above.
export const TREE_LODS = 3;

// Tapered limbs also form the buttresses of the kapok and the exposed roots of the mangrove.
function branch(mesh: Mesh, limb: Branch, color: RGB): void {
  const { from, to, base, tip } = limb;
  const dx = to[0] - from[0], dy = to[1] - from[1], dz = to[2] - from[2];
  const lower: number[] = [], upper: number[] = [];
  for (let i = 0; i < 5; i++) {
    const angle = i * Math.PI * 2 / 5;
    const x = Math.cos(angle), y = Math.sin(angle);
    const z = (base - tip - dx * x - dy * y) / dz;
    const len = Math.hypot(1, z);
    const normal: P3 = [x / len, y / len, z / len];
    lower.push(mesh.vert(from[0] + base * x, from[1] + base * y, from[2], normal, color));
    upper.push(mesh.vert(to[0] + tip * x, to[1] + tip * y, to[2], normal, color));
  }
  for (let i = 0; i < 5; i++) {
    const next = (i + 1) % 5;
    mesh.idx(lower[i], lower[next], upper[next]);
    mesh.idx(lower[i], upper[next], upper[i]);
  }
}

// An arching palm frond is two folded leaflets joined along a raised midrib.
function fronds(mesh: Mesh, color: RGB): void {
  for (let i = 0; i < 11; i++) {
    const a = i * 2.4, x = Math.cos(a), y = Math.sin(a);
    const span = i % 2 ? 0.29 : 0.44;
    const tipZ = i % 2 ? 0.87 : 0.68;
    const root: P3 = [0, 0, 0.86], ridge: P3 = [x * 0.16, y * 0.16, 1];
    const tip: P3 = [x * span, y * span, tipZ];
    for (const side of [-1, 1]) {
      const edge: P3 = [ridge[0] + side * 0.06 * y, ridge[1] - side * 0.06 * x, 0.945];
      mesh.flat(root, ridge, edge, color);
      mesh.flat(ridge, tip, edge, color);
    }
  }
}

export function buildTree(kind: TreeKind, lod: 0 | 2 = 0, decorated = true): TreeModel {
  const needles = decorated && lod === 0 && (kind === "pine" || kind === "hemlock" || kind === "larch" || kind === "conifer");
  const deciduous = decorated && lod === 0 && (kind === "birch" || kind === "broadleaf");
  const mesh = new Mesh({ cx: 0, cy: 0, ux: 1, uy: 0, len: 0, wid: 0 });
  const leaf = rgb(leafOf(kind));
  let trunkVerts = 0;
  let headsFrom = Infinity; // the reeds' heads: not crown
  if (lod === 2) {
    // a hexagon, lighter in the middle (the top of the crown) than at the rim
    const { r, z } = TREE_LOOK[kind];
    const up: [number, number, number] = [0, 0, 1];
    const mid = mesh.vert(0, 0, z, up, leaf.map((v) => Math.min(1, v * 1.25)) as typeof leaf);
    const rim = Array.from({ length: 6 }, (_, k) => mesh.vert(Math.cos((k * Math.PI) / 3) * r, Math.sin((k * Math.PI) / 3) * r, z, up, leaf.map((v) => v * 0.7) as typeof leaf));
    for (let k = 0; k < 6; k++) mesh.idx(mid, rim[k], rim[(k + 1) % 6]);
  } else if (kind === "reed") headsFrom = reeds(mesh);
  else if (kind === "boulder") boulder(mesh);
  else {
    const sh = SHAPES[kind];
    const trunk = needles && (kind === "pine" || kind === "conifer") ? [...sh.trunk, [0.003, 0.95] as [number, number]] : sh.trunk;
    if (trunk.length) revolve(mesh, 0, 0, 0, trunk, rgb(sh.bark), 5);
    for (const limb of sh.branches ?? []) branch(mesh, limb, rgb(sh.bark));
    trunkVerts = mesh.m.positions.length / 3;
    if (kind === "palm") fronds(mesh, leaf);
    if (deciduous) trunkVerts = deciduousSprays(mesh,kind === "birch", rgb(sh.bark).map(v=>v*.59) as RGB,leaf);
    else if (needles) needleBoughs(mesh, kind, leaf);
    else for (const c of sh.crowns) revolve(mesh, c.at[0], c.at[1], c.z, c.prof, leaf, 7);
  }
  const n = mesh.m.positions.length / 3;
  return { ...mesh.m, ...(needles || deciduous ? { resourceShape: buildTree(kind, lod, false) } : {}), crown: Array.from({ length: n }, (_, i) => (i < trunkVerts || i >= headsFrom ? 0 : 1)) };
}

// Reeds at a point of the year: last year's straw in early spring, green over the summer, drying through the autumn
// and standing straw all winter (never bare).
export function reedAt(gameMinutes: number): { a: string; b: string; t: number } {
  const cal = calendar(gameMinutes);
  const f = cal.season + (cal.dayOfSeason - 1 + cal.hour / 24) / DAYS_PER_SEASON;
  const C = TREE_COLORS;
  const ramp = (x: number, a: number, b: number) => Math.min(1, Math.max(0, (x - a) / (b - a)));
  if (f < 2) return { a: C.reedDry, b: C.reed, t: ramp(f, 0.3, 1) };
  return { a: C.reed, b: C.reedDry, t: ramp(f, 2.1, 2.8) };
}

// Deciduous crowns at a point of the year: two colours (mixed per tree) and how bare they are.
export function crownAt(gameMinutes: number): { a: string; b: string; t: number; bare: number } {
  const cal = calendar(gameMinutes);
  const f = cal.season + (cal.dayOfSeason - 1 + cal.hour / 24) / DAYS_PER_SEASON; // 0 spring .. 4
  const C = TREE_COLORS;
  const ramp = (x: number, a: number, b: number) => Math.min(1, Math.max(0, (x - a) / (b - a)));
  if (f < 1.2) return { a: C.spring, b: C.summer, t: ramp(f, 0.5, 1.2), bare: 1 - ramp(f, 0, 0.5) };
  if (f < 2) return { a: C.summer, b: C.summer, t: 0, bare: 0 };
  if (f < 2.3) return { a: C.summer, b: C.autumn, t: ramp(f, 2, 2.3), bare: 0 };
  return { a: C.autumn, b: C.autumnLate, t: 1, bare: ramp(f, 2.75, 3.1) };
}
