import { describe, expect, it } from "vitest";
import { CULTURE_IDS } from "../sim/cultureCatalog";
import { isFlagDesign } from "../sim/heraldry";
import {
  canFoundOn,
  defaultCultureFor,
  foundBlockReason,
  NAME_CHOICES,
  randomFlag,
  SETTLEMENT_NAMES,
  siteNotes,
  stepCultureId,
  suggestNames,
} from "./foundModel";

it("requires a name and a survey confirming dry land before founding", () => {
  expect(canFoundOn("Речной", null)).toBe(false);
  expect(canFoundOn("Речной", "water")).toBe(false);
  expect(canFoundOn("", "meadow")).toBe(false);
  expect(canFoundOn("Речной", "meadow")).toBe(true);
});

describe("suggestNames", () => {
  it("is deterministic and distinct", () => {
    const a = suggestNames(56.3, 44.0);
    expect(a).toEqual(suggestNames(56.3, 44.0));
    expect(a).toHaveLength(NAME_CHOICES);
    expect(new Set(a).size).toBe(NAME_CHOICES);
    for (const n of a) expect(SETTLEMENT_NAMES).toContain(n);
  });
  it("offers neutral descriptive names", () => {
    expect(SETTLEMENT_NAMES).toContain("Речной");
    for (const old of ["Заречье", "Починок", "Выселки", "Слобода"]) expect(SETTLEMENT_NAMES).not.toContain(old);
  });
  it("varies with the place", () => {
    const sets = new Set([suggestNames(56.3, 44.0)[0], suggestNames(55.1, 37.2)[0], suggestNames(59.9, 30.3)[0], suggestNames(51.5, 46.0)[0]]);
    expect(sets.size).toBeGreaterThan(1);
  });
});

describe("siteNotes", () => {
  it("is empty for a plain place", () => {
    expect(siteNotes({ forest: 0.3, water: 0, rock: 0 }, 2, false)).toEqual([]);
  });
  it("flags river, steep slope and forest", () => {
    expect(siteNotes({ forest: 0.7, water: 0, rock: 0 }, 12, true)).toHaveLength(3);
  });
});

describe("founding defaults, style stepping and flag generator", () => {
  it("picks valid architectural styles for any region and wraps cleanly when stepping", () => {
    for (const [lat, lng] of [[59, 38], [55, 10], [30, 31], [15, 105], [-15, -70], [45, -80]]) {
      expect(CULTURE_IDS).toContain(defaultCultureFor(lat, lng));
    }
    expect(stepCultureId(CULTURE_IDS[0], -1)).toBe(CULTURE_IDS[CULTURE_IDS.length - 1]);
    expect(stepCultureId(CULTURE_IDS[CULTURE_IDS.length - 1], 1)).toBe(CULTURE_IDS[0]);
  });

  it("generates valid heraldry flags deterministically", () => {
    for (const seed of [1, 7, 42, 999]) {
      const flag = randomFlag(seed);
      expect(isFlagDesign(flag)).toBe(true);
      expect(flag).toEqual(randomFlag(seed));
    }
  });

  it("explains every disabled state clearly", () => {
    expect(foundBlockReason({ hasName: false, hasStyle: true, isWater: false, checkingSite: false, deniedMessage: null, failedCheck: false })).toBeTruthy();
    expect(foundBlockReason({ hasName: true, hasStyle: true, isWater: false, checkingSite: false, deniedMessage: null, failedCheck: false })).toBe("");
    expect(foundBlockReason({ hasName: true, hasStyle: true, isWater: true, checkingSite: false, deniedMessage: null, failedCheck: false })).toContain("вод");
  });
});
