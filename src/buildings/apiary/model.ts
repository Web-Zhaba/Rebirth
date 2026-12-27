import { prism, revolve, square } from "../../map/modelGeometry";
import { type Ctx, pick, range, beam, type TownModel } from "../../map/townKit";
import { TOWN_COLORS } from "../../ui/palette";
import { buildCulturalApiary } from "./cultural";

// The apiary's 3D model (map/townKit.ts has the shared parts).

// Apiary: straw skeps on low benches standing directly on the ground.
function apiary(c: Ctx): void {
  if (c.opts.culture) return buildCulturalApiary(c, c.opts.culture);
  const wood = pick(c, TOWN_COLORS.planks);
  const hives: number[] = [];
  for (const v of [-c.hw * 0.45, c.hw * 0.45]) {
    beam(c, [-c.hl * 0.8, v], [c.hl * 0.8, v], 0.35, 0.45, 0.6, wood);
    for (const u of [-c.hl * 0.7, c.hl * 0.7]) prism(c.mesh, square(u, v, 0.12), 0, 0.38, wood, wood);
    for (let u = -c.hl * 0.55; u <= c.hl * 0.55 + 1e-6; u += Math.max(0.9, c.hl * 0.55)) {
      const r = range(c, 0.32, 0.4);
      revolve(c.mesh, u, v, 0.45, [[r, 0], [r * 1.02, r * 0.5], [r * 0.85, r * 1.1], [r * 0.45, r * 1.55], [0, r * 1.7]], pick(c, TOWN_COLORS.hive), 10);
      if (v < 0) hives.push(u);
    }
  }
  for (const u of hives)
    for (const side of [-1, 1]) c.workSpot(u, side * (c.hw * 0.45 + 0.8), -side * Math.PI / 2, 0);
}

export const apiaryModel: TownModel = { build: apiary, seat: "drape" };
