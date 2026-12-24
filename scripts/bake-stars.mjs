// Usage: node scripts/bake-stars.mjs <HYG v4.1 CSV> [output.pack]
// HYG by David Nash / Astronomy Nexus (CC BY-SA 4.0); see src/engine/sky/ASSETS.md.
import { readFileSync, writeFileSync } from "node:fs";

const [, , src, out = new URL("../src/engine/sky/stars.pack", import.meta.url)] = process.argv;
if (!src) throw new Error("Specify the path to hygdata_v41.csv.");
// Only numeric fields in a known CSV schema are read, but quoted names may contain commas.
const csvRow = (line) => (line.match(/(?:^|,)(?:"((?:[^"]|"")*)"|([^,]*))/g) ?? [])
  .map((cell) => cell.replace(/^,/, "").replace(/^"|"$/g, ""));
const [head, ...rows] = readFileSync(src, "utf8").trimEnd().split(/\r?\n/);
const cols = csvRow(head);
const col = (name) => {
  const index = cols.indexOf(name);
  if (index < 0) throw new Error("Missing HYG column: " + name);
  return index;
};
const [id, ra, dec, mag, ci] = ["id", "rarad", "decrad", "mag", "ci"].map(col);
const stars = [];
for (const row of rows) {
  const f = csvRow(row);
  if (f[id] === "0" || !f[ra] || !f[dec] || !f[mag] || Number(f[mag]) > 6.2) continue;
  const a = Number(f[ra]), b = Number(f[dec]);
  const v = [Math.cos(a) * Math.cos(b), Math.sin(a) * Math.cos(b), Math.sin(b)];
  const bv = Math.min(2.5, Math.max(-0.5, Number(f[ci] || 0.65)));
  const packed = (Math.round((Number(f[mag]) + 2) * 100) << 10) | Math.round((bv + 0.5) * 200);
  stars.push({ v, packed });
}

// Cube face index and orientation match celestial.wgsl. Bins overlap by the largest shader PSF support to
// preserve the same stars across seams without scanning a wider 3x3 neighbourhood per pixel.
const N = 48;
const SUPPORT = 0.012;
const heads = new Uint32Array(6 * N * N + 1);
const ids = [];
for (let face = 0; face < 6; face++) {
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const i = (face * N + y) * N + x;
      heads[i] = heads.length + ids.length;
      const u = (2 * x + 1) / N - 1, v = (2 * y + 1) / N - 1;
      const sign = 1 - 2 * (face % 2);
      const n = face < 2 ? [sign, u, v] : face < 4 ? [u, sign, v] : [u, v, sign];
      const len = Math.hypot(...n);
      // The normalization map is no more than 1-Lipschitz on each cube face, so this cap contains the whole cell.
      const cutoff = (1 - 0.5 * (Math.SQRT2 / N + SUPPORT) ** 2) * len;
      for (let j = 0; j < stars.length; j++) {
        const s = stars[j].v;
        if (s[0] * n[0] + s[1] * n[1] + s[2] * n[2] >= cutoff) ids.push(j);
      }
    }
  }
}
heads[heads.length - 1] = heads.length + ids.length;
const indexBytes = 4 * (heads.length + ids.length);
const result = Buffer.alloc(8 + indexBytes + stars.length * 16);
result.writeUInt32LE(N, 0);
result.writeUInt32LE(indexBytes, 4);
for (let i = 0; i < heads.length; i++) result.writeUInt32LE(heads[i], 8 + 4 * i);
for (let i = 0; i < ids.length; i++) result.writeUInt32LE(ids[i], 8 + 4 * (heads.length + i));
stars.forEach((s, i) => {
  const at = 8 + indexBytes + i * 16;
  s.v.forEach((c, j) => result.writeFloatLE(c, at + j * 4));
  result.writeUInt32LE(s.packed, at + 12);
});
writeFileSync(out, result);
console.log(stars.length + " stars, " + result.length + " bytes");
