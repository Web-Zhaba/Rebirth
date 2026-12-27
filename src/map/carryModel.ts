import type { CarryCargo } from "./life";
import { buildSaplingsRig } from "./forestryProps";
import {
  CARRY_FOOD_DATA,
  CARRY_GAME_DATA,
  CARRY_GOODS_DATA,
  CARRY_LOGS_DATA,
  CARRY_PLANKS_DATA,
  CARRY_STONE_DATA,
  CARRY_WATER_EMPTY_DATA,
  CARRY_WATER_FULL_DATA,
  type BakedModelData,
} from "./scultaAssets/vehicles";
import { type Affine, type Detail, type Vec3 } from "./villagerModel";

// Low-poly handheld cargo props matching villagerModel.ts's 9-float vertex layout (position, normal, colour).
// Geometry authored offline in Sculta (assets/sculta/vehicles/carry_*.sculta) and baked to Z-up Rebirth coordinates;
// placed in villager figure-local metres centered between the hands in the "carry" pose (x = 0, y ~ 1.15, z ~ 0.33),
// then transformed by the villager's oriented torso matrix and stature scale.

export const CARRY_CARGOS: readonly CarryCargo[] = ["logs", "planks", "stone", "food", "goods", "water", "game", "saplings"];

export interface CarryRig {
  data: Float32Array;
  vertices: number;
}

const HAND_Z = 0.33;

const CARRY_LAYOUT: Record<Exclude<CarryCargo, "water" | "saplings">, { data: BakedModelData; baseY: number }> = {
  logs: { data: CARRY_LOGS_DATA, baseY: 1.07 },
  planks: { data: CARRY_PLANKS_DATA, baseY: 1.09 },
  stone: { data: CARRY_STONE_DATA, baseY: 1.08 },
  food: { data: CARRY_FOOD_DATA, baseY: 1.06 },
  goods: { data: CARRY_GOODS_DATA, baseY: 1.08 },
  game: { data: CARRY_GAME_DATA, baseY: 1.06 },
};
const WATER_BASE_Y = 1.036; // 1.036 + 0.254 baked rim height = 1.290 exact bucketLip brim

function bakeToFigure(data: BakedModelData, baseY: number): CarryRig {
  const { positions: p, normals: n, colors: c, indices: idx } = data;
  const result = new Float32Array(idx.length * 9);
  for (let i = 0; i < idx.length; i++) {
    const k = idx[i] * 3;
    const o = i * 9;
    // Proper rotation (det = +1) from Z-up Rebirth coords to figure coords (x = -tx, y = tz, z = ty).
    result[o] = -p[k];
    result[o + 1] = p[k + 2] + baseY;
    result[o + 2] = p[k + 1] + HAND_Z;
    const nx = -n[k];
    const ny = n[k + 2];
    const nz = n[k + 1];
    const nl = Math.hypot(nx, ny, nz) || 1;
    result[o + 3] = nx / nl;
    result[o + 4] = ny / nl;
    result[o + 5] = nz / nl;
    result[o + 6] = c[k];
    result[o + 7] = c[k + 1];
    result[o + 8] = c[k + 2];
  }
  return { data: result, vertices: idx.length };
}

export function buildCarryRig(cargo: CarryCargo, _detail: Detail = 1, filled = true): CarryRig {
  if (cargo === "water") {
    return bakeToFigure(filled ? CARRY_WATER_FULL_DATA : CARRY_WATER_EMPTY_DATA, WATER_BASE_Y);
  }
  if (cargo === "saplings") {
    return buildSaplingsRig();
  }
  const entry = CARRY_LAYOUT[cargo];
  return bakeToFigure(entry.data, entry.baseY);
}

export function writeCarryCargo(
  rig: CarryRig,
  torso: Affine,
  scale: number,
  origin: Vec3,
  out: Float32Array,
  at: number,
): number {
  const { m, t } = torso;
  const d = rig.data;
  let o = at;
  for (let i = 0; i < d.length; i += 9) {
    const x = d[i], y = d[i + 1], z = d[i + 2];
    out[o] = scale * (m[0] * x + m[1] * y + m[2] * z + t[0]) + origin[0];
    out[o + 1] = scale * (m[3] * x + m[4] * y + m[5] * z + t[1]) + origin[1];
    out[o + 2] = scale * (m[6] * x + m[7] * y + m[8] * z + t[2]) + origin[2];
    const nx = d[i + 3], ny = d[i + 4], nz = d[i + 5];
    out[o + 3] = m[0] * nx + m[1] * ny + m[2] * nz;
    out[o + 4] = m[3] * nx + m[4] * ny + m[5] * nz;
    out[o + 5] = m[6] * nx + m[7] * ny + m[8] * nz;
    out[o + 6] = d[i + 6];
    out[o + 7] = d[i + 7];
    out[o + 8] = d[i + 8];
    o += 9;
  }
  return o;
}
