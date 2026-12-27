import { clamp, PATTERN, rgb, type RGB } from "../../map/modelGeometry";
import { WELLS_MODEL_DATA, type BakedModelData, type WellsModelId } from "../../map/scultaAssets/wells";
import { mix, type Ctx, pick, type TownModel } from "../../map/townKit";
import { TOWN_COLORS } from "../../ui/palette";

// The well's 3D model: baked offline from assets/sculta/wells/*.sculta into map/scultaAssets/wells.ts.

const WATER_RGB = rgb(TOWN_COLORS.water[0]);
const isColor = (r: number, g: number, b: number, t: RGB): boolean =>
  Math.abs(r - t[0]) < 0.02 && Math.abs(g - t[1]) < 0.02 && Math.abs(b - t[2]) < 0.02;

const DEFAULT_SWATCHES: readonly [RGB, readonly string[]][] = [
  [rgb("#9a948a"), TOWN_COLORS.stone],
  [rgb("#8c7a60"), TOWN_COLORS.planks],
  [rgb("#7a5a44"), TOWN_COLORS.shingle],
];

function emitBakedWell(c: Ctx, data: BakedModelData, scaleXY: number, seedPalette: Map<number, RGB> | null): void {
  const { mesh, tint } = c;
  const p = data.positions, n = data.normals, col = data.colors, idx = data.indices;
  const v0 = mesh.m.positions.length / 3;
  const invS = 1 / scaleXY;
  for (let i = 0; i < p.length; i += 3) {
    let cr = col[i], cg = col[i + 1], cb = col[i + 2];
    const water = isColor(cr, cg, cb, WATER_RGB);
    if (seedPalette && !water) {
      for (const [k, repl] of seedPalette) {
        const ref = DEFAULT_SWATCHES[k][0];
        if (isColor(cr, cg, cb, ref)) {
          cr = repl[0]; cg = repl[1]; cb = repl[2];
          break;
        }
      }
    }
    const finalCol: RGB = tint && !water ? mix([cr, cg, cb], tint, 0.35) : [cr, cg, cb];
    const nx = n[i] * invS, ny = n[i + 1] * invS, nz = n[i + 2];
    const nl = Math.hypot(nx, ny, nz) || 1;
    mesh.vert(p[i] * scaleXY, p[i + 1] * scaleXY, p[i + 2], [nx / nl, ny / nl, nz / nl], finalCol, [0, 0, 0, PATTERN.plain]);
  }
  for (let i = 0; i < idx.length; i += 3) {
    mesh.idx(v0 + idx[i], v0 + idx[i + 1], v0 + idx[i + 2]);
  }
}

// Well: default stone well or one of the 9 cultural architectural wells, fitted to the lot frame.
function well(c: Ctx): void {
  const arch = c.opts.culture?.token.arch;
  const id: WellsModelId = arch ?? "default";
  const r = arch
    ? clamp(Math.min(c.hl, c.hw) * 0.56, 0.5, 0.85)
    : clamp(Math.min(c.hl, c.hw) * 0.55, 0.45, 0.8);
  const baseR = arch ? 0.85 : 0.8;
  const seedPalette = arch
    ? null
    : new Map<number, RGB>(DEFAULT_SWATCHES.map(([, list], i) => [i, pick(c, list)]));
  emitBakedWell(c, WELLS_MODEL_DATA[id], r / baseR, seedPalette);
}

export const wellModel: TownModel = { build: well, seat: "piles" };
