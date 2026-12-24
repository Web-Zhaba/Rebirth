import type { Ground } from "./groundSeat";
import { cylinder, Mesh, prism, revolve, rgb, rng, shade, square, type Model } from "./modelGeometry";
import { rect } from "./townKit";
import { TOWN_COLORS, TREE_COLORS } from "../ui/palette";

export type FishingModelVariant = "depleted" | "recovering" | "ice_depleted" | "ice_recovering";

/** Builds a 3D mesh for open-water buoys/traps or winter ice-fishing holes. */
export function buildFishingModel(
  cx: number,
  cy: number,
  r: number,
  variant: FishingModelVariant,
  seed: number,
  ground: Ground | null,
): Model {
  const m = new Mesh({ cx, cy, ux: 1, uy: 0, len: r * 2, wid: r * 2 });
  const rand = rng(seed);
  const z0 = ground ? ground(cx, cy) : 0;
  const wood = rgb(TOWN_COLORS.logs[0]);
  const stakeCol = shade(rgb(TREE_COLORS.bark), 1.1);
  const cork = rgb(TOWN_COLORS.hide[0]);
  const netCol = rgb(TOWN_COLORS.canvas[1]);
  const iceDark = rgb("#1b3547");
  const snowRim = rgb("#d8e4ec");
  const flagRed = rgb("#b84333");

  if (variant === "depleted") {
    // Floating wooden marker buoys & cork floats on open water
    const buoys = 3;
    for (let i = 0; i < buoys; i++) {
      const a = (i / buoys) * Math.PI * 2 + rand() * 0.9;
      const dist = r * (0.18 + 0.36 * rand());
      const u = Math.cos(a) * dist;
      const v = Math.sin(a) * dist;
      revolve(m, u, v, z0 - 0.04, [[0.18, 0], [0.16, 0.12], [0.06, 0.24], [0, 0.26]], cork, 6);
      cylinder(m, [u, v, z0 + 0.2], [u, v, z0 + 0.58], 0.025, stakeCol, stakeCol, 5);
    }
    return m.m;
  }

  if (variant === "recovering") {
    // Set fish-trap stakes rising from the water with a net line and cork floats
    const stakes = 3;
    const pts: [number, number][] = [];
    for (let i = 0; i < stakes; i++) {
      const a = (i / stakes) * Math.PI * 2 + 0.4 + rand() * 0.4;
      const dist = r * (0.28 + 0.24 * rand());
      const u = Math.cos(a) * dist;
      const v = Math.sin(a) * dist;
      pts.push([u, v]);
      cylinder(m, [u, v, z0 - 0.25], [u, v, z0 + 0.85], 0.055, stakeCol, wood, 6);
    }
    for (let i = 0; i < stakes; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % stakes];
      cylinder(m, [a[0], a[1], z0 + 0.14], [b[0], b[1], z0 + 0.14], 0.022, netCol, netCol, 5);
      const midU = (a[0] + b[0]) * 0.5;
      const midV = (a[1] + b[1]) * 0.5;
      prism(m, square(midU, midV, 0.12), z0 + 0.08, z0 + 0.19, cork, cork);
    }
    return m.m;
  }

  // Winter ice fishing hole (with snow/ice rim blocks)
  revolve(m, 0, 0, z0 + 0.01, [[0.52, 0], [0.52, 0.04], [0, 0.04]], iceDark, 10);
  const rim = 6;
  for (let i = 0; i < rim; i++) {
    const a = (i / rim) * Math.PI * 2 + rand() * 0.3;
    const u = Math.cos(a) * 0.62;
    const v = Math.sin(a) * 0.62;
    prism(m, square(u, v, 0.24), z0, z0 + 0.12 + 0.06 * rand(), snowRim, snowRim);
  }
  if (variant === "ice_recovering") {
    // Wooden cross-frame over the hole, tackle crate, and red tip-up flag
    prism(m, rect(-0.75, -0.05, 0.75, 0.05), z0 + 0.04, z0 + 0.1, wood, wood);
    prism(m, square(0.95, 0.2, 0.38), z0, z0 + 0.34, wood, shade(wood, 0.85));
    cylinder(m, [-0.55, 0.05, z0 + 0.08], [-0.55, 0.05, z0 + 0.75], 0.024, stakeCol, stakeCol, 5);
    prism(m, rect(-0.55, 0.03, -0.32, 0.07), z0 + 0.55, z0 + 0.73, flagRed, flagRed);
  }
  return m.m;
}
