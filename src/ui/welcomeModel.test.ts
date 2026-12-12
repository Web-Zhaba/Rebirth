import { describe, expect, it } from "vitest";
import { parseWelcomeSeen, shouldShowWelcome, WELCOME_CARDS, welcomeCopy } from "./welcomeModel";

describe("parseWelcomeSeen", () => {
  it("parses valid values and defaults to false", () => {
    expect(parseWelcomeSeen(null)).toBe(false);
    expect(parseWelcomeSeen("unknown")).toBe(false);
    expect(parseWelcomeSeen("0")).toBe(false);
    expect(parseWelcomeSeen("1")).toBe(true);
  });
});

describe("shouldShowWelcome", () => {
  it("shows automatically only on first launch before founding without load failure", () => {
    expect(shouldShowWelcome({ loaded: true, hasCity: false, hasLoadFailure: false, seen: false, manualOpen: false })).toBe(true);
    expect(shouldShowWelcome({ loaded: false, hasCity: false, hasLoadFailure: false, seen: false, manualOpen: false })).toBe(false);
    expect(shouldShowWelcome({ loaded: true, hasCity: false, hasLoadFailure: true, seen: false, manualOpen: false })).toBe(false);
    expect(shouldShowWelcome({ loaded: true, hasCity: true, hasLoadFailure: false, seen: false, manualOpen: false })).toBe(false);
    expect(shouldShowWelcome({ loaded: true, hasCity: false, hasLoadFailure: false, seen: true, manualOpen: false })).toBe(false);
  });

  it("shows when opened manually regardless of city or seen state", () => {
    expect(shouldShowWelcome({ loaded: true, hasCity: true, hasLoadFailure: false, seen: true, manualOpen: true })).toBe(true);
    expect(shouldShowWelcome({ loaded: true, hasCity: false, hasLoadFailure: false, seen: true, manualOpen: true })).toBe(true);
  });
});

describe("welcome content", () => {
  it("defines 4 unique cards with titles, descriptions and image alt texts", () => {
    expect(WELCOME_CARDS).toHaveLength(4);
    expect(new Set(WELCOME_CARDS.map((c) => c.id)).size).toBe(4);
    for (const card of WELCOME_CARDS) {
      expect(card.title.trim().length).toBeGreaterThan(0);
      expect(card.body.trim().length).toBeGreaterThan(0);
      expect(card.imageAlt.trim().length).toBeGreaterThan(0);
    }
  });

  it("adapts title and action label depending on whether a city is active", () => {
    const preFound = welcomeCopy(false);
    const inTown = welcomeCopy(true);
    expect(preFound.title).not.toBe(inTown.title);
    expect(preFound.actionLabel).not.toBe(inTown.actionLabel);
    expect(preFound.lead.length).toBeGreaterThan(0);
    expect(preFound.footNote.length).toBeGreaterThan(0);
  });
});
