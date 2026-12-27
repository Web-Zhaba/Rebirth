import { cylinder, prism, revolve, rgb, shade, type XY } from "../../map/modelGeometry";
import { type Ctx, pick, rect, logStack, type TownModel } from "../../map/townKit";
import { TOWN_COLORS } from "../../ui/palette";
import { buildCulturalWoodcutter } from "./cultural";

// The woodcutter's 3D model (map/townKit.ts has the shared parts).

// A chopping block with an axe in it.
function choppingBlock(c: Ctx, p: XY): void {
  const wood = pick(c, TOWN_COLORS.logs);
  revolve(c.mesh, p[0], p[1], 0, [[0.28, 0], [0.28, 0.5], [0, 0.5]], wood, 9);
  cylinder(c.mesh, [p[0], p[1], 0.5], [p[0] + 0.25, p[1] + 0.1, 1.1], 0.03, shade(wood, 1.3));
  prism(c.mesh, rect(p[0] - 0.12, p[1] - 0.02, p[0] + 0.05, p[1] + 0.02), 0.45, 0.62, rgb(TOWN_COLORS.iron[0]), rgb(TOWN_COLORS.iron[0]));
}

// Woodcutter's: an open log yard: two stacks of logs, a chopping block, a small lean-to for the tools.
function logYard(c: Ctx): void {
  if (c.opts.culture) return buildCulturalWoodcutter(c, c.opts.culture);
  const L = c.hl, W = c.hw;
  const longV = -W * 0.45, shortV = W * 0.25;
  logStack(c, [-L * 0.85, longV], [L * 0.85, longV], 3);
  logStack(c, [-L * 0.85, shortV], [L * 0.2, shortV], 2);
  const block: XY = [L * 0.55, W * 0.45];
  choppingBlock(c, block);
  c.workSpot(block[0], block[1] - 0.75, Math.PI / 2);
  for (const u of [-L * 0.6, L * 0.12]) c.workSpot(u, longV + 0.92, -Math.PI / 2);
  for (const u of [-L * 0.6, -L * 0.18]) c.workSpot(u, shortV + 0.8, -Math.PI / 2);
}

export const woodcutterModel: TownModel = { build: logYard, seat: "drape" };
