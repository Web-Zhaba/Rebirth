import { Mesh, revolve, rgb, rng, shade, type Model } from "./modelGeometry";
import type { Ground } from "./groundSeat";
import { wildFoodHeight, type WildFood } from "../sim/forage";

const COLOUR: Record<WildFood, string> = {
  berries: "#bb3148", mushrooms: "#c27b45", nuts: "#af863a", fruit: "#e28838",
  cloudberries: "#eeac49", seeds: "#d2b37c",
};

export function buildWildFoodModel(cx: number, cy: number, kind: WildFood, seed: number, ground: Ground | null): Model {
  const mesh = new Mesh({ cx, cy, ux: 1, uy: 0, len: 1.3, wid: 1.3 });
  const random = rng(seed);
  const height = wildFoodHeight(kind);
  const leaf = rgb("#517441");
  const dry = rgb("#827343");
  const fruit = rgb(COLOUR[kind]);
  for (let i = 0; i < (kind === "mushrooms" ? 5 : 6); i++) {
    const a = i * 2.4;
    const r = i ? .19 + random() * .28 : 0;
    const x = Math.cos(a) * r;
    const y = Math.sin(a) * r;
    const z = ground?.(cx + x, cy + y) ?? 0;
    const h = height * (1 - 0.35 * r) * (0.65 + 0.35 * random());
    if (kind === "mushrooms") {
      revolve(mesh, x, y, z, [[.031, 0], [.027, h * 0.75]], rgb("#e3d3ad"), 5);
      revolve(mesh, x, y, z, [[.025, h * .62], [.105, h * .68], [.095, h * .86], [0, h]], shade(fruit, .9 + .2 * random()), 8);
    } else {
      const col = kind === "nuts" || kind === "seeds" ? dry : leaf;
      revolve(mesh, x, y, z, [[.04, 0], [.15, h * .32], [.16, h * .66], [.10, h * .88], [0, h]], shade(col, .8 + .37 * random()), 6);
      for (let k = 0; k < (kind === "fruit" ? 2 : 3); k++) {
        const a = i + k * 2.1;
        const rad = kind === "fruit" ? .069 : .038;
        const zv = h * (.78 + .13 * random());
        revolve(mesh, x + Math.cos(a) * .096, y + Math.sin(a) * .096, z + zv, [[0, -rad], [rad, 0], [0, rad]], fruit, 5);
      }
    }
  }
  return mesh.m;
}
