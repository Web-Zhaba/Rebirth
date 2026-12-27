import { describe, expect, it } from "vitest";
import { CULTURE_IDS } from "./cultureCatalog";
import { DEFAULT_FLAG, type FlagDesign } from "./heraldry";
import { createResourceGame, independentSavePolicy, packResourceGame, restoreResourceGame } from "./resourceRuntime";
import { parseSaveV5 } from "./saveV5";
import { covers } from "./services";
import { buildStarterPlan } from "./starterSettlement";
import { startWeather } from "./weather";
import { CANON_VERSION } from "./worldTypes";

const now = 1800000000000;
const point = [37.9, 59.13] as const;
const dry = { lngLat: point, dry: true, buildable: true };
const customFlag: FlagDesign = {
  pattern: "cross",
  field: "#2d4c5c",
  division: "#e5d3a8",
  layers: [{ symbol: "sun", color: "#c07a22", x: 75, y: 50, size: 42 }],
};

describe("starter settlement founding", () => {
  it("builds a deterministic starter road, well and three styled houses", () => {
    const plan = buildStarterPlan("culture.veche", point, { biomeKey: "taiga", elevationM: 120 });
    expect(Object.keys(plan.roads.edges)).toHaveLength(1);
    expect(plan.buildings).toHaveLength(4);
    const houses = plan.buildings.filter((b) => b.building.zone === "res");
    const wells = plan.buildings.filter((b) => b.building.zone === "placed");
    expect(houses).toHaveLength(3);
    expect(wells).toHaveLength(1);
    for (const item of plan.buildings) {
      expect(item.building.state).toBe("active");
      expect(item.building.paid).toBe(true);
      expect(item.building.styleId).toBeTruthy();
      expect(item.style?.cultureId).toBe("culture.veche");
    }
  });

  it("seeds starter structures, houses three founding families, keeps custom flag and round-trips SaveV5 for all 19 styles", () => {
    const weather = startWeather({ lat: point[1], lng: point[0], elev: 120, biome: "broadleaf", seed: 42, phase: 0 }, 0);
    for (const cultureId of CULTURE_IDS) {
      const created = createResourceGame(
        {
          name: "Новый Город",
          lngLat: point,
          cultureId,
          canonVersion: CANON_VERSION,
          clientNonce: `starter.${cultureId}`,
          flag: customFlag,
          starter: true,
        },
        now,
        dry,
        weather,
      );
      expect(created.ok, cultureId).toBe(true);
      if (!created.ok) continue;
      const { runtime } = created;
      expect(runtime.city.flag).toEqual(customFlag);
      const buildings = Object.values(runtime.home.buildings);
      expect(buildings).toHaveLength(4);
      expect(Object.keys(runtime.home.roads.edges)).toHaveLength(1);
      const housed = Object.values(runtime.home.households).filter((h) => h.home !== null);
      expect(housed).toHaveLength(3);
      for (const b of buildings) {
        if (b.zone === "res") expect(covers(runtime.home.coverage[b.id], "well")).toBe(true);
      }
      const raw = JSON.parse(JSON.stringify(packResourceGame(runtime)));
      expect(parseSaveV5(raw, independentSavePolicy)).not.toBeNull();
      const restored = restoreResourceGame(raw, now + 1000);
      expect(restored).not.toBeNull();
      expect(restored?.city.flag).toEqual(customFlag);
      expect(Object.keys(restored?.home.buildings ?? {})).toHaveLength(4);
    }
  });

  it("rejects an invalid flag on FoundRequest", () => {
    const created = createResourceGame(
      {
        name: "Bad Flag",
        lngLat: point,
        cultureId: "culture.veche",
        canonVersion: CANON_VERSION,
        clientNonce: "bad.flag",
        flag: { ...DEFAULT_FLAG, field: "not-a-hex" },
        starter: true,
      },
      now,
      dry,
    );
    expect(created).toEqual({ ok: false, reason: "bad-request" });
  });
});
