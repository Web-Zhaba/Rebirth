import { BIOMES, type Biome } from "./biomeCatalog";
import type { BiomeMap } from "./biomeMap";

export { BIOMES, biomeId, type Biome, type BiomeKey } from "./biomeCatalog";
export { biomeAt, decodeBiomeMap, loadBiomeMap, type BiomeMap } from "./biomeMap";

// Biomes of the rewilded Earth: which one covers a place, and the colour the drape bake paints
// as the land's base under the landcover polygons (engine/bake/drape.ts). The map is RESOLVE Ecoregions 2017
// rasterised by scripts/bake-biomes.mjs: an equirectangular grid of class ids (BIOMES[id - 1]), the sea filled with
// the nearest land's class, since the drape decides water.
//
// A place's colour blends the four map pixels around it, at a point warped by world-space noise, so borders read as
// ragged ecotones rather than 10 km squares; low-frequency patches mix in each biome's second tone. Noise runs on the
// unit-sphere position: no seam at the antimeridian or between pages.

const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const TONES = BIOMES.map((b: Biome) => ({ far: rgb(b.far), alt: rgb(b.alt), open: rgb(b.open), cold: b.cold ? rgb(b.cold) : null }));

// Value noise on the integer lattice, 0..1.
function hash(i: number, j: number, k: number): number {
  let h = Math.imul(i, 0x27d4eb2d) ^ Math.imul(j, 0x165667b1) ^ Math.imul(k, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
function noise(x: number, y: number, z: number): number {
  const i = Math.floor(x);
  const j = Math.floor(y);
  const k = Math.floor(z);
  const fx = x - i;
  const fy = y - j;
  const fz = z - k;
  const u = fx * fx * (3 - 2 * fx);
  const v = fy * fy * (3 - 2 * fy);
  const w = fz * fz * (3 - 2 * fz);
  const h000 = hash(i, j, k);
  const h100 = hash(i + 1, j, k);
  const h010 = hash(i, j + 1, k);
  const h110 = hash(i + 1, j + 1, k);
  const h001 = hash(i, j, k + 1);
  const h101 = hash(i + 1, j, k + 1);
  const h011 = hash(i, j + 1, k + 1);
  const h111 = hash(i + 1, j + 1, k + 1);
  const a = h000 + (h100 - h000) * u;
  const b = h010 + (h110 - h010) * u;
  const c = h001 + (h101 - h001) * u;
  const d = h011 + (h111 - h011) * u;
  const near = a + (b - a) * v;
  return near + (c + (d - c) * v - near) * w;
}

const R_KM = 6371;
const WARP = [
  { f: R_KM / 70, deg: 0.4 }, // cells (km) and how far they push the sample point (deg of latitude)
  { f: R_KM / 14, deg: 0.08 },
];
const PATCH = [R_KM / 180, R_KM / 30];
const smooth = (a: number, b: number, t: number) => {
  const k = Math.min(1, Math.max(0, (t - a) / (b - a)));
  return k * k * (3 - 2 * k);
};

// Add class `id`'s colour, weighted, to acc: patch share p of its second tone, cold share, near share of open ground.
function addTone(acc: Float64Array, id: number, wgt: number, p: number, cold: number, near: number): void {
  const t = TONES[id - 1];
  if (!wgt || !t) return;
  for (let k = 0; k < 3; k++) {
    let far = t.far[k] + (t.alt[k] - t.far[k]) * p;
    let open = t.open[k];
    if (t.cold) {
      far += (t.cold[k] - far) * cold;
      open += (t.cold[k] - open) * cold;
    }
    acc[k] += (far + (open - far) * near) * wgt;
  }
}

// The drape and forest share the same domain warp and four raster samples.
export interface BiomeStencil {
  ids: number[];
  u: number;
  v: number;
}

export function biomeStencil(map: BiomeMap, lng: number, lat: number, out = { ids: [0, 0, 0, 0], u: 0, v: 0 }): BiomeStencil {
  const cl = Math.cos(lat * Math.PI / 180);
  return sampleBiome(map, lng, lat, cl * Math.cos(lng * Math.PI / 180), cl * Math.sin(lng * Math.PI / 180),
    Math.sin(lat * Math.PI / 180), 1 / Math.max(0.2, cl), out);
}

function sampleBiome(map: BiomeMap, lng: number, lat: number, x: number, y: number, z: number, lngScale: number, out: BiomeStencil): BiomeStencil {
  const { width: W, height: H, ids } = map;
  let dLat = 0;
  let dLng = 0;
  for (const o of WARP) {
    dLat += (noise(x * o.f, y * o.f, z * o.f) - 0.5) * 2 * o.deg;
    dLng += (noise(x * o.f + 31.7, y * o.f + 17.3, z * o.f + 5.1) - 0.5) * 2 * o.deg * lngScale;
  }
  // The four map pixels around the warped point, by their centres.
  const u = ((lng + dLng + 180) / 360) * W - 0.5;
  const v = Math.min(H - 1, Math.max(0, ((90 - lat - dLat) / 180) * H - 0.5));
  const i0 = Math.floor(u);
  const j0 = Math.floor(v);
  const fu = u - i0;
  const fv = v - j0;
  const xa = ((i0 % W) + W) % W;
  const xb = (xa + 1) % W;
  const ya = j0 * W;
  const yb = Math.min(H - 1, j0 + 1) * W;
  out.ids[0] = ids[ya + xa];
  out.ids[1] = ids[ya + xb];
  out.ids[2] = ids[yb + xa];
  out.ids[3] = ids[yb + xb];
  out.u = fu;
  out.v = fv;
  return out;
}

// Fill `out` (RGBA, row by row) with the base colour of a grid of points: `lngs` per column, `lats` per row (degrees).
// `near` 0..1 blends from the far colours to the open ground.
export function fillBiomes(map: BiomeMap, lngs: ArrayLike<number>, lats: ArrayLike<number>, near: number, out: Uint8ClampedArray): void {
  const stencil: BiomeStencil = { ids: [0, 0, 0, 0], u: 0, v: 0 };
  const cosLng = Float64Array.from(lngs, (l) => Math.cos((l * Math.PI) / 180));
  const sinLng = Float64Array.from(lngs, (l) => Math.sin((l * Math.PI) / 180));
  const acc = new Float64Array(3);
  for (let r = 0; r < lats.length; r++) {
    const lat = lats[r];
    const cl = Math.cos((lat * Math.PI) / 180);
    const sl = Math.sin((lat * Math.PI) / 180);
    const cold = smooth(30, 42, Math.abs(lat));
    const lngScale = 1 / Math.max(0.2, cl);
    for (let c = 0; c < lngs.length; c++) {
      const x = cl * cosLng[c];
      const y = cl * sinLng[c];
      const z = sl;
      const patch = 0.65 * noise(x * PATCH[0], y * PATCH[0], z * PATCH[0]) + 0.35 * noise(x * PATCH[1], y * PATCH[1], z * PATCH[1]);
      const p = smooth(0.4, 0.75, patch) * (1 - near);

      const { ids, u: fu, v: fv } = sampleBiome(map, lngs[c], lat, x, y, z, lngScale, stencil);
      acc.fill(0);
      addTone(acc, ids[0], (1 - fu) * (1 - fv), p, cold, near);
      addTone(acc, ids[1], fu * (1 - fv), p, cold, near);
      addTone(acc, ids[2], (1 - fu) * fv, p, cold, near);
      addTone(acc, ids[3], fu * fv, p, cold, near);
      const o = (r * lngs.length + c) * 4;
      out[o] = acc[0];
      out[o + 1] = acc[1];
      out[o + 2] = acc[2];
      out[o + 3] = 255;
    }
  }
}
