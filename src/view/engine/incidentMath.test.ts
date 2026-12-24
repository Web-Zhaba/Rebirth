import { describe, expect, it } from "vitest";
import { flashAt, freshStrike, treeAt } from "./incidentMath";
import { SPECIES } from "../../world/trees";

describe("local lightning", () => {
  it("shows a recent live strike once, including a skipped intermediate snapshot", () => {
    expect(freshStrike(90, 100, 100)).toBe(true);
    expect(freshStrike(90, 110, 100)).toBe(true);
    expect(freshStrike(100, 110, 100)).toBe(false);
    expect(freshStrike(100, 100, 100)).toBe(false);
    expect(freshStrike(90, 100, 110)).toBe(false);
  });

  it("suppresses replay after loading, time reversal or a long catch-up", () => {
    expect(freshStrike(null, 100, 100)).toBe(false);
    expect(freshStrike(110, 100, 100)).toBe(false);
    expect(freshStrike(90, 150, 100)).toBe(false);
  });

  it("has a weaker second pulse and expires", () => {
    expect(flashAt(-1)).toBe(0);
    expect(flashAt(0)).toBe(1);
    expect(flashAt(0.15)).toBeLessThan(1);
    expect(flashAt(0.15)).toBeGreaterThan(flashAt(0.14));
    expect(flashAt(0.54)).toBe(0);
  });

  it("pins a stable tree of a species found in the local biome", () => {
    const tree = treeAt("savanna", 15, 70);
    expect(treeAt("savanna", 15, 70)).toEqual(tree);
    expect(["acacia", "palm", "broadleaf"]).toContain(SPECIES[tree.kind]);
    expect(tree.height).toBeGreaterThan(0);
  });
});
