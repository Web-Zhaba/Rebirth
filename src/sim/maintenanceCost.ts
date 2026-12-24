import { BUILDINGS, materialsOf, type Materials } from "./buildings";
import type { Building } from "./types";

export const REPAIR_GOODS = ["logs", "planks", "stone"] as const;

// Patch only the lost share; some of the structure is always salvageable.
export function maintenanceCost(b: Building, points = 100 - (b.durability ?? 100)): Materials | undefined {
  const materials = materialsOf(b);
  if (!materials || BUILDINGS[b.template]?.workSite || points <= 0) return undefined;
  const share = Math.min(points, 100) * 0.0045;
  return { logs: materials.logs * share, planks: materials.planks * share, stone: materials.stone * share };
}

export const rebuilding = (b: Building): boolean => b.state === "building" && b.durability !== undefined;
export const siteMaterials = (b: Building): Materials | undefined => rebuilding(b) ? maintenanceCost(b) : materialsOf(b);
