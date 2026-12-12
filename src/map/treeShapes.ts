import { TREE_COLORS as C } from "../ui/palette";
import type { TreeKind } from "../world/trees";
import type { P3, XY } from "./modelGeometry";

interface Look {
  leaf: string;
  season: "leaf" | "reed" | null;
  sway: number;
  r: number; // radius and height of the flat canopy LOD
  z: number;
}
function look(leaf: string, season: Look["season"], r: number, z: number, sway = 1): Look {
  return { leaf, season, sway, r, z };
}
export const TREE_LOOK: Record<TreeKind, Look> = {
  conifer: look(C.conifer, null, 0.24, 0.45),
  broadleaf: look(C.summer, "leaf", 0.37, 0.6),
  birch: look(C.spring, "leaf", 0.2, 0.65),
  pine: look(C.pine, null, 0.32, 0.75),
  larch: look(C.larch, "leaf", 0.22, 0.53),
  willow: look(C.willow, "leaf", 0.44, 0.62, 1.25),
  cypress: look(C.cypress, null, 0.12, 0.6),
  olive: look(C.olive, null, 0.4, 0.7, 0.7),
  acacia: look(C.acacia, null, 0.55, 0.82),
  kapok: look(C.kapok, null, 0.45, 0.83, 0.6),
  palm: look(C.palm, null, 0.4, 0.86, 1.4),
  mangrove: look(C.mangrove, null, 0.38, 0.68),
  dwarfWillow: look(C.dwarfWillow, "leaf", 0.55, 0.57, 1.3),
  brachystegia: look(C.brachystegia, null, 0.4, 0.77),
  dwarfBirch: look(C.spring, "leaf", 0.53, 0.56),
  protea: look(C.protea, null, 0.34, 0.64),
  hemlock: look(C.hemlock, null, 0.25, 0.54),
  bush: look(C.summer, "leaf", 0.45, 0.7, 1.5),
  reed: look(C.reed, "reed", 0.25, 0.6, 5),
  boulder: look(C.stone, null, 0.55, 0.8, 0),
};

export interface Branch {
  from: P3;
  to: P3;
  base: number;
  tip: number;
}
interface Crown { at: XY; z: number; prof: XY[] }
interface Shape {
  trunk: XY[];
  bark: string;
  crowns: Crown[];
  branches?: Branch[];
}

function lobe(x: number, y: number, z: number, radius: number, height: number): Crown {
  return { at: [x, y], z, prof: [[0.1 * radius, 0], [radius, height * 0.3],
    [radius * 0.86, height * 0.65], [radius * 0.51, height * 0.91], [0, height]] };
}
function tier(z: number, radius: number, height: number): Crown {
  return { at: [0, 0], z, prof: [[radius, 0], [radius * 0.66, height * 0.52], [0, height]] };
}
const limb = (from: P3, to: P3, base: number, tip: number): Branch => ({ from, to, base, tip });

function roots(count: number, spread: number, height: number, foot: number, joint: number): Branch[] {
  return Array.from({ length: count }, (_, i) => {
    const angle = i * Math.PI * 2 / count;
    return limb([spread * Math.cos(angle), spread * Math.sin(angle), 0], [0, 0, height], foot, joint);
  });
}

export const SHAPES: Record<Exclude<TreeKind, "boulder" | "reed">, Shape> = {
  // a spruce: three stacked cones
  conifer: {
    trunk: [[0.035, 0], [0.022, 0.3]],
    bark: C.bark,
    crowns: [
      { at: [0, 0], z: 0.1, prof: [[0.27, 0], [0, 0.45]] },
      { at: [0, 0], z: 0.34, prof: [[0.21, 0], [0, 0.42]] },
      { at: [0, 0], z: 0.58, prof: [[0.14, 0], [0, 0.42]] },
    ],
  },
  // an oak or a lime: a broad round crown and a smaller lump on one side
  broadleaf: {
    trunk: [[0.05, 0], [0.035, 0.45]],
    bark: C.bark,
    crowns: [
      { at: [0, 0], z: 0.3, prof: [[0.06, 0], [0.3, 0.08], [0.38, 0.25], [0.34, 0.45], [0.2, 0.62], [0, 0.7]] },
      { at: [0.17, 0.08], z: 0.4, prof: [[0.05, 0], [0.2, 0.08], [0.22, 0.2], [0.13, 0.33], [0, 0.38]] },
    ],
  },
  // a birch: a pale slim trunk and a narrow crown
  birch: {
    trunk: [[0.028, 0], [0.018, 0.62]],
    bark: C.birchBark,
    crowns: [{ at: [0, 0], z: 0.35, prof: [[0.04, 0], [0.17, 0.1], [0.2, 0.3], [0.14, 0.5], [0, 0.65]] }],
  },
  // a bush: three leafy lumps from the ground, no trunk to see
  bush: {
    trunk: [],
    bark: C.bark,
    crowns: [
      { at: [0, 0], z: 0, prof: [[0.12, 0], [0.4, 0.15], [0.45, 0.45], [0.32, 0.8], [0, 1]] },
      { at: [0.32, 0.12], z: 0, prof: [[0.1, 0], [0.3, 0.12], [0.32, 0.35], [0.2, 0.6], [0, 0.7]] },
      { at: [-0.22, -0.28], z: 0, prof: [[0.1, 0], [0.26, 0.1], [0.28, 0.3], [0.17, 0.5], [0, 0.58]] },
    ],
  },
  pine: {
    trunk: [[0.035, 0], [0.018, 0.77]], bark: C.bark,
    crowns: [lobe(-0.13, 0, 0.56, 0.2, 0.23), lobe(0.13, 0.04, 0.66, 0.21, 0.22), lobe(0, 0, 0.76, 0.25, 0.24)],
  },
  larch: {
    trunk: [[0.027, 0], [0.009, 0.91]], bark: C.bark,
    crowns: [tier(0.18, 0.22, 0.26), tier(0.33, 0.19, 0.25), tier(0.49, 0.15, 0.22),
      tier(0.64, 0.115, 0.21), tier(0.78, 0.077, 0.22)],
  },
  willow: {
    trunk: [[0.063, 0], [0.047, 0.54]], bark: C.bark,
    crowns: [lobe(0, 0, 0.45, 0.35, 0.55), ...Array.from({ length: 5 }, (_, i) =>
      lobe(0.26 * Math.cos(i * 1.257), 0.26 * Math.sin(i * 1.257), 0.16 + i * 0.025, 0.18, 0.63))],
  },
  cypress: {
    trunk: [[0.032, 0], [0.021, 0.35]], bark: C.bark,
    crowns: [{ at: [0, 0], z: 0.12, prof: [[0.07, 0], [0.125, 0.1], [0.11, 0.55], [0.06, 0.76], [0, 0.88]] }],
  },
  olive: {
    trunk: [[0.125, 0], [0.075, 0.19], [0.09, 0.34]], bark: C.oliveBark,
    branches: [limb([0, 0, 0.22], [-0.24, 0, 0.6], 0.08, 0.036), limb([0, 0, 0.27], [0.21, 0.08, 0.72], 0.072, 0.031)],
    crowns: [lobe(-0.23, 0, 0.46, 0.24, 0.42), lobe(0.17, 0.06, 0.57, 0.27, 0.43), lobe(0, -0.14, 0.47, 0.22, 0.39)],
  },
  acacia: {
    trunk: [[0.049, 0], [0.03, 0.49]], bark: C.bark,
    branches: [limb([0, 0, 0.39], [-0.29, 0, 0.81], 0.036, 0.02), limb([0, 0, 0.43], [0.23, 0, 0.83], 0.034, 0.016)],
    crowns: [lobe(-0.24, 0, 0.78, 0.32, 0.19), lobe(0.2, 0, 0.8, 0.36, 0.2), lobe(0, -0.16, 0.76, 0.34, 0.18)],
  },
  kapok: {
    trunk: [[0.075, 0], [0.044, 0.25], [0.033, 0.79]], bark: C.oliveBark,
    branches: roots(5, 0.2, 0.32, 0.052, 0.043),
    crowns: [lobe(0, 0, 0.69, 0.41, 0.31), lobe(-0.18, 0.1, 0.61, 0.24, 0.28), lobe(0.2, 0.04, 0.64, 0.22, 0.27)],
  },
  palm: {
    trunk: [[0.04, 0], [0.026, 0.27], [0.024, 0.75], [0.038, 0.86]], bark: C.palmBark,
    crowns: [],
  },
  mangrove: {
    trunk: [[0.044, 0.29], [0.036, 0.62]], bark: C.bark,
    branches: roots(7, 0.28, 0.41, 0.021, 0.039),
    crowns: [lobe(0, 0, 0.49, 0.35, 0.51), lobe(-0.17, -0.09, 0.43, 0.24, 0.42), lobe(0.18, 0, 0.42, 0.22, 0.36)],
  },
  dwarfWillow: {
    trunk: [[0.064, 0], [0.05, 0.44]], bark: C.bark,
    crowns: [lobe(0, 0, 0.22, 0.44, 0.78), lobe(-0.27, 0.1, 0.05, 0.31, 0.55), lobe(0.28, 0, 0.12, 0.35, 0.58)],
  },
  dwarfBirch: {
    trunk: [[0.05, 0], [0.028, 0.32]], bark: C.bark,
    branches: [limb([0, 0, 0.12], [-0.32, 0.12, 0.48], 0.038, 0.018), limb([0, 0, 0.08], [0.29, 0, 0.57], 0.031, 0.016)],
    crowns: [lobe(-0.32, 0.12, 0.38, 0.22, 0.44), lobe(0.29, 0, 0.48, 0.22, 0.52), lobe(0.03, -0.18, 0.25, 0.28, 0.46)],
  },
  brachystegia: {
    trunk: [[0.056, 0], [0.031, 0.57]], bark: C.bark,
    branches: [limb([0, 0, 0.42], [-0.16, 0.08, 0.65], 0.035, 0.024), limb([0, 0, 0.51], [0.19, 0, 0.75], 0.033, 0.019)],
    crowns: [lobe(-0.16, 0.08, 0.54, 0.25, 0.37), lobe(0.18, 0, 0.65, 0.24, 0.35), lobe(-0.04, -0.14, 0.59, 0.23, 0.33)],
  },
  protea: {
    trunk: [[0.064, 0], [0.04, 0.39]], bark: C.bark,
    branches: [limb([0, 0, 0.16], [-0.2, 0.06, 0.51], 0.038, 0.025), limb([0, 0, 0.21], [0.19, 0, 0.56], 0.038, 0.025)],
    crowns: [lobe(-0.19, 0.06, 0.42, 0.16, 0.41), lobe(0.19, 0, 0.46, 0.15, 0.44), lobe(0, 0, 0.43, 0.17, 0.57)],
  },
  hemlock: {
    trunk: [[0.042, 0], [0.014, 0.83]], bark: C.bark,
    crowns: [tier(0.14, 0.27, 0.47), tier(0.36, 0.23, 0.43), tier(0.57, 0.17, 0.34), tier(0.79, 0.082, 0.21)],
  },
};
