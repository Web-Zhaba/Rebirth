import type { BiomeKey } from "./biomeCatalog";

// Metres before the instance's seeded height variation. Registry order is the mesh and GPU kind order.
const SPECIES_HEIGHT = {
  conifer: 13, broadleaf: 10, birch: 11, pine: 15, larch: 14, willow: 10,
  cypress: 12, olive: 5, acacia: 8, kapok: 26, palm: 14, mangrove: 7,
  dwarfWillow: 1.4, brachystegia: 12, protea: 3.5, hemlock: 21, dwarfBirch: 1.1,
} as const;
export type TreeSpecies = keyof typeof SPECIES_HEIGHT;
export const SPECIES = Object.keys(SPECIES_HEIGHT) as TreeSpecies[];
export const DETAIL_KINDS = ["bush", "reed", "boulder"] as const;
export type DetailKind = typeof DETAIL_KINDS[number];
export type TreeKind = TreeSpecies | DetailKind;
export const TREE_KINDS: readonly TreeKind[] = [...SPECIES, ...DETAIL_KINDS];
export const TREE_HEIGHT: Record<TreeKind, number> = { ...SPECIES_HEIGHT, bush: 1.5, reed: 1.8, boulder: 1.2 };

export interface ForestProfile {
  density: number; // occupied share of eligible tree cells
  openDensity: number; // occupied share on open ground (low woody vegetation only)
  choices: readonly { kind: number; upto: number }[]; // cumulative probabilities for one uniform random sample
}

function mix(density: number, weights: Partial<Record<TreeSpecies, number>>, openDensity = 0): ForestProfile {
  const entries = Object.entries(weights);
  const total = entries.reduce((sum, [, weight]) => sum + weight, 0);
  let sum = 0;
  return { density, openDensity, choices: entries.map(([name, weight]) => ({
    kind: SPECIES.indexOf(name as TreeSpecies), upto: (sum += weight) / total,
  })) };
}

// Regional archetypes for the rewilded Earth. Density applies inside wooded landcover.
const FORESTS: Record<BiomeKey, ForestProfile> = {
  rainforest: mix(1, { kapok: 5, palm: 2, broadleaf: 3 }),
  dryForest: mix(0.76, { broadleaf: 5, acacia: 3, palm: 1 }),
  savanna: mix(0.32, { acacia: 7, palm: 1, broadleaf: 2 }),
  broadleaf: mix(1, { broadleaf: 6, birch: 2, pine: 1, willow: 1 }),
  conifer: mix(1, { pine: 4, conifer: 4, larch: 1, birch: 1 }),
  taiga: mix(0.9, { conifer: 4, larch: 3, pine: 2, birch: 1 }),
  steppe: mix(0.28, { broadleaf: 3, willow: 4, birch: 2 }),
  swamp: mix(0.55, { willow: 5, broadleaf: 3, birch: 1 }),
  mountainMeadow: mix(0.25, { pine: 3, conifer: 2, larch: 3, dwarfWillow: 2 }),
  tundra: mix(0.12, { dwarfWillow: 3, dwarfBirch: 2 }, 0.045),
  mediterranean: mix(0.64, { pine: 4, olive: 4, cypress: 2 }),
  desert: mix(0.14, { acacia: 6, palm: 4 }),
  mangrove: mix(0.94, { mangrove: 9, palm: 1 }),
  ice: mix(0, {}),
  tropicalConifer: mix(0.9, { pine: 7, broadleaf: 2, palm: 1 }),
  temperateRainforest: mix(1, { hemlock: 5, conifer: 3, broadleaf: 2 }),
  coldDesert: mix(0.06, { dwarfWillow: 3, willow: 1 }),
  floodedForest: mix(0.87, { broadleaf: 5, kapok: 2, palm: 3 }),
  miombo: mix(0.74, { brachystegia: 7, acacia: 2, broadleaf: 1 }),
  fynbos: mix(0.22, { protea: 8, broadleaf: 2 }),
};
export const forestProfile = (biome: BiomeKey): ForestProfile => FORESTS[biome];
