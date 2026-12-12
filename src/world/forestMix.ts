import type { DetailKind } from "./trees";
export { DETAIL_KINDS, type DetailKind } from "./trees";

// Vegetation over the land, shared by the renderers and the bake workers: which landcover
// classes carry trees or small details (bushes, reed clumps, boulders) and how densely, what the ruins' foundations
// add. Tree species and biome profiles live in trees.ts. The engine's cover pages store an 8-bit class id per texel and the
// scatter shader reads the shares from COVER_SHARES.

export const TREE_SPACING = 9; // m between candidate trees (treeScatter.ts SPACING)

export const DETAIL_SPACING: Record<DetailKind, number> = { bush: 5, reed: 2.5, boulder: 7 };

// Detail sizes (m, treeScatter.ts): the old layer sized per class; one canonical range per kind (the widest), so a
// class id alone pins a detail's look.
export const DETAIL_SIZE: Record<DetailKind, [number, number]> = { bush: [0.3, 2.4], reed: [0.6, 2.5], boulder: [0.15, 2.6] };

export interface CoverClass {
  key: string; // "class" or "class/subclass"
  tree: boolean; // wooded land, including forested wetlands
  open?: boolean; // supports the biome's open-ground shrubs
  bush: number; // share of bush cells
  reed: number;
  boulder: number;
}

// The old forest layer's MIXES as one table: the id a cover page stores (0 = no cover, ids 1..) and what grows there.
// `coverIdOf` matches "class/subclass" exactly, then the bare class (the "" fallback).
export const COVER_TABLE: readonly CoverClass[] = [
  { key: "wood", tree: true, bush: 0.04, reed: 0, boulder: 0 },
  { key: "grass/scrub", tree: false, open: true, bush: 0.5, reed: 0, boulder: 0.02 },
  { key: "grass/heath", tree: false, open: true, bush: 0.3, reed: 0, boulder: 0.04 },
  { key: "grass/fell", tree: false, open: true, bush: 0.08, reed: 0, boulder: 0.12 },
  { key: "grass/tundra", tree: false, open: true, bush: 0.1, reed: 0, boulder: 0.06 },
  { key: "grass/wet_meadow", tree: false, open: true, bush: 0.15, reed: 0.02, boulder: 0 },
  { key: "grass", tree: false, open: true, bush: 0.025, reed: 0, boulder: 0 },
  { key: "wetland/marsh", tree: false, bush: 0, reed: 0.7, boulder: 0 },
  { key: "wetland/reedbed", tree: false, bush: 0, reed: 0.85, boulder: 0 },
  { key: "wetland/saltmarsh", tree: false, bush: 0, reed: 0.4, boulder: 0 },
  { key: "wetland/swamp", tree: true, bush: 0.15, reed: 0.3, boulder: 0 },
  { key: "wetland/mangrove", tree: true, bush: 0.08, reed: 0.08, boulder: 0 },
  { key: "wetland/bog", tree: false, bush: 0.12, reed: 0.1, boulder: 0 },
  { key: "wetland", tree: false, bush: 0.05, reed: 0.4, boulder: 0 },
  { key: "rock/scree", tree: false, bush: 0, reed: 0, boulder: 0.5 },
  { key: "rock", tree: false, bush: 0, reed: 0, boulder: 0.35 },
  { key: "farmland", tree: false, bush: 0, reed: 0, boulder: 0 },
  { key: "unmapped", tree: false, open: true, bush: 0, reed: 0, boulder: 0 },
  { key: "sand", tree: false, bush: 0.02, reed: 0, boulder: 0.01 },
];

const BY_KEY = new Map(COVER_TABLE.map((c, i) => [c.key, i + 1]));

// The id a cover page paints for a landcover feature, 0 when nothing grows there.
export function coverIdOf(cls: string, sub: string): number {
  return BY_KEY.get(`${cls}/${sub}`) ?? BY_KEY.get(cls) ?? 0;
}

// Both the ground texture and the nearby grass cards use the same cover IDs.
export const GRASS_COVER_MASK = COVER_TABLE.reduce((mask, c, i) =>
  c.key === "grass" || c.key.startsWith("grass/") ? (mask | (1 << (i + 1))) >>> 0 : mask, 0);

export interface CoverShares {
  tree: boolean;
  bush: number;
  reed: number;
  boulder: number;
}

export function coverShares(id: number): CoverShares {
  const c = COVER_TABLE[id - 1];
  return c ? { tree: c.tree, bush: c.bush, reed: c.reed, boulder: c.boulder } : { tree: false, bush: 0, reed: 0, boulder: 0 };
}

type Share = { share: number; size: [number, number] };
export type DetailMix = Partial<Record<DetailKind, Share>>;

// The old scatter's share+size mix for a class (the old forest layer's), derived from the same table.
export function mixOfDetail(cls: string, sub: string): DetailMix | null {
  const id = coverIdOf(cls, sub);
  if (!id) return null;
  const s = coverShares(id);
  const out: DetailMix = {};
  if (s.bush) out.bush = { share: s.bush, size: DETAIL_SIZE.bush };
  if (s.reed) out.reed = { share: s.reed, size: DETAIL_SIZE.reed };
  if (s.boulder) out.boulder = { share: s.boulder, size: DETAIL_SIZE.boulder };
  return out;
}

// What the ruins' foundations add (the old forest layer's RUIN_MIX); the game mask paints this add id, the scatter adds the
// shares on top of the landcover's own.
export const RUIN_ADD_ID = 1;
export const RUIN_ADD: CoverShares = { tree: false, bush: 0.3, reed: 0, boulder: 0.35 };
