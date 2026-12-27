import { allowsRecipe, BUILDINGS } from "../sim/buildings";
import { RECIPE_CATALOG } from "../sim/resourceRecipes";
import type { Building } from "../sim/types";

/** Group alternatives by workplace. Mixed harvests and dedicated fibre use the same controls. */
export function itemSources(item: string, era: number) {
  const recipes = RECIPE_CATALOG.filter(r => r.era <= era && r.outputs.some(o => o.itemId === item));
  return Object.values(BUILDINGS).flatMap(b => {
    const orders = recipes.filter(r => allowsRecipe(b.id, r.id));
    if (!orders.length) return [];
    return [{ template: b.id, name: b.name, orders }];
  });
}

export function producerSite(template: string, sites: readonly Pick<Building, "template" | "state" | "id" | "lot">[]) {
  const matches = sites.filter(b => b.template === template);
  return matches.find(b => b.state === "active") ?? matches[0];
}
