import { buildWildFoodModel } from "./wildFoodModels";
import type { WildFood } from "../sim/forage";
import { buildFishingModel, type FishingModelVariant } from "./fishingModels";
import { buildForestryModel } from "./forestryModels";
import type { Ground } from "./groundSeat";
import type { Model } from "./modelGeometry";

/** Dispatches a field-patch 3D model build by `<kind>:<variant>` key. */
export function buildFieldPatchModel(
  cx: number,
  cy: number,
  r: number,
  kind: string,
  seed: number,
  ground: Ground | null,
): Model {
  if (kind.startsWith("wild:")) return buildWildFoodModel(cx, cy, kind.slice(5) as WildFood, seed, ground);
  if (kind.startsWith("fishing:")) {
    const variant = kind.slice("fishing:".length) as FishingModelVariant;
    return buildFishingModel(cx, cy, r, variant, seed, ground);
  }
  if (kind === "forestry:burned") return buildForestryModel(cx, cy, r, "burned", seed, ground);
  if (kind === "forestry:sapling" || kind === "sapling") {
    return buildForestryModel(cx, cy, r, "sapling", seed, ground);
  }
  return buildForestryModel(cx, cy, r, "felled", seed, ground);
}
