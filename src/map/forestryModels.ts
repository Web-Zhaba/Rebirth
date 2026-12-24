import type { Ground } from "./groundSeat";
import { cylinder, Mesh, revolve, rgb, rng, shade, type Model } from "./modelGeometry";
import { TOWN_COLORS, TREE_COLORS } from "../ui/palette";

/** Builds a 3D mesh for a felled coupe, fire scar or newly planted grove. */
export function buildForestryModel(
  cx: number,
  cy: number,
  r: number,
  kind: "felled" | "sapling" | "burned",
  seed: number,
  ground: Ground | null,
): Model {
  const m = new Mesh({ cx, cy, ux: 1, uy: 0, len: r * 2, wid: r * 2 });
  const rand = rng(seed);
  const bark = rgb(TREE_COLORS.bark);
  const cut = rgb(TOWN_COLORS.logs[2]);
  const logCol = rgb(TOWN_COLORS.logs[0]);
  const saplingGreen = rgb(TREE_COLORS.spring);
  const stake = shade(bark, 1.15);

  if (kind === "burned") {
    const z = (ground ? ground(cx, cy) : 0) - 0.18;
    const h = 3.1 + 1.8 * rand();
    const coal = shade(bark, 0.36);
    const ash = shade(bark, 0.72);
    revolve(m, 0, 0, z, [[0.56, 0], [0.27, 0.65], [0.14, h], [0, h + 0.35]], coal, 7);
    const azimuth = rand() * Math.PI * 2;
    for (let i = 0; i < 3; i++) {
      const a = azimuth + i * 2.4;
      const dz = z + h * (0.4 + i * 0.2);
      const len = 0.55 + rand() * 0.65;
      cylinder(m, [0, 0, dz], [len * Math.cos(a), len * Math.sin(a), dz + 0.35 + rand() * 0.6],
        0.11 - i * 0.02, coal, ash, 5);
      const u = Math.cos(a) * 0.9, v = Math.sin(a) * 0.9;
      const floor = ground ? ground(cx + u, cy + v) : 0;
      cylinder(m, [0, 0, z + 0.56], [u, v, floor], 0.14, coal, ash, 5);
    }
    return m.m;
  }

  if (kind === "felled") {
    const stumps = 4;
    for (let i = 0; i < stumps; i++) {
      const a = (i / stumps) * Math.PI * 2 + rand() * 1.1;
      const dist = r * (0.18 + 0.46 * rand());
      const u = Math.cos(a) * dist;
      const v = Math.sin(a) * dist;
      const z0 = (ground ? ground(cx + u, cy + v) : 0) - 0.12;
      const rad = 0.22 + 0.12 * rand();
      const h = 0.38 + 0.17 * rand();
      revolve(m, u, v, z0, [[rad * 1.18, 0], [rad, h * 0.88]], bark, 7);
      revolve(m, u, v, z0, [[rad, h * 0.88], [0, h]], cut, 7);
    }

    const logs = 2;
    for (let i = 0; i < logs; i++) {
      const a = rand() * Math.PI * 2;
      const dist = r * (0.15 + 0.38 * rand());
      const lu = Math.cos(a) * dist;
      const lv = Math.sin(a) * dist;
      const dir = rand() * Math.PI * 2;
      const half = 1.1 + 0.6 * rand();
      const rad = 0.14 + 0.04 * rand();
      const u0 = lu - Math.cos(dir) * half;
      const v0 = lv - Math.sin(dir) * half;
      const u1 = lu + Math.cos(dir) * half;
      const v1 = lv + Math.sin(dir) * half;
      const z0 = (ground ? ground(cx + u0, cy + v0) : 0) + rad * 0.72;
      const z1 = (ground ? ground(cx + u1, cy + v1) : 0) + rad * 0.72;
      cylinder(m, [u0, v0, z0], [u1, v1, z1], rad, logCol, cut, 7);
    }
    return m.m;
  }

  const saplings = 5;
  for (let i = 0; i < saplings; i++) {
    const a = (i / saplings) * Math.PI * 2 + rand() * 0.9;
    const dist = r * (0.14 + 0.5 * rand());
    const u = Math.cos(a) * dist;
    const v = Math.sin(a) * dist;
    const z0 = (ground ? ground(cx + u, cy + v) : 0) - 0.08;
    const h = 0.9 + 0.4 * rand();
    cylinder(m, [u + 0.08, v, z0], [u, v, z0 + h * 0.68], 0.025, stake, stake, 5);
    revolve(
      m,
      u,
      v,
      z0,
      [
        [0.04, 0],
        [0.04, h * 0.35],
        [0.24, h * 0.42],
        [0.16, h * 0.74],
        [0, h],
      ],
      shade(saplingGreen, 0.92 + 0.18 * rand()),
      6,
    );
  }
  return m.m;
}
