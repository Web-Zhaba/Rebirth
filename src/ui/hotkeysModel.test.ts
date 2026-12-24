import { describe, expect, it } from "vitest";
import { hasHotkey, hotkeySections, HOTKEY_SECTIONS } from "./hotkeysModel";

describe("hotkeys model", () => {
  it("documents screenshot mode", () => {
    expect(hasHotkey("F10")).toBe(true);
    expect(HOTKEY_SECTIONS.flatMap((s) => s.rows).find((r) => r.keys.includes("F10"))?.desc).toContain("HUD");
  });

  it("lists V only when first person is enabled in the dev session", () => {
    const listsV = (enabled: boolean) => hotkeySections(enabled).some((s) => s.rows.some((r) => r.keys.includes("V")));
    expect(listsV(false)).toBe(false);
    expect(listsV(true)).toBe(import.meta.env.DEV);
  });

  it("keeps the main navigation shortcuts documented", () => {
    expect(hasHotkey("N")).toBe(true);
    expect(hasHotkey("?")).toBe(true);
  });
});
