import {
  conicalThatchRoof,
  curvedHipRoof,
  edgeSpace,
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
import { beam, inside, mix, pick, range, rect, streetEdge, type Ctx } from "../../map/townKit";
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

function drawOrchardPerimeter(c: Ctx, arch: ArchStyle, pal: Pal, near: boolean): void {
  const street = streetEdge(c);
  const ring = rect(-c.hl + 0.12, -c.hw + 0.12, c.hl - 0.12, c.hw - 0.12);
  const isWall = arch === "courtyard" || arch === "sahel" || arch === "pagoda" || arch === "terrace";
  const fCol = isWall ? (arch === "terrace" ? pal.stone : pal.wall) : arch === "stilt" ? pal.bamboo : arch === "nordic" ? pal.wall : arch === "russian" ? (c.tint ? mix(rgb("#8c6d4d"), c.tint, 0.3) : rgb("#8c6d4d")) : pal.wood;
  const cCol = arch === "pagoda" ? pal.roof : arch === "russian" ? (c.tint ? mix(rgb("#7b6044"), c.tint, 0.3) : rgb("#7b6044")) : arch === "sahel" ? pal.clay : shade(fCol, 1.12);

  for (let i = 0; i < 4; i++) {
    const a = ring[i], b = ring[(i + 1) % 4];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const lerp = (t: number): XY => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    const runs: [number, number][] = i === street && len > 4.2 ? [[0, 0.5 - 1.35 / len], [0.5 + 1.35 / len, 1]] : [[0, 1]];
    for (const [t0, t1] of runs) {
      const p0 = lerp(t0), p1 = lerp(t1);
      const rlen = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
      if (rlen < 0.3) continue;
      if (isWall) {
        const h = arch === "pagoda" ? 1.0 : arch === "terrace" ? 0.92 : 1.08;
        beam(c, p0, p1, 0, h, arch === "terrace" ? 0.32 : 0.24, fCol);
        beam(c, p0, p1, h, h + 0.12, arch === "terrace" ? 0.38 : 0.3, cCol);
        const posts = near ? Math.max(2, Math.round(rlen / 4.5)) : 1;
        for (let k = 0; k <= posts; k++) {
          const p = lerp(t0 + ((t1 - t0) * k) / posts);
          const w = arch === "sahel" ? 0.42 : 0.36;
          prism(c.mesh, square(p[0], p[1], w), 0, h + (arch === "sahel" ? 0.48 : 0.26), fCol, cCol);
          if (arch === "sahel") pyramid(c.mesh, square(p[0], p[1], w), h + 0.48, 0.36, cCol);
          if (arch === "courtyard") prism(c.mesh, square(p[0], p[1], w + 0.05), h + 0.06, h + 0.18, pal.accent, pal.accent);
        }
      } else {
        const h = arch === "russian" ? 1.04 : 0.96;
        const postCol = arch === "nordic" ? pal.accent : arch === "stilt" ? pal.bamboo : arch === "russian" ? (c.tint ? mix(rgb("#6c5740"), c.tint, 0.3) : rgb("#6c5740")) : pal.wood;
        const n = near ? Math.max(1, Math.round(rlen / 2.0)) : Math.max(1, Math.round(rlen / 4.5));
        for (let k = 0; k <= n; k++) {
          const p = lerp(t0 + ((t1 - t0) * k) / n);
          if (arch === "stilt" || arch === "rondavel") {
            cylinder(c.mesh, [p[0], p[1], 0], [p[0], p[1], h + (k === 0 || k === n ? 0.22 : 0.08)], 0.06, postCol, pal.dark, 5);
          } else {
            prism(c.mesh, square(p[0], p[1], 0.14), 0, h + 0.12, postCol, cCol);
          }
        }
        const zs = near ? [0.4, 0.8] : [0.6];
        for (const z of zs) {
          if (arch === "stilt" || arch === "rondavel") cylinder(c.mesh, [p0[0], p0[1], z], [p1[0], p1[1], z], 0.04, arch === "stilt" ? pal.bamboo : pal.straw, pal.dark, 4);
          else beam(c, p0, p1, z, z + 0.08, 0.065, fCol);
        }
      }
    }
  }

  // Grand orchard lychgate / pavilion arch centered over the street gap!
  const sp = edgeSpace(c.mesh, ring, street);
  if (sp.e.len < 4.4) return;
  const gHalf = 1.35;
  const gTop = arch === "pagoda" ? 2.85 : arch === "sahel" ? 2.9 : 2.5;
  for (const side of [-1, 1]) {
    const u = side * gHalf;
    if (arch === "pagoda") {
      sp.slab(u - 0.24, u + 0.24, -0.24, 0.24, 0, 0.3, pal.stone, shade(pal.stone, 1.1));
      const p = sp.point(u, 0);
      cylinder(c.mesh, [p[0], p[1], 0.3], [p[0], p[1], gTop + 0.22], 0.13, pal.accent, pal.dark, near ? 8 : 5);
    } else if (arch === "sahel") {
      sp.slab(u - 0.38, u + 0.38, -0.38, 0.38, 0, 1.75, pal.wall, pal.wall);
      sp.slab(u - 0.3, u + 0.3, -0.3, 0.3, 1.75, gTop, pal.wall, pal.clay);
      const p = sp.point(u, 0);
      pyramid(c.mesh, square(p[0], p[1], 0.6), gTop, 0.62, pal.clay);
      if (near) sp.beam(u, -0.44, 2.2, u, 0.44, 2.2, 0.055, pal.dark, 4);
    } else if (arch === "courtyard" || arch === "terrace") {
      sp.slab(u - 0.36, u + 0.36, -0.36, 0.36, 0, gTop, fCol, cCol);
      if (arch === "courtyard") sp.slab(u - 0.38, u + 0.38, -0.38, 0.38, gTop - 0.36, gTop - 0.16, pal.accent, pal.accent);
    } else if (arch === "stilt" || arch === "rondavel") {
      const p = sp.point(u, 0);
      cylinder(c.mesh, [p[0], p[1], 0], [p[0], p[1], gTop], 0.11, arch === "stilt" ? pal.bamboo : pal.wood, pal.dark, 6);
    } else if (arch === "russian") {
      const ruField = c.tint ? mix(rgb("#7f7b72"), c.tint, 0.22) : rgb("#7f7b72");
      const ruPodklet = c.tint ? mix(rgb("#6c5740"), c.tint, 0.3) : rgb("#6c5740");
      sp.slab(u - 0.24, u + 0.24, -0.24, 0.24, 0, 0.2, ruField, shade(ruField, 1.08));
      sp.slab(u - 0.15, u + 0.15, -0.15, 0.15, 0.2, gTop, ruPodklet, cCol);
      if (near) sp.beam(u, 0, gTop - 0.62, u > 0 ? u - 0.48 : u + 0.48, 0, gTop - 0.14, 0.045, ruPodklet, 4);
    } else {
      sp.slab(u - 0.14, u + 0.14, -0.14, 0.14, 0, gTop, arch === "nordic" ? pal.accent : pal.wood, cCol);
    }
  }
  if (arch === "russian") {
    const ruRoof = c.tint ? mix(rgb("#5c5a52"), c.tint, 0.38) : rgb("#5c5a52");
    const ruLog = c.tint ? mix(rgb("#8c6d4d"), c.tint, 0.35) : rgb("#8c6d4d");
    const ruRidge = c.tint ? mix(rgb("#4e4032"), c.tint, 0.35) : rgb("#4e4032");
    const ruTrim = c.tint ? mix(rgb("#c8b99e"), c.tint, 0.28) : rgb("#c8b99e");
    sp.slab(-gHalf - 0.1, gHalf + 0.1, -0.14, 0.14, gTop - 0.18, gTop + 0.04, cCol, ruLog);
    miniGable(c.mesh, sp, 0, gHalf + 0.22, -0.56, 0.56, gTop - 0.02, 0.78, 0.18, ruRoof, ruLog, ruTrim, false);
    c.mesh.flat(sp.at(-(gHalf + 0.22), -0.56, gTop - 0.02), sp.at(gHalf + 0.22, -0.56, gTop - 0.02), sp.at(0, -0.56, gTop + 0.72), ruLog, undefined, [-sp.e.n[0], -sp.e.n[1], 0]);
    sp.beam(0, -0.68, gTop + 0.8, 0, 0.84, gTop + 0.8, 0.068, ruRidge, 6);
  } else if (arch === "nordic") {
    miniGable(c.mesh, sp, 0, gHalf + 0.22, -0.56, 0.56, gTop - 0.04, 0.88, 0.18, pal.roof, pal.wall, pal.accent, true);
    c.mesh.flat(sp.at(-(gHalf + 0.22), -0.56, gTop - 0.04), sp.at(gHalf + 0.22, -0.56, gTop - 0.04), sp.at(0, -0.56, gTop + 0.79), pal.wall, undefined, [-sp.e.n[0], -sp.e.n[1], 0]);
  } else if (arch === "timberframe") {
    miniGable(c.mesh, sp, 0, gHalf + 0.2, -0.56, 0.56, gTop - 0.04, 0.82, 0.18, pal.roof, pal.wall, pal.dark, false);
    c.mesh.flat(sp.at(-(gHalf + 0.2), -0.56, gTop - 0.04), sp.at(gHalf + 0.2, -0.56, gTop - 0.04), sp.at(0, -0.56, gTop + 0.73), pal.wall, undefined, [-sp.e.n[0], -sp.e.n[1], 0]);
  } else if (arch === "pagoda") {
    const p = sp.point(0, 0);
    sp.beam(-gHalf, 0, gTop - 0.08, gHalf, 0, gTop - 0.08, 0.1, pal.accent, 5);
    sp.slab(-0.12, 0.12, -0.12, 0.12, gTop - 0.08, gTop + 0.72, pal.accent, pal.accent);
    const axisU = street === 0 || street === 2;
    curvedHipRoof(c.mesh, p[0], p[1], axisU ? gHalf + 0.12 : 0.72, axisU ? 0.72 : gHalf + 0.12, gTop, 0.82, 0.48, 0.34, pal.roof, pal.accent, near, false);
    if (near) {
      for (const s of [-1, 1]) {
        const lp = sp.point(s * (gHalf + 0.56), -0.45);
        prism(c.mesh, square(lp[0], lp[1], 0.32), 0, 0.52, pal.stone, pal.stone);
        prism(c.mesh, square(lp[0], lp[1], 0.22), 0.52, 0.78, rgb("#f0d18c"), pal.dark);
        pyramid(c.mesh, square(lp[0], lp[1], 0.42), 0.78, 0.2, pal.stone);
      }
    }
  } else if (arch === "stilt") {
    sp.beam(-gHalf, 0, gTop - 0.06, gHalf, 0, gTop - 0.06, 0.09, pal.bamboo, 5);
    const p = sp.point(0, 0);
    withRot90(c.mesh, p[0], p[1], street === 1 || street === 3, () => {
      saddleThatchRoof(c.mesh, p[0], p[1], 1.38, 0.65, gTop - 0.04, 0.92, 0.26, 0.24, pal.roof, pal.bamboo, near);
    });
  } else if (arch === "courtyard") {
    sp.slab(-gHalf - 0.16, gHalf + 0.16, -0.36, 0.36, gTop - 0.22, gTop + 0.24, pal.wall, pal.accent);
    quadMesh(c.mesh, sp.at(-gHalf - 0.16, -0.36, gTop - 0.22), sp.at(gHalf + 0.16, -0.36, gTop - 0.22), sp.at(gHalf + 0.16, 0.36, gTop - 0.22), sp.at(-gHalf - 0.16, 0.36, gTop - 0.22), pal.dark, undefined, [0, 0, -1]);
    sp.slab(-gHalf - 0.18, gHalf + 0.18, -0.38, 0.38, gTop + 0.24, gTop + 0.36, pal.accent, pal.accent);
  } else if (arch === "sahel") {
    sp.beam(-gHalf, 0, gTop - 0.62, gHalf, 0, gTop - 0.62, 0.1, pal.wood, 5);
    sp.beam(-gHalf - 0.28, 0, gTop - 0.32, gHalf + 0.28, 0, gTop - 0.32, 0.075, pal.dark, 5);
  } else if (arch === "rondavel") {
    sp.beam(-gHalf, 0, gTop - 0.08, gHalf, 0, gTop - 0.08, 0.09, pal.wood, 5);
    const p = sp.point(0, 0);
    conicalThatchRoof(c.mesh, p[0], p[1], 1.32, gTop - 0.1, 0.96, pal.roof, pal.accent, near ? 10 : 6);
  } else {
    sp.slab(-gHalf - 0.42, gHalf + 0.42, -0.4, 0.4, gTop - 0.04, gTop + 0.28, shade(pal.stone, 1.08), shade(pal.stone, 1.18), PATTERN.masonry);
    quadMesh(c.mesh, sp.at(-gHalf - 0.42, -0.4, gTop - 0.04), sp.at(gHalf + 0.42, -0.4, gTop - 0.04), sp.at(gHalf + 0.42, 0.4, gTop - 0.04), sp.at(-gHalf - 0.42, 0.4, gTop - 0.04), pal.dark, undefined, [0, 0, -1]);
    sp.slab(-0.55, 0.55, -0.28, 0.28, gTop + 0.28, gTop + 0.62, pal.accent, shade(pal.accent, 1.12));
  }
}

export function buildCulturalOrchard(c: Ctx, s: StyleIdentity): void {
  const arch = s.token.arch;
  const pal = makePal(c, s);
  const near = c.opts.lod !== "far";

  const step = 3;
  const nu = Math.max(1, Math.floor((c.hl * 2 - 0.6) / step));
  const nv = Math.max(1, Math.floor((c.hw * 2 - 0.6) / step));
  const leaf = pick(c, TOWN_COLORS.foliage);
  const fruit = pick(c, TOWN_COLORS.fruit);
  const bark = pick(c, TOWN_COLORS.logs);
  const lowerTrunk = arch === "russian" || arch === "courtyard" || arch === "terrace" ? rgb(TOWN_COLORS.trim[0]) : arch === "stilt" ? pal.bamboo : shade(bark, 0.85);
  const rr = range(c, 1.05, 1.25), trunk = 1.1;
  const trees: XY[] = [];

  for (let i = 0; i < nu; i++) {
    for (let j = 0; j < nv; j++) {
      const cu = -c.hl + 0.3 + (i + 0.5) * ((c.hl * 2 - 0.6) / nu);
      const cv = -c.hw + 0.3 + (j + 0.5) * ((c.hw * 2 - 0.6) / nv);
      if (!inside(c, cu, cv)) continue;
      trees.push([cu, cv]);
      if (near && (arch === "pagoda" || arch === "courtyard" || arch === "terrace" || arch === "rondavel")) {
        // Subtle grounded tree-well curb ring anchoring trunks in formal orchards.
        const rCol = arch === "courtyard" ? pal.wall : arch === "rondavel" ? pal.straw : pal.stone;
        revolve(c.mesh, cu, cv, 0, [[0.46, 0], [0.46, 0.14], [0.34, 0.14], [0.34, 0]], rCol, 6);
      }
      cylinder(c.mesh, [cu, cv, 0], [cu, cv, 0.7], 0.11, lowerTrunk, bark, near ? 7 : 5);
      cylinder(c.mesh, [cu, cv, 0.7], [cu, cv, trunk + 0.3], 0.1, bark, bark, near ? 7 : 5);
      const r = rr * range(c, 0.92, 1.05);
      revolve(
        c.mesh,
        cu,
        cv,
        trunk,
        [[0, 0], [0.35 * r, 0], [r * 0.95, 0.35 * r], [r, 0.8 * r], [r * 0.75, 1.3 * r], [0, 1.6 * r]],
        shade(leaf, range(c, 0.92, 1.08)),
        near ? 9 : 6,
      );
      if (near) {
        for (let k = 0; k < 8; k++) {
          const a = (k / 8) * Math.PI * 2 + c.r(), z = trunk + r * (0.5 + 0.5 * c.r());
          prism(c.mesh, square(cu + Math.cos(a) * r, cv + Math.sin(a) * r, 0.17), z, z + 0.17, fruit, fruit);
        }
      }
    }
  }

  if (trees.length) {
    const [tu, tv] = trees[0];
    const ladderCol = arch === "stilt" || arch === "pagoda" ? pal.bamboo : pal.wood;
    for (const sSide of [-0.22, 0.22]) cylinder(c.mesh, [tu + 1.1, tv + sSide, 0.04], [tu + 0.25, tv + sSide, 2.2], 0.035, ladderCol, pal.dark, 5);
    for (let k = 1; k < 6; k++) {
      const t = k / 6;
      cylinder(c.mesh, [tu + 1.1 - 0.85 * t, tv - 0.22, 2.2 * t], [tu + 1.1 - 0.85 * t, tv + 0.22, 2.2 * t], 0.02, ladderCol, pal.dark, 4);
    }
    if (arch === "courtyard" || arch === "sahel") {
      revolve(c.mesh, tu + 1.4, tv + 0.7, 0, [[0.18, 0], [0.3, 0.28], [0.22, 0.42], [0, 0.4]], pal.clay, near ? 8 : 6);
    } else if (arch === "nordic" || arch === "timberframe" || arch === "russian") {
      const crateCol = arch === "russian" ? (c.tint ? mix(rgb("#8c6d4d"), c.tint, 0.35) : rgb("#8c6d4d")) : pal.wood;
      prism(c.mesh, rect(tu + 1.15, tv + 0.45, tu + 1.65, tv + 0.95), 0, 0.36, crateCol, shade(crateCol, 1.1), PATTERN.boards);
    } else {
      revolve(c.mesh, tu + 1.4, tv + 0.7, 0, [[0.22, 0], [0.3, 0.32], [0, 0.32]], arch === "stilt" ? pal.bamboo : pick(c, TOWN_COLORS.thatch), near ? 8 : 6);
    }
    revolve(c.mesh, tu + 1.4, tv + 0.7, arch === "courtyard" || arch === "sahel" ? 0.4 : 0.34, [[0.26, 0], [0, 0.07]], fruit, 7);
    c.workSpot(tu + 1.08, tv - 0.8, Math.PI / 2, 0);
  }
  for (const [tu, tv] of trees.slice(1)) c.workSpot(tu, tv - 1.45, Math.PI / 2, 0);

  drawOrchardPerimeter(c, arch, pal, near);
}
