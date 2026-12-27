import { cylinder, Mesh, prism, revolve, rgb, shade, type Model, type XY } from "./modelGeometry";
import { TOWN_COLORS, TREE_COLORS } from "../ui/palette";
import type { CarryRig } from "./carryModel";
import type { Vec3 } from "./villagerModel";

// Low-poly handheld forestry props (axe, planting spade, sapling bundle) and world-space fresh stump mesh.
// Handheld props are packed in villager figure-local metres (x right, y up, z forward) around the hands'
// grip point [0, 1.15, 0.33], matching villagerModel.ts's 9-float layout (position, normal, colour).

const rect = (x0: number, y0: number, x1: number, y1: number): XY[] => [
  [x0, y0],
  [x1, y0],
  [x1, y1],
  [x0, y1],
];

function packModelToFigure(model: Model, ox = 0, oy = 1.15, oz = 0.33): CarryRig {
  const { positions: p, normals: n, colors: c, indices: idx } = model;
  const data = new Float32Array(idx.length * 9);
  for (let i = 0; i < idx.length; i++) {
    const k = idx[i] * 3;
    const o = i * 9;
    // Z-up Rebirth mesh (mx, my, mz) -> figure coords (x = -mx, y = mz, z = my).
    data[o] = -p[k] + ox;
    data[o + 1] = p[k + 2] + oy;
    data[o + 2] = p[k + 1] + oz;
    const nx = -n[k];
    const ny = n[k + 2];
    const nz = n[k + 1];
    const nl = Math.hypot(nx, ny, nz) || 1;
    data[o + 3] = nx / nl;
    data[o + 4] = ny / nl;
    data[o + 5] = nz / nl;
    data[o + 6] = c[k];
    data[o + 7] = c[k + 1];
    data[o + 8] = c[k + 2];
  }
  return { data, vertices: idx.length };
}

function packModelWorld(model: Model): CarryRig {
  const { positions: p, normals: n, colors: c, indices: idx } = model;
  const data = new Float32Array(idx.length * 9);
  for (let i = 0; i < idx.length; i++) {
    const k = idx[i] * 3;
    const o = i * 9;
    data[o] = p[k];
    data[o + 1] = p[k + 1];
    data[o + 2] = p[k + 2];
    const nx = n[k];
    const ny = n[k + 1];
    const nz = n[k + 2];
    const nl = Math.hypot(nx, ny, nz) || 1;
    data[o + 3] = nx / nl;
    data[o + 4] = ny / nl;
    data[o + 5] = nz / nl;
    data[o + 6] = c[k];
    data[o + 7] = c[k + 1];
    data[o + 8] = c[k + 2];
  }
  return { data, vertices: idx.length };
}

/** Builds the Z-up source Model for a woodcutter's felling axe (exported for connectivity tests). */
export function buildAxeModel(): Model {
  const m = new Mesh({ cx: 0, cy: 0, ux: 1, uy: 0, len: 1, wid: 1 });
  const haft = shade(rgb(TOWN_COLORS.logs[2]), 1.05);
  const haftEnd = shade(haft, 0.82);
  const iron = rgb(TOWN_COLORS.iron[0]);
  const edge = shade(iron, 1.38);
  // Ash handle angling up (+z) and forward (+y in Rebirth coords -> +z in figure coords).
  cylinder(m, [0, -0.14, -0.16], [0, 0.24, 0.44], 0.024, haft, haftEnd, 6);
  // Forged axe eye & head overlapping the top of the handle.
  prism(m, rect(-0.026, 0.16, 0.026, 0.29), 0.34, 0.44, iron, shade(iron, 0.9));
  // Flared cutting cheek & sharp bit extending forward toward the trunk.
  prism(m, rect(-0.014, 0.27, 0.014, 0.39), 0.30, 0.45, edge, iron);
  return m.m;
}

/** Builds the Z-up source Model for a wooden/iron planting spade. */
export function buildSpadeModel(): Model {
  const m = new Mesh({ cx: 0, cy: 0, ux: 1, uy: 0, len: 1, wid: 1 });
  const haft = shade(rgb(TOWN_COLORS.logs[1]), 1.12);
  const iron = rgb(TOWN_COLORS.iron[0]);
  const blade = shade(iron, 1.25);
  // Straight handle pointing downward into the earth.
  cylinder(m, [0, 0, 0.28], [0, 0, -0.34], 0.021, haft, shade(haft, 0.85), 6);
  // T-grip at the top.
  cylinder(m, [-0.08, 0, 0.28], [0.08, 0, 0.28], 0.02, haft, shade(haft, 0.85), 5);
  // Steel spade blade at the bottom.
  prism(m, rect(-0.085, -0.016, 0.085, 0.016), -0.56, -0.30, blade, iron);
  return m.m;
}

/** Builds the Z-up source Model for a handheld bundle of young saplings. */
export function buildSaplingsModel(): Model {
  const m = new Mesh({ cx: 0, cy: 0, ux: 1, uy: 0, len: 1, wid: 1 });
  const wrap = rgb("#9d835d");
  const wrapDark = shade(wrap, 0.82);
  const stem = rgb(TREE_COLORS.bark);
  const leafA = rgb(TREE_COLORS.spring);
  const leafB = shade(leafA, 0.84);
  // Root-ball burlap wrap held across the waist.
  cylinder(m, [-0.14, 0, -0.05], [0.14, 0, -0.05], 0.068, wrap, wrapDark, 7);
  // Three slender stems rising out of the root wrap with compact leafy crowns.
  const offsets: [number, number, number][] = [
    [-0.07, 0.02, 0.26],
    [0.01, -0.02, 0.30],
    [0.08, 0.01, 0.25],
  ];
  for (let i = 0; i < offsets.length; i++) {
    const [ox, oy, h] = offsets[i];
    cylinder(m, [ox * 0.6, oy, -0.05], [ox, oy, h * 0.65], 0.014, stem, stem, 5);
    revolve(
      m,
      ox,
      oy,
      h * 0.34,
      [
        [0.016, 0],
        [0.082, h * 0.22],
        [0.056, h * 0.48],
        [0, h * 0.68],
      ],
      i === 1 ? leafB : leafA,
      6,
    );
  }
  return m.m;
}

/** Builds a Z-up fresh tree stump with a bright freshly cut face (world-space metres). */
export function buildFreshStumpModel(): Model {
  const m = new Mesh({ cx: 0, cy: 0, ux: 1, uy: 0, len: 1, wid: 1 });
  const bark = rgb(TREE_COLORS.bark);
  const cut = shade(rgb(TOWN_COLORS.logs[2]), 1.16);
  revolve(
    m,
    0,
    0,
    -0.14,
    [
      [0.34, 0],
      [0.24, 0.22],
      [0.22, 0.52],
    ],
    bark,
    8,
  );
  revolve(
    m,
    0,
    0,
    -0.14,
    [
      [0.22, 0.52],
      [0, 0.55],
    ],
    cut,
    8,
  );
  return m.m;
}

/** Builds a Z-up young staked sapling for freshly planted spots (world-space metres). */
export function buildPlantedSaplingModel(): Model {
  const m = new Mesh({ cx: 0, cy: 0, ux: 1, uy: 0, len: 1, wid: 1 });
  const bark = rgb(TREE_COLORS.bark);
  const stake = shade(bark, 1.18);
  const leaf = rgb(TREE_COLORS.spring);
  cylinder(m, [0.07, 0, -0.08], [0, 0, 0.62], 0.022, stake, stake, 5);
  revolve(
    m,
    0,
    0,
    -0.08,
    [
      [0.036, 0],
      [0.032, 0.36],
      [0.24, 0.44],
      [0.16, 0.78],
      [0, 1.08],
    ],
    leaf,
    6,
  );
  return m.m;
}

export function buildAxeRig(): CarryRig {
  return packModelToFigure(buildAxeModel());
}

export function buildSpadeRig(): CarryRig {
  return packModelToFigure(buildSpadeModel());
}

export function buildSaplingsRig(): CarryRig {
  return packModelToFigure(buildSaplingsModel());
}

export function buildFreshStumpRig(): CarryRig {
  return packModelWorld(buildFreshStumpModel());
}

export function buildPlantedSaplingRig(): CarryRig {
  return packModelWorld(buildPlantedSaplingModel());
}

/** Writes a Z-up world-space prop rig into the dynamic figure vertex buffer. */
export function writeWorldProp(
  rig: CarryRig,
  origin: Vec3,
  scale: number,
  yaw: number,
  out: Float32Array,
  at: number,
): number {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  const d = rig.data;
  let o = at;
  for (let i = 0; i < d.length; i += 9) {
    const x = d[i], y = d[i + 1], z = d[i + 2];
    out[o] = origin[0] + scale * (c * x - s * y);
    out[o + 1] = origin[1] + scale * (s * x + c * y);
    out[o + 2] = origin[2] + scale * z;
    const nx = d[i + 3], ny = d[i + 4], nz = d[i + 5];
    out[o + 3] = c * nx - s * ny;
    out[o + 4] = s * nx + c * ny;
    out[o + 5] = nz;
    out[o + 6] = d[i + 6];
    out[o + 7] = d[i + 7];
    out[o + 8] = d[i + 8];
    o += 9;
  }
  return o;
}
