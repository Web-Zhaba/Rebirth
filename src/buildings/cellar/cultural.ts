import {
  PATTERN,
  ROOF_FAC,
  band,
  clamp,
  cylinder,
  planeRoof,
  prism,
  pyramid,
  revolve,
  rgb,
  roofOf,
  roofSurface,
  shade,
  square,
  triangulate,
  type Mesh,
  type P3,
  type RGB,
  type XY,
} from "../../map/modelGeometry";
import {
  archBay,
  conicalThatchRoof,
  curvedHipRoof,
  edgeSpace,
  localBox,
  miniGable,
  quadMesh,
  saddleThatchRoof,
  steppedMerlons,
} from "../../map/culturalRoofs";
import { addDoorEntry, byEdge, edgeBox, pick, streetSide, type Ctx } from "../../map/townKit";
import type { StyleIdentity } from "../../sim/cultureCatalog";
import { TOWN_COLORS } from "../../ui/palette";

const mixRgb = (a: RGB, b: RGB, f: number): RGB => [
  a[0] * (1 - f) + b[0] * f,
  a[1] * (1 - f) + b[1] * f,
  a[2] * (1 - f) + b[2] * f,
];

function stylePal(c: Ctx, s: StyleIdentity) {
  const t = s.token;
  const wall = c.tint ?? rgb(t.wall);
  const roof = c.tint ? mixRgb(rgb(t.roof), c.tint, 0.4) : rgb(t.roof);
  const accent = c.tint ? mixRgb(rgb(t.accent), c.tint, 0.35) : rgb(t.accent);
  return {
    wall,
    roof,
    accent,
    dark: shade(accent, 0.56),
    wood: shade(mixRgb(rgb("#765336"), accent, 0.2), 0.9),
    stone: c.tint ? mixRgb(rgb(TOWN_COLORS.stone[1]), c.tint, 0.22) : rgb("#9f988a"),
    turf: pick(c, TOWN_COLORS.turf),
    earth: pick(c, TOWN_COLORS.soil),
  };
}

function closeRectSoffit(mesh: Mesh, x0: number, y0: number, x1: number, y1: number, z: number, col: RGB): void {
  quadMesh(mesh, [x0, y0, z], [x1, y0, z], [x1, y1, z], [x0, y1, z], col, undefined, [0, 0, -1]);
}

function archVaultPlanes(axis: 0 | 1, a: number, b: number) {
  const planes: [number, number, number][] = [];
  for (const deg of [-78, -60, -38, -14, 14, 38, 60, 78]) {
    const t = (deg * Math.PI) / 180;
    const k = (b * Math.tan(t)) / a;
    planes.push(axis === 1 ? [-k, 0, b / Math.cos(t)] : [0, -k, b / Math.cos(t)]);
  }
  return planeRoof(planes);
}

function cellarEntryStep(c: Ctx, tread: RGB, side: RGB): void {
  if (c.door >= 0) {
    addDoorEntry(c, { halfWidth: 0.72, depth: 0.42, topZ: 0.14, tread, side, kind: "cellar" });
  }
}

export function buildCulturalCellar(c: Ctx, s: StyleIdentity): void {
  const pal = stylePal(c, s);
  const near = c.opts.lod !== "far";
  const { axis } = streetSide(c);
  const doorIdx = c.door >= 0 ? c.door : 0;
  const sp = edgeSpace(c.mesh, c.uv, doorIdx);
  const hl = c.hl, hw = c.hw;
  const a = axis === 1 ? hl : hw;
  const b = clamp(a * 0.85, 1.1, 2.1);

  switch (s.token.arch) {
    case "russian": {
      // Authentic northern mossy turf-and-boulder погреб/ледник with stout weathered log frame & modest двускатный тёс hood.
      const tRu = (hex: string, f = 0.3) => (c.tint ? mixRgb(rgb(hex), c.tint, f) : rgb(hex));
      const ruField = tRu("#7f7b72", 0.22);
      const ruRubble = tRu("#7d7a72", 0.22);
      const ruPodklet = tRu("#6c5740", 0.3);
      const ruLog = tRu("#8c6d4d", 0.35);
      const ruLogDark = tRu("#7b6044", 0.35);
      const ruRoof = tRu("#5c5a52", 0.38);
      const ruRoofAlt = tRu("#646159", 0.38);
      const ruRidge = tRu("#4e4032", 0.35);
      const ruTrim = tRu("#c8b99e", 0.28);
      const ruIron = rgb("#404447");
      const roof = archVaultPlanes(axis, a, b);
      c.mesh.m.plinthEarth = true;
      band(c.mesh, c.uv, 0, roof, 0, null, pal.earth, PATTERN.earth, 0);
      roofSurface(c.mesh, c.tris, 0, roof, pal.turf, [0, 0, 0, PATTERN.earth]);
      // Rough grey boulder/fieldstone corners & weathered timber retaining curbs framing the turf mound.
      for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        prism(c.mesh, square(sx * (hl - 0.14), sy * (hw - 0.14), 0.44), 0, 0.56, ruField, shade(ruField, 1.08), PATTERN.masonry);
        prism(c.mesh, square(sx * (hl - 0.12), sy * (hw - 0.12), 0.28), 0.56, 0.88, ruPodklet, ruLogDark, PATTERN.cabin);
      }
      if (near) {
        for (const bx of [-hl * 0.55, 0, hl * 0.55]) {
          revolve(c.mesh, bx, -hw + 0.1, 0, [[0.32, 0], [0.28, 0.24], [0.14, 0.34], [0, 0.34]], ruRubble, 6);
          revolve(c.mesh, bx, hw - 0.1, 0, [[0.3, 0], [0.26, 0.22], [0.12, 0.32], [0, 0.32]], ruField, 6);
        }
      }
      if (c.door >= 0) {
        sp.slab(-1.16, -0.64, -0.1, 0.58, 0, 0.26, ruField, shade(ruField, 1.08), PATTERN.masonry);
        sp.slab(0.64, 1.16, -0.1, 0.58, 0, 0.26, ruField, shade(ruField, 1.08), PATTERN.masonry);
        sp.slab(-1.12, -0.64, -0.1, 0.56, 0.26, 1.88, ruLog, ruLogDark, PATTERN.cabin);
        sp.slab(0.64, 1.12, -0.1, 0.56, 0.26, 1.88, ruLog, ruLogDark, PATTERN.cabin);
        sp.slab(-1.18, 1.18, -0.12, 0.6, 1.82, 2.02, ruPodklet, ruLogDark);
        sp.slab(-0.64, 0.64, 0.04, 0.18, 0, 1.76, shade(ruPodklet, 0.72), ruPodklet, PATTERN.boards);
        if (near) {
          for (const hz of [0.46, 1.38]) sp.slab(-0.62, 0.12, 0.17, 0.2, hz, hz + 0.07, ruIron, ruIron);
        }
        miniGable(c.mesh, sp, 0, 1.2, -0.35, 0.68, 1.98, 0.78, 0.2, ruRoof, ruLog, ruTrim, false);
        c.mesh.flat(sp.at(-1.2, -0.35, 1.98), sp.at(1.2, -0.35, 1.98), sp.at(0, -0.35, 2.71), ruLog, undefined, [-sp.e.n[0], -sp.e.n[1], 0]);
        sp.beam(0, -0.45, 2.8, 0, 1.0, 2.8, 0.068, ruRidge, 6);
        cellarEntryStep(c, shade(ruField, 1.08), shade(ruRubble, 0.86));
        const vPt = byEdge(c.uv, c.door, 0, -Math.min(hl, hw) * 1.15);
        prism(c.mesh, square(vPt[0], vPt[1], 0.34), b * 0.68, b + 0.62, ruPodklet, ruLogDark, PATTERN.boards);
        localBox(c.mesh, vPt[0] - 0.34, vPt[1] - 0.34, vPt[0] + 0.34, vPt[1] + 0.34, b + 0.56, b + 0.64, ruRidge, ruRoofAlt);
        closeRectSoffit(c.mesh, vPt[0] - 0.34, vPt[1] - 0.34, vPt[0] + 0.34, vPt[1] + 0.34, b + 0.56, ruRidge);
        quadMesh(c.mesh, [vPt[0] - 0.36, vPt[1] - 0.36, b + 0.64], [vPt[0] + 0.36, vPt[1] - 0.36, b + 0.64], [vPt[0] + 0.36, vPt[1], b + 0.88], [vPt[0] - 0.36, vPt[1], b + 0.88], ruRoof);
        quadMesh(c.mesh, [vPt[0] - 0.36, vPt[1], b + 0.88], [vPt[0] + 0.36, vPt[1], b + 0.88], [vPt[0] + 0.36, vPt[1] + 0.36, b + 0.64], [vPt[0] - 0.36, vPt[1] + 0.36, b + 0.64], ruRoofAlt);
        c.mesh.flat([vPt[0] - 0.36, vPt[1] - 0.36, b + 0.64], [vPt[0] - 0.36, vPt[1] + 0.36, b + 0.64], [vPt[0] - 0.36, vPt[1], b + 0.88], ruLogDark, undefined, [-1, 0, 0]);
        c.mesh.flat([vPt[0] + 0.36, vPt[1] - 0.36, b + 0.64], [vPt[0] + 0.36, vPt[1] + 0.36, b + 0.64], [vPt[0] + 0.36, vPt[1], b + 0.88], ruLogDark, undefined, [1, 0, 0]);
        cylinder(c.mesh, [vPt[0] - 0.42, vPt[1], b + 0.9], [vPt[0] + 0.42, vPt[1], b + 0.9], 0.04, ruRidge, ruRidge, 5);
      }
      break;
    }
    case "nordic": {
      // Turf-and-slate stone vault with steep timber gable entry portal and flat slate vent stack.
      const hWall = 1.05;
      c.mesh.m.plinthEarth = true;
      band(c.mesh, c.uv, hWall, planeRoof([]), 0, null, pal.stone, PATTERN.masonry, hWall);
      const rf = roofOf("gable", hl, hw, 1.65);
      const gRoof = axis === 1 ? rf : planeRoof([[-1.65 / hl, 0, 1.65], [1.65 / hl, 0, 1.65]]);
      band(c.mesh, c.uv, hWall, gRoof, 0, null, pal.stone, PATTERN.masonry, hWall, -1, PATTERN.masonry, hWall - 0.05);
      roofSurface(c.mesh, c.tris, hWall, gRoof, pal.turf, [0, 0, 0, PATTERN.earth]);
      if (near) {
        const ring = [[-hl, -hw], [hl, -hw], [hl, hw], [-hl, hw]] as XY[];
        for (const [u, v] of ring) prism(c.mesh, square(u, v, 0.28), 0, hWall + 0.08, shade(pal.stone, 0.85), shade(pal.stone, 1.08));
      }
      if (c.door >= 0) {
        sp.slab(-1.05, -0.62, -0.1, 0.5, 0, 1.82, shade(pal.stone, 0.92), pal.stone, PATTERN.masonry);
        sp.slab(0.62, 1.05, -0.1, 0.5, 0, 1.82, shade(pal.stone, 0.92), pal.stone, PATTERN.masonry);
        sp.slab(-1.08, 1.08, -0.1, 0.52, 1.82, 1.98, pal.accent, pal.accent);
        sp.slab(-0.62, 0.62, 0.03, 0.16, 0, 1.76, shade(pal.wood, 0.58), shade(pal.wood, 0.65), PATTERN.boards);
        miniGable(c.mesh, sp, 0, 1.12, -0.25, 0.58, 1.94, 0.92, 0.2, pal.roof, shade(pal.wall, 0.9), pal.accent, false);
        c.mesh.flat(sp.at(-1.12, -0.25, 1.94), sp.at(1.12, -0.25, 1.94), sp.at(0, -0.25, 2.81), shade(pal.wall, 0.9), undefined, [-sp.e.n[0], -sp.e.n[1], 0]);
        cellarEntryStep(c, shade(pal.stone, 1.12), shade(pal.stone, 0.86));
        const vp = byEdge(c.uv, c.door, 0, -Math.min(hl, hw) * 1.1);
        const vRoofZ = hWall + gRoof.rise(vp[0], vp[1]);
        localBox(c.mesh, vp[0] - 0.22, vp[1] - 0.22, vp[0] + 0.22, vp[1] + 0.22, Math.max(hWall - 0.1, vRoofZ - 0.55), vRoofZ + 1.25, pal.stone, pal.stone, PATTERN.masonry);
        localBox(c.mesh, vp[0] - 0.34, vp[1] - 0.34, vp[0] + 0.34, vp[1] + 0.34, vRoofZ + 1.25, vRoofZ + 1.35, shade(pal.roof, 0.8), pal.roof);
        closeRectSoffit(c.mesh, vp[0] - 0.34, vp[1] - 0.34, vp[0] + 0.34, vp[1] + 0.34, vRoofZ + 1.25, shade(pal.roof, 0.5));
      }
      break;
    }
    case "timberframe": {
      // Masonry cellar walls with oak half-timber X-braced framing, gambrel shingle vault & gable dormer hood.
      const hWall = 1.25;
      band(c.mesh, c.uv, hWall, planeRoof([]), 0, null, pal.wall, PATTERN.plain, hWall);
      for (let i = 0; i < c.uv.length; i++) {
        const esp = edgeSpace(c.mesh, c.uv, i);
        const half = esp.e.len / 2 - 0.04;
        esp.slab(-half, half, -0.02, 0.08, 0, 0.22, pal.stone, shade(pal.stone, 1.12), PATTERN.masonry);
        esp.slab(-half, half, -0.02, 0.09, hWall - 0.14, hWall, pal.accent, pal.accent);
        for (const u of [-half, 0, half]) esp.slab(u - 0.07, u + 0.07, -0.02, 0.09, 0.2, hWall, pal.accent, pal.accent);
        if (near && i !== c.door) {
          esp.beam(-half, 0.05, 0.24, 0, 0.05, hWall - 0.12, 0.045, pal.accent, 4);
          esp.beam(half, 0.05, 0.24, 0, 0.05, hWall - 0.12, 0.045, pal.accent, 4);
        }
      }
      const gRise = 1.55;
      const gRoof = roofOf("gambrel", hl, hw, gRise);
      const tTris = triangulate([[-hl - 0.2, -hw - 0.2], [hl + 0.2, -hw - 0.2], [hl + 0.2, hw + 0.2], [-hl - 0.2, hw + 0.2]]);
      band(c.mesh, c.uv, hWall, gRoof, 0, null, pal.wall, PATTERN.plain, hWall, -1, PATTERN.plain, hWall - 0.05);
      if (tTris) {
        roofSurface(c.mesh, tTris, hWall, gRoof, pal.roof, ROOF_FAC);
        closeRectSoffit(c.mesh, -hl - 0.2, -hw - 0.2, hl + 0.2, hw + 0.2, hWall - 0.08, shade(pal.roof, 0.5));
      }
      // Steep vent ridge cap at peak.
      localBox(c.mesh, -0.45, -0.35, 0.45, 0.35, hWall + gRise - 0.3, hWall + gRise + 0.42, pal.wall, pal.accent);
      localBox(c.mesh, -0.58, -0.46, 0.58, 0.46, hWall + gRise + 0.42, hWall + gRise + 0.52, shade(pal.roof, 0.72), pal.roof);
      closeRectSoffit(c.mesh, -0.58, -0.46, 0.58, 0.46, hWall + gRise + 0.42, shade(pal.roof, 0.48));
      if (c.door >= 0) {
        sp.slab(-1.02, -0.62, -0.05, 0.56, 0, 1.82, pal.wall, pal.accent);
        sp.slab(0.62, 1.02, -0.05, 0.56, 0, 1.82, pal.wall, pal.accent);
        sp.slab(-1.06, 1.06, -0.05, 0.58, 1.82, 1.98, pal.accent, pal.accent);
        sp.slab(-0.62, 0.62, 0.02, 0.14, 0, 1.78, shade(pal.wood, 0.55), shade(pal.wood, 0.62), PATTERN.boards);
        miniGable(c.mesh, sp, 0, 1.06, -0.2, 0.6, 1.94, 0.78, 0.18, pal.roof, pal.wall, pal.accent, false);
        cellarEntryStep(c, shade(pal.stone, 1.12), shade(pal.stone, 0.88));
      }
      break;
    }
    case "pagoda": {
      // Cut-stone root-house base crowned by a sweeping upturned curved-eave roof and lacquered entry frame.
      const hBase = 1.48;
      localBox(c.mesh, -hl * 0.96, -hw * 0.96, hl * 0.96, hw * 0.96, 0, hBase, pal.stone, shade(pal.stone, 1.12), PATTERN.masonry);
      localBox(c.mesh, -hl, -hw, hl, hw, 0, 0.34, shade(pal.stone, 0.85), shade(pal.stone, 1.08), PATTERN.masonry);
      for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        cylinder(c.mesh, [sx * (hl - 0.18), sy * (hw - 0.18), 0.3], [sx * (hl - 0.18), sy * (hw - 0.18), hBase + 0.06], 0.11, pal.accent, pal.accent, 6);
      }
      curvedHipRoof(c.mesh, 0, 0, hl * 0.94, hw * 0.94, hBase - 0.1, 1.38, 0.72, 0.52, pal.roof, pal.accent, near, true);
      if (c.door >= 0) {
        sp.slab(-1.02, -0.62, -0.08, 0.42, 0, 1.48, pal.accent, pal.accent);
        sp.slab(0.62, 1.02, -0.08, 0.42, 0, 1.48, pal.accent, pal.accent);
        sp.slab(-1.12, 1.12, -0.08, 0.48, 1.44, 1.66, pal.accent, pal.accent);
        sp.slab(-0.62, 0.62, 0.02, 0.14, 0, 1.4, shade(pal.wood, 0.5), shade(pal.wood, 0.58), PATTERN.boards);
        if (near) {
          for (const side of [-1, 1]) {
            sp.post(side * 1.12, 0.58, 0.07, 0, 1.48, pal.accent);
            sp.slab(side * 1.0, side * 1.24, 0.48, 0.68, 1.08, 1.32, rgb("#e8c87a"), pal.dark);
          }
        }
        cellarEntryStep(c, shade(pal.stone, 1.15), shade(pal.stone, 0.86));
      }
      break;
    }
    case "stilt": {
      // Shaded dry-store mound framed by timber retaining posts tucked cleanly beneath the curved saddle-thatch soffit.
      c.mesh.m.plinthEarth = true;
      localBox(c.mesh, -hl * 0.78, -hw * 0.78, hl * 0.78, hw * 0.78, 0, 1.18, pal.earth, pal.wall, PATTERN.earth);
      localBox(c.mesh, -hl * 0.84, -hw * 0.84, hl * 0.84, hw * 0.84, 0, 0.42, shade(pal.wood, 0.82), pal.wood, PATTERN.boards);
      const eaveZ = 2.08, rise = 1.52, oh = 0.78, flare = 0.48;
      const extU = hl * 0.86 + oh, extV = hw * 0.86 + oh;
      const uNorm = clamp((hl - 0.2) / extU, 0, 1);
      const tPost = clamp((hw - 0.2) / extV, 0, 1);
      const zR = eaveZ + rise + flare * uNorm * uNorm;
      const roofAtCorner = zR - (zR - (eaveZ - 0.42)) * Math.pow(tPost, 0.72);
      const postTop = Math.min(eaveZ + 0.08, roofAtCorner - 0.14);
      const beamTop = Math.min(eaveZ + 0.04, roofAtCorner - 0.18);
      for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        cylinder(c.mesh, [sx * (hl - 0.2), sy * (hw - 0.2), 0], [sx * (hl - 0.2), sy * (hw - 0.2), postTop], 0.095, pal.wood, pal.wood, 6);
        if (near) {
          cylinder(c.mesh, [sx * (hl - 0.2), sy * (hw - 0.2), Math.max(0.9, postTop - 0.55)], [sx * (hl - 0.72), sy * (hw - 0.2), beamTop - 0.04], 0.048, pal.accent, pal.accent, 4);
        }
      }
      localBox(c.mesh, -hl + 0.14, -hw + 0.14, hl - 0.14, -hw + 0.28, beamTop - 0.18, beamTop, pal.accent, pal.accent);
      localBox(c.mesh, -hl + 0.14, hw - 0.28, hl - 0.14, hw - 0.14, beamTop - 0.18, beamTop, pal.accent, pal.accent);
      saddleThatchRoof(c.mesh, 0, 0, hl * 0.86, hw * 0.86, eaveZ, rise, oh, flare, pal.roof, pal.accent, near);
      if (c.door >= 0) {
        // Anchor door & frame directly onto the actual mound face regardless of lot size.
        const vMound = -0.22 * (axis === 1 ? hw : hl);
        sp.slab(-0.72, 0.72, vMound - 0.08, vMound + 0.12, 0, 1.16, shade(pal.wood, 0.56), pal.wood, PATTERN.boards);
        sp.slab(-0.84, -0.68, vMound - 0.08, vMound + 0.24, 0, 1.24, pal.accent, pal.accent);
        sp.slab(0.68, 0.84, vMound - 0.08, vMound + 0.24, 0, 1.24, pal.accent, pal.accent);
        sp.slab(-0.86, 0.86, vMound - 0.08, vMound + 0.28, 1.16, 1.3, pal.accent, pal.accent);
        cellarEntryStep(c, pal.wood, shade(pal.wood, 0.72));
      }
      break;
    }
    case "courtyard": {
      // Plastered subterranean yakhchal cistern dome with stepped merlon plinth & pointed-arch portal.
      c.mesh.m.plinthEarth = true;
      const wallH = 1.05;
      band(c.mesh, c.uv, wallH, planeRoof([]), 0, null, pal.wall, PATTERN.plain, wallH);
      roofSurface(c.mesh, c.tris, wallH, planeRoof([]), shade(pal.roof, 0.94), [0, 0, 0, PATTERN.plain]);
      steppedMerlons(c.mesh, c.uv, wallH, 0.34, 0.32, pal.wall, shade(pal.roof, 1.08));
      const rDome = Math.min(hl, hw) * 0.78;
      const domeSeg = near ? 14 : 8;
      revolve(
        c.mesh,
        0,
        0,
        wallH - 0.05,
        [
          [rDome, 0],
          [rDome * 0.92, 0.62],
          [rDome * 0.72, 1.25],
          [rDome * 0.44, 1.85],
          [rDome * 0.2, 2.28],
          [0, 2.5],
        ],
        shade(pal.wall, 1.04),
        domeSeg,
      );
      revolve(c.mesh, 0, 0, wallH + 1.85, [[rDome * 0.38, 0], [rDome * 0.38, 0.14]], pal.accent, domeSeg);
      cylinder(c.mesh, [0, 0, wallH + 2.38], [0, 0, wallH + 2.86], 0.08, pal.accent, pal.accent, 6);
      if (c.door >= 0) {
        sp.slab(-1.12, -0.68, -0.25, 0.65, 0, 2.18, pal.wall, shade(pal.wall, 1.08));
        sp.slab(0.68, 1.12, -0.25, 0.65, 0, 2.18, pal.wall, shade(pal.wall, 1.08));
        sp.slab(-1.14, 1.14, -0.25, 0.65, 2.02, 2.28, pal.wall, pal.accent);
        archBay(sp, 0, 0.68, 0.65, 0.15, 1.24, 2.04, pal.wall, pal.accent, true);
        sp.slab(-0.66, 0.66, 0.02, 0.18, 0, 1.72, shade(pal.wood, 0.56), pal.wood, PATTERN.boards);
        cellarEntryStep(c, shade(pal.wall, 1.12), shade(pal.wall, 0.86));
      }
      break;
    }
    case "sahel": {
      // Battered adobe vault with corner pinnacle piers, projecting timber torons & twin roof vents.
      c.mesh.m.plinthEarth = true;
      localBox(c.mesh, -hl * 0.94, -hw * 0.94, hl * 0.94, hw * 0.94, 0, 1.12, pal.wall, shade(pal.roof, 0.96));
      localBox(c.mesh, -hl * 0.78, -hw * 0.78, hl * 0.78, hw * 0.78, 1.12, 1.98, shade(pal.wall, 0.98), shade(pal.roof, 1.06));
      for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        const px = sx * (hl - 0.34), py = sy * (hw - 0.34);
        localBox(c.mesh, px - 0.28, py - 0.28, px + 0.28, py + 0.28, 0, 1.58, shade(pal.wall, 0.94), pal.wall);
        revolve(c.mesh, px, py, 1.56, [[0.24, 0], [0.14, 0.56], [0, 1.0]], shade(pal.roof, 1.14), 6);
      }
      if (near) {
        for (const o of [-1.2, 0, 1.2]) {
          cylinder(c.mesh, [-hl * 1.1, o, 0.86], [hl * 1.1, o, 0.86], 0.06, pal.accent, pal.accent, 4);
          cylinder(c.mesh, [o, -hw * 1.02, 1.56], [o, hw * 1.02, 1.56], 0.055, pal.accent, pal.accent, 4);
        }
      }
      // Twin earthen vent chimneys rising from the flat adobe vault roof.
      for (const sgn of [-1, 1]) {
        revolve(c.mesh, sgn * 0.75, 0, 1.94, [[0.18, 0], [0.14, 0.58], [0.18, 0.68], [0, 0.68]], pal.roof, 6);
      }
      if (c.door >= 0) {
        sp.slab(-1.02, -0.62, -0.1, 0.5, 0, 1.88, shade(pal.wall, 0.95), pal.wall);
        sp.slab(0.62, 1.02, -0.1, 0.5, 0, 1.88, shade(pal.wall, 0.95), pal.wall);
        sp.slab(-1.08, 1.08, -0.1, 0.52, 1.72, 2.02, pal.wall, shade(pal.roof, 1.08));
        sp.slab(-0.62, 0.62, 0.04, 0.18, 0, 1.72, shade(pal.wood, 0.54), pal.wood, PATTERN.boards);
        cellarEntryStep(c, shade(pal.wall, 1.12), shade(pal.wall, 0.84));
      }
      break;
    }
    case "rondavel": {
      // Circular sunken stone-and-mud cellar ringed by posts & tiered conical thatch roof with porch box.
      c.mesh.m.plinthEarth = true;
      const rDrum = Math.min(hl, hw) * 0.72;
      const rPost = Math.min(hl, hw) * 0.92;
      const seg = near ? 16 : 8;
      revolve(c.mesh, 0, 0, 0, [[rPost, 0], [rPost, 0.2], [0, 0.2]], shade(pal.wall, 0.84), seg);
      revolve(c.mesh, 0, 0, 0.2, [[rDrum, 0], [rDrum, 0.56]], pal.accent, seg);
      revolve(c.mesh, 0, 0, 0.76, [[rDrum, 0], [rDrum, 0.72]], pal.wall, seg);
      const eaveZ = 1.48;
      const ringPts: XY[] = [];
      for (let k = 0; k < 6; k++) {
        const ang = (k / 6) * Math.PI * 2;
        const p: XY = [Math.cos(ang) * rPost, Math.sin(ang) * rPost];
        ringPts.push(p);
        cylinder(c.mesh, [p[0], p[1], 0.2], [p[0], p[1], eaveZ + 0.04], 0.07, pal.wood, pal.wood, 6);
      }
      for (let k = 0; k < 6; k++) {
        const p0 = ringPts[k], p1 = ringPts[(k + 1) % 6];
        cylinder(c.mesh, [p0[0], p0[1], eaveZ - 0.04], [p1[0], p1[1], eaveZ - 0.04], 0.06, pal.accent, pal.accent, 5);
      }
      conicalThatchRoof(c.mesh, 0, 0, rPost + 0.34, eaveZ, 1.56, pal.roof, pal.accent, seg);
      if (c.door >= 0) {
        sp.slab(-0.88, -0.58, -1.2, 0.28, 0, 1.42, pal.wall, pal.accent);
        sp.slab(0.58, 0.88, -1.2, 0.28, 0, 1.42, pal.wall, pal.accent);
        sp.slab(-0.92, 0.92, -1.2, 0.34, 1.38, 1.54, pal.accent, pal.accent);
        sp.slab(-0.58, 0.58, -0.1, 0.08, 0, 1.38, shade(pal.wood, 0.56), pal.wood, PATTERN.boards);
        cellarEntryStep(c, shade(pal.wall, 1.08), shade(pal.wall, 0.8));
      }
      break;
    }
    case "terrace": {
      // Three-tier stepped megalithic stone tomb-style vault with heavy corbelled portal lintel & apex vent cap.
      const s1 = 0.85, s2 = 1.62, s3 = 2.25;
      localBox(c.mesh, -hl * 0.96, -hw * 0.96, hl * 0.96, hw * 0.96, 0, s1, pal.stone, shade(pal.stone, 1.15), PATTERN.masonry);
      localBox(c.mesh, -hl * 0.78, -hw * 0.78, hl * 0.78, hw * 0.78, s1, s2, shade(pal.stone, 1.06), shade(pal.stone, 1.18), PATTERN.masonry);
      localBox(c.mesh, -hl * 0.54, -hw * 0.54, hl * 0.54, hw * 0.54, s2, s3, shade(pal.stone, 1.12), pal.accent, PATTERN.masonry);
      // Ochre carved frieze collar & square stone vent cap.
      localBox(c.mesh, -hl * 0.58, -hw * 0.58, hl * 0.58, hw * 0.58, s3 - 0.16, s3 + 0.02, pal.accent, pal.accent);
      closeRectSoffit(c.mesh, -hl * 0.58, -hw * 0.58, hl * 0.58, hw * 0.58, s3 - 0.16, shade(pal.accent, 0.6));
      localBox(c.mesh, -0.42, -0.42, 0.42, 0.42, s3, s3 + 0.58, pal.stone, pal.accent, PATTERN.masonry);
      localBox(c.mesh, -0.58, -0.58, 0.58, 0.58, s3 + 0.58, s3 + 0.72, shade(pal.roof, 0.9), pal.roof);
      closeRectSoffit(c.mesh, -0.58, -0.58, 0.58, 0.58, s3 + 0.58, shade(pal.roof, 0.52));
      if (c.door >= 0) {
        sp.slab(-1.12, -0.62, -0.45, 0.52, 0, 1.92, shade(pal.stone, 0.92), pal.stone, PATTERN.masonry);
        sp.slab(0.62, 1.12, -0.45, 0.52, 0, 1.92, shade(pal.stone, 0.92), pal.stone, PATTERN.masonry);
        sp.slab(-1.24, 1.24, -0.45, 0.58, 1.88, 2.2, pal.accent, shade(pal.accent, 1.15), PATTERN.masonry);
        sp.slab(-0.62, 0.62, 0.02, 0.18, 0, 1.88, shade(pal.wood, 0.5), pal.wood, PATTERN.boards);
        cellarEntryStep(c, shade(pal.stone, 1.16), shade(pal.stone, 0.85));
      }
      break;
    }
  }
}
