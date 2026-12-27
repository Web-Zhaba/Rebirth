import { PATTERN, prism } from "../../map/modelGeometry";
import { type Ctx, pick, range, inside, rect, groundGrid, type TownModel } from "../../map/townKit";
import { TOWN_COLORS } from "../../ui/palette";
import { buildCulturalGarden } from "./cultural";

// The vegetable garden's 3D model (map/townKit.ts has the shared parts).

// Kitchen garden: soil with beds in rows, subdivided so the plot drapes cleanly over hillsides.
function garden(c: Ctx): void {
  if (c.opts.culture) return buildCulturalGarden(c, c.opts.culture);
  const soil = pick(c, TOWN_COLORS.soil);
  if (c.uv.length === 4) groundGrid(c.mesh, [-c.hl, -c.hw, c.hl, c.hw], 0, 0.06, soil, soil, PATTERN.earth, 3.5);
  else prism(c.mesh, c.uv, 0, 0.06, soil, soil, PATTERN.earth);
  const rows = Math.max(1, Math.floor((c.hw * 2 - 0.4) / 0.9));
  const aisles: number[] = [];
  const segs = Math.max(1, Math.round((c.hl * 2 - 0.5) / 3.2));
  const u0 = -c.hl + 0.25, u1 = c.hl - 0.25, du = (u1 - u0) / segs;
  for (let k = 0; k < rows; k++) {
    const cv = -c.hw + 0.2 + 0.45 + k * 0.9;
    const h = range(c, 0.2, 0.35), top = pick(c, TOWN_COLORS.foliage);
    for (let s = 0; s < segs; s++) {
      const bed = rect(u0 + s * du, cv - 0.25, u0 + (s + 1) * du, cv + 0.25);
      if (!bed.every(([a, b]) => inside(c, a, b))) continue;
      prism(c.mesh, bed, 0.06, h, soil, top);
    }
    if (k + 1 < rows) aisles.push(cv + 0.45);
  }
  const lanes = Math.min(3, aisles.length);
  for (let k = 0; k < lanes; k++) {
    const v = aisles[Math.floor((k + 0.5) * aisles.length / lanes)];
    for (const u of [-c.hl * 0.45, c.hl * 0.45]) c.workSpot(u, v, -Math.PI / 2, 0.06);
  }
}

export const gardenModel: TownModel = { build: garden, seat: "drape" };
