import { describe, expect, it } from "vitest";
import { formatCount, formatDistanceKm, formatDistanceM, formatMultiplier, formatPercent, isSettingsTab, SETTINGS_TABS } from "./settingsModel";

describe("settingsModel", () => {
  it("defines the three category tabs", () => {
    expect(SETTINGS_TABS).toEqual(["general", "graphics", "audio"]);
    expect(isSettingsTab("general")).toBe(true);
    expect(isSettingsTab("graphics")).toBe(true);
    expect(isSettingsTab("audio")).toBe(true);
    expect(isSettingsTab("other")).toBe(false);
    expect(isSettingsTab(null)).toBe(false);
  });

  it("formats values for sliders", () => {
    expect(formatDistanceKm(60_000)).toMatch(/^60\s/);
    expect(formatDistanceKm(5_500)).toMatch(/^5\.5\s/);
    expect(formatDistanceM(420)).toMatch(/^420\s/);
    expect(formatPercent(0.7)).toBe("70%");
    expect(formatMultiplier(1)).toBe("1×");
    expect(formatMultiplier(1.5)).toBe("1.5×");
    expect(formatCount(180_000)).toContain("180");
  });
});
