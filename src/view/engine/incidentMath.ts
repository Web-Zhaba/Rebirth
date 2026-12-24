import { unit } from "../../map/life";
import type { BiomeKey } from "../../world/biomeCatalog";
import { forestProfile, SPECIES, TREE_HEIGHT } from "../../world/trees";

// A live edge only. The first snapshot after a load or a long catch-up can contain
// a burning tree and the last strike. Restore the tree without repeating the flash.
export function freshStrike(previousMinute: number | null, minute: number, at: number): boolean {
  return previousMinute !== null && previousMinute < at && at <= minute && minute - previousMinute <= 20;
}

// A brief leader and a weaker return stroke (seconds of presentation time).
export function flashAt(age: number): number {
  if (age < 0 || age > 0.53) return 0;
  return Math.max(Math.exp(-age * 15), age >= 0.15 ? 0.74 * Math.exp(-(age - 0.15) * 11) : 0);
}

// Use the same sub-cell anchor from the first bolt to the last charred stump.
export function standAnchor(x: number, y: number): [number, number] {
  return [x + (unit(x, y) - 0.5) * 4.6, y + (unit(x, y + 71) - 0.5) * 4.6];
}

export function treeAt(biome: BiomeKey | undefined, x: number, y: number) {
  const sample = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
  const pick = sample - Math.floor(sample);
  const kind = forestProfile(biome ?? "broadleaf").choices.find((c) => pick < c.upto)?.kind ?? SPECIES.indexOf("broadleaf");
  return { kind, variation: pick, height: TREE_HEIGHT[SPECIES[kind]] * 1.15 };
}
