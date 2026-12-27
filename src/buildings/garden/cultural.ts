import {
  conicalThatchRoof,
  curvedHipRoof,
  edgeSpace,
  localBox,
  miniGable,
  quadMesh,
  saddleThatchRoof,
} from "../../map/culturalRoofs";
import {
  PATTERN,
  cylinder,
  prism,
  pyramid,
  revolve,
  rgb,
  shade,
  square,
  type Mesh,
  type RGB,
  type XY,
} from "../../map/modelGeometry";
import type { ArchStyle, StyleIdentity } from "../../sim/cultureCatalog";
import { beam, groundGrid, inside, mix, pick, range, rect, streetEdge, type Ctx } from "../../map/townKit";
import { TOWN_COLORS } from "../../ui/palette";

interface Pal {
  wall: RGB;
  roof: RGB;
  accent: RGB;
  dark: RGB;
  wood: RGB;
  stone: RGB;
  straw: RGB;
  bamboo: RGB;
  clay: RGB;
  soil: RGB;
}

function makePal(c: Ctx, s: StyleIdentity): Pal {
  const { climate, materialProfileId: m, token: t } = s;
  const matWall = rgb(m === "brick" ? "#b36f54" : m === "stone" ? "#aba394" : m === "earth" ? "#cca982" : "#9c7c57");
  const baseWall = mix(matWall, rgb(t.wall), 0.78);
  const climWall = climate === "dry-hot" ? mix(baseWall, rgb("#efe3c8"), 0.14) : climate === "cold" ? shade(baseWall, 0.94) : baseWall;
  const wall = c.tint ?? climWall;
  const roof = c.tint ? mix(rgb(t.roof), c.tint, 0.4) : rgb(t.roof);
  const accent = c.tint ? mix(rgb(t.accent), c.tint, 0.35) : rgb(t.accent);
  return {
    wall,
    roof,
    accent,
    dark: shade(accent, 0.56),
    wood: shade(mix(rgb("#765336"), accent, 0.2), 0.9),
    stone: c.tint ? mix(rgb(TOWN_COLORS.stone[1]), c.tint, 0.22) : rgb("#9f988a"),
    straw: rgb("#c9a959"),
    bamboo: rgb("#b8a164"),
    clay: rgb("#c27a4e"),
    soil: pick(c, TOWN_COLORS.soil),
  };
}

function withRot90(mesh: Mesh, cx: number, cy: number, rot: boolean, fn: () => void): void {
  const v0 = mesh.m.positions.length / 3;
  fn();
  if (!rot) return;
  const w = mesh.world(cx, cy);
  const pos = mesh.m.positions, nrm = mesh.m.normals;
  const v1 = pos.length / 3;
  for (let i = v0; i < v1; i++) {
    const j = i * 3;
    const dx = pos[j] - w[0], dy = pos[j + 1] - w[1];
    pos[j] = w[0] - dy;
    pos[j + 1] = w[1] + dx;
    const nx = nrm[j], ny = nrm[j + 1];
    nrm[j] = -ny;
    nrm[j + 1] = nx;
  }
}

function saddleRoofSeat(hw: number, zTop: number, rise: number, oh: number): number {
  const t = hw / (hw + oh);
  return zTop + 0.04 + Math.max(0, (rise + 0.42) * Math.pow(t, 0.72) - rise);
}

function cappedBox(mesh: Mesh, u0: number, v0: number, u1: number, v1: number, z0: number, z1: number, side: RGB, top: RGB): void {
  localBox(mesh, u0, v0, u1, v1, z0, z1, side, top);
  quadMesh(mesh, [u0, v0, z0], [u1, v0, z0], [u1, v1, z0], [u0, v1, z0], shade(side, 0.5), undefined, [0, 0, -1]);
}

function drawGateAndFence(c: Ctx, arch: ArchStyle, pal: Pal, near: boolean): void {
  const street = streetEdge(c);
  const ring = rect(-c.hl + 0.12, -c.hw + 0.12, c.hl - 0.12, c.hw - 0.12);
  const isWall = arch === "courtyard" || arch === "sahel" || arch === "pagoda" || arch === "terrace";
  const fCol = isWall ? (arch === "terrace" ? pal.stone : pal.wall) : arch === "stilt" ? pal.bamboo : arch === "nordic" ? pal.wall : arch === "russian" ? (c.tint ? mix(rgb("#8c6d4d"), c.tint, 0.3) : rgb("#8c6d4d")) : pal.wood;
  const cCol = arch === "pagoda" ? pal.roof : arch === "russian" ? (c.tint ? mix(rgb("#7b6044"), c.tint, 0.3) : rgb("#7b6044")) : arch === "sahel" ? pal.clay : shade(fCol, 1.12);

  for (let i = 0; i < 4; i++) {
    const a = ring[i], b = ring[(i + 1) % 4];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const lerp = (t: number): XY => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    const runs: [number, number][] = i === street && len > 3.2 ? [[0, 0.5 - 1.15 / len], [0.5 + 1.15 / len, 1]] : [[0, 1]];
    for (const [t0, t1] of runs) {
      const p0 = lerp(t0), p1 = lerp(t1);
      const rlen = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
      if (rlen < 0.25) continue;
      if (isWall) {
        const h = arch === "pagoda" ? 0.85 : arch === "terrace" ? 0.72 : 0.88;
        beam(c, p0, p1, 0, h, arch === "terrace" ? 0.28 : 0.22, fCol);
        beam(c, p0, p1, h, h + 0.1, arch === "terrace" ? 0.34 : 0.28, cCol);
        for (const p of [p0, p1]) {
          const w = arch === "sahel" ? 0.38 : 0.32;
          prism(c.mesh, square(p[0], p[1], w), 0, h + (arch === "sahel" ? 0.42 : 0.24), fCol, cCol);
          if (arch === "sahel") pyramid(c.mesh, square(p[0], p[1], w), h + 0.42, 0.32, cCol);
          if (arch === "courtyard") prism(c.mesh, square(p[0], p[1], w + 0.04), h + 0.04, h + 0.16, pal.accent, pal.accent);
        }
      } else {
        const h = arch === "russian" ? 0.82 : 0.78;
        const postCol = arch === "nordic" ? pal.accent : arch === "stilt" ? pal.bamboo : arch === "russian" ? (c.tint ? mix(rgb("#6c5740"), c.tint, 0.3) : rgb("#6c5740")) : pal.wood;
        const n = near ? Math.max(1, Math.round(rlen / 1.6)) : 1;
        for (let k = 0; k <= n; k++) {
          const p: XY = [p0[0] + ((p1[0] - p0[0]) * k) / n, p0[1] + ((p1[1] - p0[1]) * k) / n];
          if (arch === "stilt" || arch === "rondavel") {
            cylinder(c.mesh, [p[0], p[1], 0], [p[0], p[1], h + (k === 0 || k === n ? 0.22 : 0.08)], 0.055, postCol, pal.dark, 5);
          } else {
            prism(c.mesh, square(p[0], p[1], 0.12), 0, h + 0.1, postCol, cCol);
          }
        }
        const zs = near ? (arch === "russian" ? [0.24, 0.48, 0.72] : [0.32, 0.66]) : [0.48];
        for (const z of zs) {
          if (arch === "stilt" || arch === "rondavel") cylinder(c.mesh, [p0[0], p0[1], z], [p1[0], p1[1], z], 0.036, arch === "stilt" ? pal.bamboo : pal.straw, pal.dark, 4);
          else beam(c, p0, p1, z, z + 0.07, 0.06, fCol);
        }
      }
    }
  }

  // Signature entrance gate / arbor spanning the open street gap!
  const sp = edgeSpace(c.mesh, ring, street);
  if (sp.e.len < 3.4) return;
  const gHalf = 1.15;
  const gTop = arch === "pagoda" ? 2.45 : arch === "sahel" ? 2.5 : 2.15;
  for (const side of [-1, 1]) {
    const u = side * gHalf;
    if (arch === "pagoda") {
      sp.slab(u - 0.18, u + 0.18, -0.18, 0.18, 0, 0.26, pal.stone, shade(pal.stone, 1.1));
      const p = sp.point(u, 0);
      cylinder(c.mesh, [p[0], p[1], 0.26], [p[0], p[1], gTop], 0.11, pal.accent, pal.dark, 7);
    } else if (arch === "sahel") {
      sp.slab(u - 0.28, u + 0.28, -0.28, 0.28, 0, 1.5, pal.wall, pal.wall);
      sp.slab(u - 0.22, u + 0.22, -0.22, 0.22, 1.5, gTop, pal.wall, pal.clay);
      const p = sp.point(u, 0);
      pyramid(c.mesh, square(p[0], p[1], 0.44), gTop, 0.48, pal.clay);
      if (near) sp.beam(u, -0.34, 1.85, u, 0.34, 1.85, 0.05, pal.dark, 4);
    } else if (arch === "courtyard" || arch === "terrace") {
      sp.slab(u - 0.26, u + 0.26, -0.26, 0.26, 0, gTop, fCol, cCol);
      if (arch === "courtyard") sp.slab(u - 0.28, u + 0.28, -0.28, 0.28, gTop - 0.32, gTop - 0.16, pal.accent, pal.accent);
    } else if (arch === "stilt" || arch === "rondavel") {
      const p = sp.point(u, 0);
      cylinder(c.mesh, [p[0], p[1], 0], [p[0], p[1], gTop], 0.09, arch === "stilt" ? pal.bamboo : pal.wood, pal.dark, 6);
    } else if (arch === "russian") {
      const ruField = c.tint ? mix(rgb("#7f7b72"), c.tint, 0.22) : rgb("#7f7b72");
      const ruPodklet = c.tint ? mix(rgb("#6c5740"), c.tint, 0.3) : rgb("#6c5740");
      sp.slab(u - 0.2, u + 0.2, -0.2, 0.2, 0, 0.16, ruField, shade(ruField, 1.08));
      sp.slab(u - 0.12, u + 0.12, -0.12, 0.12, 0.16, gTop, ruPodklet, cCol);
      if (near) sp.beam(u, 0, gTop - 0.56, u > 0 ? u - 0.42 : u + 0.42, 0, gTop - 0.12, 0.04, ruPodklet, 4);
    } else {
      sp.slab(u - 0.11, u + 0.11, -0.11, 0.11, 0, gTop, arch === "nordic" ? pal.accent : pal.wood, cCol);
    }
  }
  // Overhead gate lintel / roof cap.
  if (arch === "russian") {
    const ruRoof = c.tint ? mix(rgb("#5c5a52"), c.tint, 0.38) : rgb("#5c5a52");
    const ruLog = c.tint ? mix(rgb("#8c6d4d"), c.tint, 0.35) : rgb("#8c6d4d");
    const ruRidge = c.tint ? mix(rgb("#4e4032"), c.tint, 0.35) : rgb("#4e4032");
    const ruTrim = c.tint ? mix(rgb("#c8b99e"), c.tint, 0.28) : rgb("#c8b99e");
    sp.slab(-gHalf - 0.1, gHalf + 0.1, -0.12, 0.12, gTop - 0.18, gTop + 0.02, cCol, ruLog);
    miniGable(c.mesh, sp, 0, gHalf + 0.18, -0.44, 0.44, gTop - 0.02, 0.62, 0.14, ruRoof, ruLog, ruTrim, false);
    c.mesh.flat(sp.at(-(gHalf + 0.18), -0.44, gTop - 0.02), sp.at(gHalf + 0.18, -0.44, gTop - 0.02), sp.at(0, -0.44, gTop + 0.56), ruLog, undefined, [-sp.e.n[0], -sp.e.n[1], 0]);
    sp.beam(0, -0.52, gTop + 0.64, 0, 0.68, gTop + 0.64, 0.06, ruRidge, 6);
  } else if (arch === "nordic") {
    miniGable(c.mesh, sp, 0, gHalf + 0.18, -0.42, 0.42, gTop - 0.04, 0.65, 0.14, pal.roof, pal.wall, pal.accent, true);
    c.mesh.flat(sp.at(-(gHalf + 0.18), -0.42, gTop - 0.04), sp.at(gHalf + 0.18, -0.42, gTop - 0.04), sp.at(0, -0.42, gTop + 0.56), pal.wall, undefined, [-sp.e.n[0], -sp.e.n[1], 0]);
  } else if (arch === "timberframe") {
    miniGable(c.mesh, sp, 0, gHalf + 0.16, -0.45, 0.45, gTop - 0.04, 0.58, 0.15, pal.roof, pal.wall, pal.dark, false);
    c.mesh.flat(sp.at(-(gHalf + 0.16), -0.45, gTop - 0.04), sp.at(gHalf + 0.16, -0.45, gTop - 0.04), sp.at(0, -0.45, gTop + 0.49), pal.wall, undefined, [-sp.e.n[0], -sp.e.n[1], 0]);
  } else if (arch === "pagoda") {
    // Classic flared torii-style curved beam + upturned top rail over the stone-footed gate!
    sp.slab(-gHalf - 0.42, gHalf + 0.42, -0.12, 0.12, gTop - 0.48, gTop - 0.34, pal.accent, pal.accent);
    sp.slab(-gHalf - 0.58, gHalf + 0.58, -0.18, 0.18, gTop - 0.04, gTop + 0.14, pal.roof, pal.roof);
    const l = -gHalf - 0.58, r = gHalf + 0.58;
    quadMesh(c.mesh, sp.at(l, -0.18, gTop - 0.04), sp.at(r, -0.18, gTop - 0.04), sp.at(r, 0.18, gTop - 0.04), sp.at(l, 0.18, gTop - 0.04), pal.dark, undefined, [0, 0, -1]);
    for (const s of [-1, 1]) sp.beam(s * (gHalf + 0.55), 0, gTop + 0.1, s * (gHalf + 0.85), 0, gTop + 0.28, 0.09, pal.roof, 5);
  } else if (arch === "stilt") {
    sp.beam(-gHalf, 0, gTop - 0.05, gHalf, 0, gTop - 0.05, 0.08, pal.bamboo, 5);
    const p = sp.point(0, 0);
    withRot90(c.mesh, p[0], p[1], street === 1 || street === 3, () => {
      saddleThatchRoof(c.mesh, p[0], p[1], 1.1, 0.52, gTop - 0.02, 0.72, 0.2, 0.18, pal.roof, pal.bamboo, near);
    });
  } else if (arch === "courtyard") {
    sp.slab(-gHalf - 0.12, gHalf + 0.12, -0.26, 0.26, gTop - 0.2, gTop + 0.12, pal.wall, pal.accent);
    const slats = near ? 5 : 2;
    for (let k = 0; k < slats; k++) {
      const u = -gHalf + 0.15 + (k * (gHalf * 2 - 0.3)) / Math.max(1, slats - 1);
      sp.beam(u, -0.35, gTop + 0.06, u, 0.35, gTop + 0.06, 0.055, pal.wood, 4);
    }
  } else if (arch === "sahel") {
    sp.beam(-gHalf, 0, gTop - 0.48, gHalf, 0, gTop - 0.48, 0.08, pal.wood, 5);
    sp.beam(-gHalf - 0.25, 0, gTop - 0.22, gHalf + 0.25, 0, gTop - 0.22, 0.065, pal.dark, 5);
  } else if (arch === "rondavel") {
    sp.beam(-gHalf, 0, gTop - 0.06, gHalf, 0, gTop - 0.06, 0.075, pal.wood, 5);
    const p = sp.point(0, 0);
    conicalThatchRoof(c.mesh, p[0], p[1], 0.96, gTop - 0.08, 0.72, pal.roof, pal.accent, near ? 10 : 6);
  } else {
    // Highland terrace heavy stone lintel cap + ochre crown marker.
    sp.slab(-gHalf - 0.35, gHalf + 0.35, -0.32, 0.32, gTop - 0.04, gTop + 0.22, shade(pal.stone, 1.08), shade(pal.stone, 1.18), PATTERN.masonry);
    quadMesh(c.mesh, sp.at(-gHalf - 0.35, -0.32, gTop - 0.04), sp.at(gHalf + 0.35, -0.32, gTop - 0.04), sp.at(gHalf + 0.35, 0.32, gTop - 0.04), sp.at(-gHalf - 0.35, 0.32, gTop - 0.04), pal.dark, undefined, [0, 0, -1]);
    sp.slab(-0.45, 0.45, -0.22, 0.22, gTop + 0.22, gTop + 0.46, pal.accent, shade(pal.accent, 1.12));
  }
}

export function buildCulturalGarden(c: Ctx, s: StyleIdentity): void {
  const arch = s.token.arch;
  const pal = makePal(c, s);
  const near = c.opts.lod !== "far";

  // Preserve soil pad draping cleanly over terrain.
  if (c.uv.length === 4) groundGrid(c.mesh, [-c.hl, -c.hw, c.hl, c.hw], 0, 0.06, pal.soil, pal.soil, PATTERN.earth, 3.5);
  else prism(c.mesh, c.uv, 0, 0.06, pal.soil, pal.soil, PATTERN.earth);

  const rows = Math.max(1, Math.floor((c.hw * 2 - 0.4) / 0.9));
  const aisles: number[] = [];
  const segs = Math.max(1, Math.round((c.hl * 2 - 0.5) / 3.2));
  const u0 = -c.hl + 0.25, u1 = c.hl - 0.25, du = (u1 - u0) / segs;
  const rimCol = arch === "terrace" || arch === "pagoda" ? pal.stone : arch === "courtyard" || arch === "sahel" ? pal.wall : arch === "stilt" ? pal.bamboo : arch === "nordic" ? pal.accent : pal.wood;

  for (let k = 0; k < rows; k++) {
    const cv = -c.hw + 0.2 + 0.45 + k * 0.9;
    const stepLift = arch === "terrace" ? Math.floor((k / Math.max(1, rows)) * 3) * 0.07 : 0;
    const h = range(c, 0.2, 0.35) + stepLift;
    const top = pick(c, TOWN_COLORS.foliage);
    for (let sIdx = 0; sIdx < segs; sIdx++) {
      const a0 = u0 + sIdx * du + 0.05;
      const a1 = u0 + (sIdx + 1) * du - 0.05;
      const bed = rect(a0, cv - 0.25, a1, cv + 0.25);
      if (!bed.every(([a, b]) => inside(c, a, b))) continue;
      if (arch === "courtyard" && sIdx === Math.floor(segs / 2) && Math.abs(cv) < 0.7) {
        // Turquoise water rill centerpiece inside courtyard gardens.
        prism(c.mesh, bed, 0.06, 0.14, pal.stone, rgb("#3b8a91"));
        continue;
      }
      // Styled raised bed edging rim + soil/crop top.
      prism(c.mesh, bed, 0.06, Math.max(0.18, h - 0.06), rimCol, pal.soil);
      prism(c.mesh, rect(a0 + 0.06, cv - 0.19, a1 - 0.06, cv + 0.19), Math.max(0.16, h - 0.08), h + 0.02, pal.soil, top);
    }
    if (k + 1 < rows) aisles.push(cv + 0.45);
  }

  // Grounded rear corner garden accent (tool box, cistern, lantern, shade kiosk, water jars).
  const ax = c.hl - 0.95, ay = c.hw - 0.95;
  if (near && inside(c, ax, ay)) {
    if (arch === "russian") {
      const ruLog = c.tint ? mix(rgb("#8c6d4d"), c.tint, 0.35) : rgb("#8c6d4d");
      const ruPodklet = c.tint ? mix(rgb("#6c5740"), c.tint, 0.3) : rgb("#6c5740");
      const ruRoof = c.tint ? mix(rgb("#5c5a52"), c.tint, 0.38) : rgb("#5c5a52");
      const ruIron = rgb("#404447");
      revolve(c.mesh, ax, ay, 0.06, [[0.32, 0], [0.36, 0.35], [0.3, 0.7], [0, 0.7]], ruLog, 8);
      for (const hz of [0.22, 0.56]) revolve(c.mesh, ax, ay, hz, [[0.365, 0], [0.365, 0.045]], ruIron, 8);
      localBox(c.mesh, ax - 1.2, ay - 0.32, ax - 0.48, ay + 0.32, 0.06, 0.5, ruPodklet, ruLog, PATTERN.boards);
      cappedBox(c.mesh, ax - 1.25, ay - 0.36, ax - 0.43, ay + 0.36, 0.5, 0.58, ruRoof, shade(ruRoof, 1.08));
    } else if (arch === "nordic") {
      localBox(c.mesh, ax - 0.55, ay - 0.38, ax + 0.55, ay + 0.38, 0.06, 0.62, pal.wall, pal.accent);
      cappedBox(c.mesh, ax - 0.62, ay - 0.45, ax + 0.62, ay + 0.45, 0.62, 0.68, pal.roof, pal.roof);
      pyramid(c.mesh, rect(ax - 0.62, ay - 0.45, ax + 0.62, ay + 0.45), 0.68, 0.28, pal.roof);
    } else if (arch === "timberframe") {
      localBox(c.mesh, ax - 0.48, ay - 0.48, ax + 0.48, ay + 0.48, 0.06, 0.62, pal.stone, pal.soil, PATTERN.masonry);
    } else if (arch === "pagoda") {
      prism(c.mesh, square(ax, ay, 0.38), 0.06, 0.56, pal.stone, pal.stone);
      prism(c.mesh, square(ax, ay, 0.26), 0.56, 0.84, rgb("#f0d18c"), pal.dark);
      cappedBox(c.mesh, ax - 0.3, ay - 0.3, ax + 0.3, ay + 0.3, 0.84, 0.92, pal.stone, pal.stone);
      pyramid(c.mesh, square(ax, ay, 0.6), 0.92, 0.22, pal.stone);
    } else if (arch === "stilt") {
      for (const sx of [-0.45, 0.45]) for (const sy of [-0.4, 0.4]) cylinder(c.mesh, [ax + sx, ay + sy, 0.06], [ax + sx, ay + sy, 1.5], 0.055, pal.bamboo, pal.dark, 5);
      const zEaveS = saddleRoofSeat(0.4, 1.5, 0.55, 0.16);
      saddleThatchRoof(c.mesh, ax, ay, 0.45, 0.4, zEaveS, 0.55, 0.16, 0.14, pal.roof, pal.bamboo, near);
    } else if (arch === "courtyard" || arch === "sahel") {
      for (const [dx, dy] of [[-0.28, -0.15], [0.22, 0.18]]) {
        revolve(c.mesh, ax + dx, ay + dy, 0.06, [[0.18, 0], [0.28, 0.32], [0.16, 0.58], [0.18, 0.66], [0, 0.64]], pal.clay, 7);
      }
    } else if (arch === "rondavel") {
      cylinder(c.mesh, [ax, ay, 0.06], [ax, ay, 2.18], 0.1, pal.wood, pal.dark, 6);
      conicalThatchRoof(c.mesh, ax, ay, 0.88, 1.48, 0.72, pal.roof, pal.accent, 10);
    } else {
      localBox(c.mesh, ax - 0.6, ay - 0.42, ax + 0.6, ay + 0.42, 0.06, 0.52, pal.stone, rgb("#3f6a82"), PATTERN.masonry);
    }
  }

  drawGateAndFence(c, arch, pal, near);

  // Exact original workSpots inside the aisles.
  const lanes = Math.min(3, aisles.length);
  for (let k = 0; k < lanes; k++) {
    const v = aisles[Math.floor((k + 0.5) * aisles.length / lanes)];
    for (const u of [-c.hl * 0.45, c.hl * 0.45]) c.workSpot(u, v, -Math.PI / 2, 0.06);
  }
}
