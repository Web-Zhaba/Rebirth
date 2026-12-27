import { describe, expect, it } from "vitest";
import { curvedHipRoof, saddleThatchRoof, windowLayoutFor } from "./culturalRoofs";
import { Mesh, PATTERN, rgb, type XY } from "./modelGeometry";
import { buildTownModel } from "./townModels";
import { resolveStyle } from "../sim/cultureCatalog";
import { cultureRole } from "../buildings/cultureRole";

const lot = (w: number, d: number): XY[] => [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]];
const styleOf = (cultureId: string, templateId: string, eraId: 1 | 3 | 4 | 5 = 1) =>
  resolveStyle({
    cultureId,
    role: cultureRole(templateId)!,
    eraId,
    site: { biomeKey: "broadleaf", available: ["raw.logs"], localEarth: true },
  })!;

const rgbEq = (r: number, g: number, b: number, hex: string, eps = 0.03) => {
  const t = rgb(hex);
  return Math.abs(r - t[0]) <= eps && Math.abs(g - t[1]) <= eps && Math.abs(b - t[2]) <= eps;
};

const makeMesh = (hl = 6, hw = 5) => new Mesh({ cx: 0, cy: 0, ux: 1, uy: 0, len: hl * 2, wid: hw * 2 });

/** Highest triangle Z directly over (x, y) among vertices/triangles matching a color filter. */
function maxRoofZAt(meshPos: number[], meshIdx: number[], meshCol: number[], x: number, y: number, match: (r: number, g: number, b: number) => boolean): number {
  let best = -Infinity;
  for (let t = 0; t < meshIdx.length; t += 3) {
    const ia = meshIdx[t] * 3, ib = meshIdx[t + 1] * 3, ic = meshIdx[t + 2] * 3;
    if (!match(meshCol[ia], meshCol[ia + 1], meshCol[ia + 2])) continue;
    const ax = meshPos[ia], ay = meshPos[ia + 1], az = meshPos[ia + 2];
    const bx = meshPos[ib], by = meshPos[ib + 1], bz = meshPos[ib + 2];
    const cx = meshPos[ic], cy = meshPos[ic + 1], cz = meshPos[ic + 2];
    const d = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
    if (Math.abs(d) < 1e-8) continue;
    const w1 = ((by - cy) * (x - cx) + (cx - bx) * (y - cy)) / d;
    const w2 = ((cy - ay) * (x - cx) + (ax - cx) * (y - cy)) / d;
    const w3 = 1 - w1 - w2;
    if (w1 >= -1e-4 && w2 >= -1e-4 && w3 >= -1e-4) {
      best = Math.max(best, w1 * az + w2 * bz + w3 * cz);
    }
  }
  return best;
}

describe("cultural roof and facade fixes", () => {
  it("curvedHipRoof keeps every corner hip rib hugging the curved roof surface", () => {
    const mesh = makeMesh(6, 5);
    const roofHex = "#323e49";
    const trimHex = "#612e24";
    curvedHipRoof(mesh, 0, 0, 4.5, 4.0, 3.0, 2.4, 1.0, 0.64, rgb(roofHex), rgb(trimHex), true);
    const { positions: p, indices: idx, colors: c } = mesh.m;
    const isRoof = (r: number, g: number, b: number) => rgbEq(r, g, b, roofHex, 0.02);
    const isTrim = (r: number, g: number, b: number) => rgbEq(r, g, b, trimHex, 0.01);
    let checked = 0;
    for (let i = 0; i < p.length; i += 3) {
      if (!isTrim(c[i], c[i + 1], c[i + 2])) continue;
      const x = p[i], y = p[i + 1], z = p[i + 2];
      // Check hip rib points strictly between ridge end and flared corner (exclude ridge beam & shibi horns).
      if (Math.abs(y) < 0.35 || Math.abs(x) > 5.45 || Math.abs(y) > 4.95) continue;
      const roofZ = maxRoofZAt(p, idx, c, x, y, isRoof);
      if (!Number.isFinite(roofZ)) continue;
      checked++;
      // Rib radius is 0.068 lifted by 0.035 -> never more than ~0.13 m above the roof slope.
      expect(z - roofZ, `hip rib floating at (${x.toFixed(2)}, ${y.toFixed(2)})`).toBeLessThanOrEqual(0.14);
      expect(roofZ - z, `hip rib buried at (${x.toFixed(2)}, ${y.toFixed(2)})`).toBeLessThanOrEqual(0.08);
    }
    expect(checked).toBeGreaterThan(20);
  });

  it("curvedHipRoof produces smooth multi-face geometry with varied smooth normals", () => {
    const mesh = makeMesh(6, 5);
    const roofHex = "#323e49";
    curvedHipRoof(mesh, 0, 0, 4.5, 4.0, 3.0, 2.4, 1.0, 0.64, rgb(roofHex), rgb("#612e24"), true);
    const { normals, colors } = mesh.m;
    const isRoof = (r: number, g: number, b: number) => rgbEq(r, g, b, roofHex, 0.02);
    const uniq = new Set<string>();
    for (let i = 0; i < normals.length; i += 3) {
      if (!isRoof(colors[i], colors[i + 1], colors[i + 2])) continue;
      uniq.add(`${normals[i].toFixed(3)},${normals[i + 1].toFixed(3)},${normals[i + 2].toFixed(3)}`);
    }
    expect(uniq.size).toBeGreaterThan(100);
  });

  it("saddleThatchRoof never lets its gable wall or slats poke above the curved thatch roof", () => {
    const mesh = makeMesh(6, 5);
    const roofHex = "#a98a4a";
    const trimHex = "#3f7b73";
    saddleThatchRoof(mesh, 0, 0, 4.5, 4.0, 3.5, 3.0, 1.08, 0.72, rgb(roofHex), rgb(trimHex), true);
    const { positions: p, indices: idx, colors: c } = mesh.m;
    const isRoof = (r: number, g: number, b: number) => rgbEq(r, g, b, roofHex, 0.02);
    const gableCol = [rgb(trimHex)[0] * 0.42, rgb(trimHex)[1] * 0.42, rgb(trimHex)[2] * 0.42];
    const slatCol = [rgb(trimHex)[0] * 0.72, rgb(trimHex)[1] * 0.72, rgb(trimHex)[2] * 0.72];
    const close = (r: number, g: number, b: number, t: number[]) =>
      Math.abs(r - t[0]) < 0.015 && Math.abs(g - t[1]) < 0.015 && Math.abs(b - t[2]) < 0.015;
    let checked = 0;
    for (let i = 0; i < p.length; i += 3) {
      if (!close(c[i], c[i + 1], c[i + 2], gableCol) && !close(c[i], c[i + 1], c[i + 2], slatCol)) continue;
      const x = p[i], y = p[i + 1], z = p[i + 2];
      const roofZ = maxRoofZAt(p, idx, c, x, y, isRoof);
      expect(Number.isFinite(roofZ), `gable/slat at (${x.toFixed(2)}, ${y.toFixed(2)})`).toBe(true);
      expect(z, `gable/slat poking through roof at (${x.toFixed(2)}, ${y.toFixed(2)})`).toBeLessThanOrEqual(roofZ - 0.15);
      checked++;
    }
    expect(checked).toBeGreaterThan(20);
  });

  it("windowLayoutFor matches PATTERN.cabin spacing and door exclusion", () => {
    const wins = windowLayoutFor(9.0, 3.6, PATTERN.cabin, true, true);
    // Door-edge centre window at u=0 is omitted; symmetric flanking windows remain.
    expect(wins.length).toBeGreaterThanOrEqual(2);
    for (const w of wins) {
      expect(w.z0).toBeCloseTo(0.9, 5);
      expect(w.z1).toBeCloseTo(1.9, 5);
      expect(Math.abs(w.u)).toBeGreaterThan(1.1);
    }
    const sideWins = windowLayoutFor(8.0, 3.6, PATTERN.cabin, true, false);
    expect(sideWins).toHaveLength(3);
    expect(sideWins.map((w) => Number(w.u.toFixed(2)))).toEqual([-2.4, 0, 2.4]);
  });

  it("nordic (culture.north) has white-framed windows and grounded bargeboards", () => {
    const m = buildTownModel(lot(9, 8), 5, "izba", { front: [0, -1], seed: 3, culture: styleOf("culture.north", "izba") });
    const { positions: p, indices: idx, colors: c } = m;
    const isRoof = (r: number, g: number, b: number) => rgbEq(r, g, b, "#343b3e", 0.04);
    const isGlass = (r: number, g: number, b: number) => rgbEq(r, g, b, "#2b3640", 0.03);
    let glassVerts = 0;
    for (let i = 0; i < p.length; i += 3) if (isGlass(c[i], c[i + 1], c[i + 2])) glassVerts++;
    expect(glassVerts, "expected 3D windows on Falu-red nordic house").toBeGreaterThan(0);

    // Every cream bargeboard vertex over the gable overhang must hug the roof edge (not float 0.5 m above it).
    const isAccent = (r: number, g: number, b: number) => rgbEq(r, g, b, "#e4d8be", 0.05);
    let outerAccent = 0;
    for (let i = 0; i < p.length; i += 3) {
      if (!isAccent(c[i], c[i + 1], c[i + 2])) continue;
      const x = p[i], y = p[i + 1], z = p[i + 2];
      // Check overhanging gable bargeboard points outside the wall footprint.
      if (Math.abs(x) < 4.9 || Math.abs(y) < 3.8 || z < 2.0) continue;
      const roofZ = maxRoofZAt(p, idx, c, x, y, isRoof);
      if (!Number.isFinite(roofZ)) continue;
      outerAccent++;
      expect(z - roofZ, `floating bargeboard at (${x.toFixed(2)}, ${y.toFixed(2)})`).toBeLessThanOrEqual(0.22);
    }
    expect(outerAccent).toBeGreaterThan(0);
  });

  it("timberframe has 3D windows on both storeys and keeps upper framing below the gambrel roof", () => {
    const m = buildTownModel(lot(10, 8), 5, "izba", { front: [0, -1], seed: 3, culture: styleOf("culture.masonry", "izba") });
    const { positions: p, indices: idx, colors: c } = m;
    const isGlass = (r: number, g: number, b: number) => rgbEq(r, g, b, "#2c3844", 0.03);
    let lower = 0, upper = 0;
    for (let i = 0; i < p.length; i += 3) {
      if (!isGlass(c[i], c[i + 1], c[i + 2])) continue;
      if (p[i + 2] < 2.5) lower++;
      else upper++;
    }
    expect(lower, "ground-floor windows").toBeGreaterThan(0);
    expect(upper, "upper-floor windows").toBeGreaterThan(0);

    const isRoof = (r: number, g: number, b: number) => rgbEq(r, g, b, "#a44f38", 0.04);
    const isBeam = (r: number, g: number, b: number) => rgbEq(r, g, b, "#3f2d21", 0.04);
    for (let i = 0; i < p.length; i += 3) {
      if (!isBeam(c[i], c[i + 1], c[i + 2])) continue;
      const x = p[i], y = p[i + 1], z = p[i + 2];
      // Check wall framing beams along the eave sides (|y| >= 4.02, excluding dormer/chimney).
      if (Math.abs(y) < 4.02 || Math.abs(x) > 4.95 || z < 3.5 || z > 5.4) continue;
      const roofZ = maxRoofZAt(p, idx, c, x, y, isRoof);
      if (!Number.isFinite(roofZ)) continue;
      expect(z, `timber beam poking through roof at (${x.toFixed(2)}, ${y.toFixed(2)})`).toBeLessThanOrEqual(roofZ + 0.02);
    }
  });

  it("russian wooden house aligns window frames with PATTERN.cabin and keeps poval/tails beneath the roof", () => {
    const m = buildTownModel(lot(9, 8), 5, "izba", { front: [0, -1], seed: 3, culture: styleOf("culture.veche", "izba") });
    const { positions: p, indices: idx, colors: c, facade: f } = m;
    // Check that PATTERN.cabin walls start below the 0.90 m window sill.
    let minCabinWallZ = Infinity;
    for (let i = 0; i < f.length; i += 4) {
      if (f[i + 3] === PATTERN.cabin && p[i * 0.75 + 2] > 0.5) {
        minCabinWallZ = Math.min(minCabinWallZ, p[i * 0.75 + 2]);
      }
    }
    expect(minCabinWallZ).toBeLessThanOrEqual(0.80);

    // No roof-piercing poval/corner log tails on the eave overhang.
    const isRoof = (r: number, g: number, b: number) => rgbEq(r, g, b, "#5c5a52", 0.04);
    const isLogDark = (r: number, g: number, b: number) => rgbEq(r, g, b, "#5f4c38", 0.04);
    for (let i = 0; i < p.length; i += 3) {
      if (!isLogDark(c[i], c[i + 1], c[i + 2])) continue;
      const x = p[i], y = p[i + 1], z = p[i + 2];
      if (Math.abs(y) < 4.02 || Math.abs(x) > 4.45 || z < 2.5 || z > 5.3) continue;
      const roofZ = maxRoofZAt(p, idx, c, x, y, isRoof);
      if (!Number.isFinite(roofZ)) continue;
      expect(z, `russian poval/tail poking through roof at (${x.toFixed(2)}, ${y.toFixed(2)})`).toBeLessThanOrEqual(roofZ + 0.02);
    }
  });

  it("terrace removes stepped stone blocks from the gable roof edges", () => {
    const m = buildTownModel(lot(9, 8), 5, "izba", { front: [0, -1], seed: 3, culture: styleOf("culture.solstice", "izba") });
    const { positions: p, colors: c } = m;
    const isStone = (r: number, g: number, b: number) => rgbEq(r, g, b, "#9f988a", 0.05);
    // No stone masonry blocks sitting near the gable edges at roof-peak height.
    for (let i = 0; i < p.length; i += 3) {
      if (!isStone(c[i], c[i + 1], c[i + 2])) continue;
      const x = p[i], z = p[i + 2];
      if (Math.abs(x) >= 4.2 && z > 5.0) {
        expect(z, `unexpected stone gable block at x=${x.toFixed(2)}, z=${z.toFixed(2)}`).toBeLessThanOrEqual(5.0);
      }
    }
  });
});
