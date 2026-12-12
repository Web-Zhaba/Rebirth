import { BIOMES, biomeId } from "../../world/biomeCatalog";
import { biomeStencil, type BiomeMap } from "../../world/biomes";
import { tileToLngLat } from "../geo/mercator";
import { SCATTER_ZOOM } from "./forestTiles";
import { DETAIL_KINDS } from "../../world/forestMix";
import { forestProfile, SPECIES, TREE_HEIGHT } from "../../world/trees";

// Each job points into the same immutable list. Adding a species or a longer mix changes data only.
const choices: number[] = [];
const maxShare = SPECIES.map(() => 0);
const profiles = BIOMES.map(({ key }) => {
  const profile = forestProfile(key);
  const start = choices.length / 3;
  let previous = 0;
  for (const { kind, upto } of profile.choices) {
    choices.push(upto, kind, TREE_HEIGHT[SPECIES[kind]]);
    maxShare[kind] = Math.max(maxShare[kind], upto - previous);
    previous = upto;
  }
  return { start, count: profile.choices.length, density: profile.density, openDensity: profile.openDensity, kinds: profile.choices.map(({ kind }) => kind) };
});

export const forestChoices = Float32Array.from(choices);
const fallbackId = biomeId("broadleaf");
export const gpuProfiles = [profiles[fallbackId - 1], ...profiles];
const uniformForest = gpuProfiles.map((profile, id) => ({
  density: profile.density, openDensity: profile.openDensity, kinds: profile.kinds,
  id, corners: null as Uint32Array | null,
}));

// The four corners use the same warped raster samples as the ground. Inside the tile the GPU
// interpolates their probabilities, so adjacent jobs agree at every point on their shared edge.
export function tileForest(map: BiomeMap | null, x: number, y: number) {
  if (!map) return uniformForest[fallbackId];
  const corners = new Uint32Array(8);
  const kinds = new Set<number>();
  let density = 0, openDensity = 0;
  let firstId: number | undefined;
  let uniform = true;
  for (let k = 0; k < 4; k++) {
    const { lng, lat } = tileToLngLat(SCATTER_ZOOM, x, y, k % 2, k >> 1);
    const { ids, u, v } = biomeStencil(map, lng, lat);
    corners[k + 4] = Math.round(u * 65535) | (Math.round(v * 65535) << 16);
    for (let i = 0; i < 4; i++) {
      const id = ids[i];
      corners[k] |= id << (8 * i);
      firstId ??= id;
      if (id !== firstId) uniform = false;
      const p = gpuProfiles[id];
      const weight = (i % 2 ? u : 1 - u) * (i >= 2 ? v : 1 - v) / 4;
      density += weight * p.density;
      openDensity += weight * p.openDensity;
      for (const kind of p.kinds) kinds.add(kind);
    }
  }
  return uniform ? uniformForest[firstId!] : { density, openDensity, kinds: [...kinds], id: 0, corners };
}

// Allow for the largest share of a species in any region and random variation around the budget.
export function forestSlotCaps(trees: number, details: number): number[] {
  const capacity = (expected: number) => Math.max(4096, Math.ceil(expected * 1.1 / 4096) * 4096);
  return [
    ...maxShare.flatMap((share) => [capacity(24576 * share), capacity(trees * share)]),
    ...DETAIL_KINDS.flatMap(() => [12288, capacity(details)]),
  ];
}
