import { afterAll, describe, expect, it, vi } from "vitest";
vi.hoisted(() => {
  if (typeof globalThis.window === "undefined") {
    Object.defineProperty(globalThis, "window", { value: {}, configurable: true, writable: true });
  }
});
vi.mock("../../simClient", () => ({
  gameMinPerSec: () => 0,
  gameNow: () => 0,
  state: { peek: () => null },
}));
import {
  ARCH_STYLE_META,
  CULTURE_IDS,
  cultureSummary,
  geoCultureFor,
  styleFromId,
  type StyleSite,
} from "../../sim/cultureCatalog";
import type { Neighbor, WorldSceneMarker } from "../../sim/region";
import { emptyRoads } from "../../sim/roads";
import type { Building } from "../../sim/types";
import { CANON_NODES, INDEPENDENT_NODES } from "../../sim/worldCanon";
import { canonicalRegion, includeIndependentCommunities, makeWorld } from "../../sim/worldSeed";
import type { BiomeKey } from "../../world/biomeCatalog";
import { aggregateTownLayout } from "./aggregateTown";
import { neighborItems } from "./neighborTowns";

function fakeBuilding(overrides: Partial<Building> & { id: number; template: string }): Building {
  return {
    zone: overrides.template === "well" ? "placed" : "res",
    state: "active",
    done: 100,
    labor: 100,
    paid: true,
    level: 1,
    streak: 0,
    side: 1,
    height: 6,
    created: 0,
    lot: { w: 2, d: 2, cx: 0, cy: 0, angle: 0 },
    footprint: [
      [-4, -4],
      [4, -4],
      [4, 4],
      [-4, 4],
    ],
    ...overrides,
  };
}

function makeScene(buildings: Building[], withShelter = true): NonNullable<Neighbor["scene"]> {
  const byId: Record<number, Building> = {};
  for (const b of buildings) byId[b.id] = b;
  return {
    buildings: byId,
    roads: emptyRoads(),
    techs: [],
    activeTech: null,
    ...(withShelter
      ? {
          shelters: [
            { id: 1, kind: "tent" as const, x: 14, y: 0, angle: 0 },
          ],
        }
      : {}),
  };
}

const REGION_CASES: readonly [
  name: string,
  lngLat: readonly [number, number],
  expectedCulture: string,
  expectedArch: string,
  biomeKey: BiomeKey,
][] = [
  ["Moscow (Russia)", [37.6, 55.75], "culture.veche", "russian", "taiga"],
  ["Oslo (Scandinavia)", [10.7, 59.9], "culture.north", "nordic", "taiga"],
  ["Cologne (W. Europe)", [6.9, 50.9], "culture.masonry", "timberframe", "broadleaf"],
  ["Tokyo (Japan)", [139.7, 35.7], "culture.east_ports", "pagoda", "broadleaf"],
  ["Beijing (China)", [116.4, 39.9], "culture.jade", "pagoda", "broadleaf"],
  ["Phnom Penh (SE Asia)", [104.9, 11.6], "culture.mekong", "stilt", "rainforest"],
  ["Cairo (Egypt)", [31.2, 30.0], "culture.nile", "courtyard", "desert"],
  ["Tehran (Iran)", [51.4, 35.7], "culture.gardens", "courtyard", "desert"],
  ["Rabat (Maghreb)", [-6.8, 34.0], "culture.atlas", "courtyard", "desert"],
  ["Bamako (Sahel)", [-8.0, 12.6], "culture.niger", "sahel", "savanna"],
  ["Harare (Southern Africa)", [30.9, -20.1], "culture.hills", "rondavel", "savanna"],
  ["Cusco (Andes)", [-71.9, -13.5], "culture.solstice", "terrace", "mountainMeadow"],
  ["Mexico City (Mesoamerica)", [-99.1, 19.4], "culture.two_coasts", "terrace", "steppe"],
];

describe("AI settlement geographic style resolution", () => {
  it("updates russian / veche metadata to authentic wooden & stone palette", () => {
    expect(ARCH_STYLE_META.russian).toEqual({
      name: ["Русское зодчество", "Russian timber & stone"],
      summary: ["Сруб, повал, тёс и белокаменные палаты", "Log srub, flared eaves, plank roofs & white stone"],
      climate: "cold",
    });
    const summary = cultureSummary("culture.veche");
    expect(summary?.token).toMatchObject({
      arch: "russian",
      name: ["Русское зодчество", "Russian timber & stone"],
      wall: "#8c6d4d",
      roof: "#5c5a52",
      accent: "#c8b99e",
    });
    expect(summary?.token.name[0]).not.toMatch(/терем/i);
    expect(summary?.token.name[1]).not.toMatch(/terem/i);
  });

  it("maps real coordinates worldwide to valid canonical cultures via geoCultureFor", () => {
    for (const [label, lngLat, expectedCulture, expectedArch] of REGION_CASES) {
      const c = geoCultureFor(lngLat);
      expect(CULTURE_IDS, label).toContain(c);
      expect(c, label).toBe(expectedCulture);
      expect(cultureSummary(c)?.token.arch, label).toBe(expectedArch);
    }
    // Every canonical & independent city resolves to its own cultureId.
    for (const n of [...CANON_NODES, ...INDEPENDENT_NODES]) {
      expect(geoCultureFor(n.lngLat), n.id).toBe(n.cultureId);
    }
    // Border village in southern Spain belongs to Western Europe (masonry), not Maghreb (atlas).
    expect(geoCultureFor([-4.96, 37.06])).toBe("culture.masonry");
    // Outside-polygon coastal desert near Canary Islands picks nearest dry-hot culture (atlas).
    expect(geoCultureFor([-15, 29])).toBe("culture.atlas");
    // Longitude wraparound & invalid input fall back cleanly.
    expect(geoCultureFor([397.6, 55.75])).toBe("culture.veche");
    expect(CULTURE_IDS).toContain(geoCultureFor([NaN, 0]));
    expect(CULTURE_IDS).toContain(geoCultureFor([0, 75], "cold"));
  });

  it("resolves geographic styles for unstamped buildings and shelters in neighborItems across all 9 regions", () => {
    for (const [label, lngLat, expectedCulture, expectedArch, biomeKey] of REGION_CASES) {
      const scene = makeScene([
        fakeBuilding({ id: 1, template: "izba" }),
        fakeBuilding({ id: 2, template: "well" }),
      ]);
      // Omit cultureId intentionally so legacy V4-style scenes also resolve by geography.
      const items = neighborItems(scene, { lngLat, eraId: 2, biomeKey });
      const house = items.find((i) => i.id === 1);
      const well = items.find((i) => i.id === 2);
      const shelter = items.find((i) => i.id === "shelter:1");
      expect(styleFromId(house?.styleId)?.cultureId, label).toBe(expectedCulture);
      expect(styleFromId(house?.styleId)?.token.arch, label).toBe(expectedArch);
      expect(styleFromId(well?.styleId)?.token.arch, label).toBe(expectedArch);
      expect(styleFromId(shelter?.styleId)?.token.arch, label).toBe(expectedArch);
      expect(styleFromId(shelter?.styleId)?.role, label).toBe("shelter");
    }
  });

  it("preserves already-frozen styleId untouched on buildings and shelters", () => {
    const frozenHouse = "cs1/nile/local/dry-hot/1/dwelling/earth";
    const frozenShelter = "cs1/niger/local/dry-hot/2/shelter/timber";
    const scene = makeScene([
      fakeBuilding({ id: 1, template: "izba", styleId: frozenHouse, materialProfileId: "earth" }),
      fakeBuilding({ id: 2, template: "izba" }),
    ]);
    scene.shelters = [
      { id: 1, kind: "tent", x: 14, y: 0, angle: 0, styleId: frozenShelter, materialProfileId: "timber" },
      { id: 2, kind: "leanTo", x: 18, y: 0, angle: 0 },
    ];
    const items = neighborItems(scene, {
      cultureId: "culture.veche",
      eraId: 3,
      lngLat: [37.6, 55.75],
      biomeKey: "taiga",
    });
    expect(items.find((i) => i.id === 1)?.styleId).toBe(frozenHouse);
    expect(styleFromId(items.find((i) => i.id === 2)?.styleId)?.token.arch).toBe("russian");
    expect(items.find((i) => i.id === "shelter:1")?.styleId).toBe(frozenShelter);
    expect(styleFromId(items.find((i) => i.id === "shelter:2")?.styleId)?.token.arch).toBe("russian");
  });

  it("leaves unstamped items undefined when no fallback context is supplied", () => {
    const scene = makeScene([fakeBuilding({ id: 1, template: "izba" })]);
    const items = neighborItems(scene);
    expect(items.find((i) => i.id === 1)?.styleId).toBeUndefined();
    expect(items.find((i) => i.id === "shelter:1")?.styleId).toBeUndefined();
  });

  it("produces right arch styles in aggregateTownLayout and falls back on missing cultureId", () => {
    const site: StyleSite = { biomeKey: "broadleaf", localEarth: true, available: ["raw.logs", "raw.stone"] };
    for (const key of ["veche", "north", "masonry", "east_ports", "mekong", "nile", "niger", "hills", "solstice"]) {
      const c = CANON_NODES.find((n) => n.cultureId === `culture.${key}`)!;
      const marker: WorldSceneMarker = {
        id: c.id,
        name: [...c.name],
        lng: c.lngLat[0],
        lat: c.lngLat[1],
        population: 120,
        eraId: c.eraId,
        cultureId: c.cultureId,
        mode: "aggregate",
      };
      const plan = aggregateTownLayout(marker, site, () => 100);
      const towns = plan.items.filter((i) => i.style === "town");
      expect(towns.length, key).toBeGreaterThan(0);
      const expectedArch = cultureSummary(c.cultureId)?.token.arch;
      expect(towns.every((i) => styleFromId(i.styleId)?.token.arch === expectedArch), key).toBe(true);
    }
    const missingCulture: WorldSceneMarker = {
      id: "legacy.moscow",
      name: ["Москва", "Moscow"],
      lng: 37.6,
      lat: 55.75,
      population: 120,
      eraId: 2,
      cultureId: "",
      mode: "aggregate",
    };
    const fallbackPlan = aggregateTownLayout(missingCulture, site, () => 100);
    const fallbackTowns = fallbackPlan.items.filter((i) => i.style === "town");
    expect(fallbackTowns.length).toBeGreaterThan(0);
    expect(fallbackTowns.every((i) => styleFromId(i.styleId)?.token.arch === "russian")).toBe(true);
  });

  it("includes cultureId and eraId on canonicalRegion neighbors", () => {
    const w = includeIndependentCommunities(makeWorld());
    const p = CANON_NODES[0].lngLat;
    const region = canonicalRegion(w, { lng: p[0], lat: p[1] });
    expect(region.neighbors.length).toBeGreaterThan(0);
    for (const n of region.neighbors) {
      expect(n.cultureId).toBe(w.settlements[n.id].cultureId);
      expect(n.eraId).toBe(w.settlements[n.id].eraId);
    }
  });
});

// Vitest reuses workers (isolate:false); do not leak render fakes into another suite.
afterAll(() => {
  vi.doUnmock("../../simClient");
  vi.resetModules();
});
