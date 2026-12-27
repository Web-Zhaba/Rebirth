import { describe, expect, it } from "vitest";
import { planCanonicalLocal, type LocalSurveyInputs } from "./canonLocalSurvey";
import { moneySupply } from "./marketDomain";
import { aggregatePorts, canonicalHubs } from "./marketRuntime";
import { startNeighborEconomy } from "./neighborEconomy";
import { advanceNeighborLocal, buildNeighborLocal } from "./neighborLocal";
import { surveyStreets } from "./neighborDistrict";
import type { Neighbor, Region } from "./region";
import { regionView } from "./regionView";
import {
  acceptResourceSurvey,
  advanceResourceTo,
  createLegacyResourceGame,
  initialResourceWorld,
  packResourceGame,
  resourceGameView,
  resourceSavePolicy,
  restoreResourceGame,
} from "./resourceRuntime";
import { parseSaveV5 } from "./saveV5";
import { factionForNumber } from "./worldCanon";
import { advanceWorldDay } from "./worldEconomy";
import { validateMarketWorld } from "./worldMarketValidation";
import { foundingPreview } from "./worldSeed";
import { CANON_VERSION, type FoundRequest, type LngLat } from "./worldTypes";

const NOW = 1800000000000;

function seedV4Neighbor(population = 32): Neighbor {
  const n: Neighbor = {
    id: "dev-village",
    lat: 56,
    lng: 42,
    name: ["Развитие", "Development"],
    form: "republic",
    population,
  };
  n.economy = startNeighborEconomy(n, "timber");
  return n;
}

describe("realistic AI settlement development and life", () => {
  it("develops a V5 promoted local AI settlement across weeks with research, construction, road frontier, life and valid SaveV5", async () => {
    const base = initialResourceWorld(false);
    const candidate = Object.values(base.settlements).find((n) => n.id === "community.masonry.01")!;
    expect(candidate).toBeDefined();
    expect(candidate.population).toBeLessThanOrEqual(90);

    const point: LngLat = [candidate.lngLat[0] - 0.06, candidate.lngLat[1]];
    const faction = Array.from({ length: 19 }, (_, i) => factionForNumber(i + 1)!).find(
      (id) => foundingPreview(base, id, point).allowed,
    )!;
    const req: FoundRequest = {
      canonVersion: CANON_VERSION,
      name: "Neighbor Dev QA",
      lngLat: point,
      factionId: faction,
      clientNonce: "neighbor.dev.v5",
    };
    const created = createLegacyResourceGame(req, NOW, { lngLat: point, dry: true, buildable: true });
    if (!created.ok) throw new Error(created.reason);

    let rt = created.runtime;
    const supply0 = moneySupply(rt.world.money);
    const marker = rt.region!.neighbors.find((n) => n.id === candidate.id)!;
    expect(marker).toBeDefined();

    const drySurvey: LocalSurveyInputs = {
      sample: async () => ({ land: "forest", slope: 0, elevation: 140 }),
      environment: {
        weather: { lng: marker.lng, lat: marker.lat, elev: 140, biome: "broadleaf", seed: 42, phase: 0 },
        gameMinutes: rt.home.gameMinutes,
      },
    };
    const planned = await planCanonicalLocal(marker, rt.world.settlements[candidate.id], drySurvey);
    expect(planned).toBeDefined();
    const frontier = await surveyStreets(marker, planned!, drySurvey.sample);

    const promoSurvey: Region = {
      ...rt.region!,
      neighbors: rt.region!.neighbors.map((n) =>
        n.id === candidate.id ? { ...n, local: planned, ...(frontier.plan ? { expansion: frontier.plan } : {}) } : n,
      ),
    };
    rt = acceptResourceSurvey(rt, promoSurvey);
    expect(rt.details[candidate.id]).toBeDefined();

    const before = rt.details[candidate.id].town;
    const beforeBuildings = Object.keys(before.buildings).length;
    const beforeTechs = before.progress.techs.length;

    // Advance 45 game days (1 real minute = 1 game day at offline speed 1).
    let sawActiveBuild = false;
    let sawBuilderLife = false;
    for (let day = 0; day < 45; day++) {
      rt = advanceResourceTo(rt, rt.home.realTime + 24 * 60 * 1000, { speed: 1, offline: true });
      const cur = rt.details[candidate.id].town;
      if (Object.values(cur.buildings).some((b) => b.state === "building")) {
        sawActiveBuild = true;
        const view = resourceGameView(rt);
        const reg = regionView(view.sim.region!, view.sim.gameMinutes);
        const scene = reg.neighbors.find((n) => n.id === candidate.id)?.scene;
        if (scene?.life?.rests.some((r) => r.work?.build)) sawBuilderLife = true;
      }
    }

    const after = rt.details[candidate.id].town;
    const afterBuildings = Object.keys(after.buildings).length;
    const researched = after.progress.techs.length > beforeTechs || (after.progress.research.active?.done ?? 0) > 0;
    expect(researched).toBe(true);
    expect(afterBuildings).toBeGreaterThan(beforeBuildings);
    expect(sawActiveBuild).toBe(true);
    expect(sawBuilderLife).toBe(true);

    // Region view exposes live daily trips, rests and window lights for the promoted AI settlement.
    const view = resourceGameView(rt);
    const rv = regionView(view.sim.region!, view.sim.gameMinutes);
    const scene = rv.neighbors.find((n) => n.id === candidate.id)?.scene;
    expect(scene?.life).toBeDefined();
    expect(scene!.life!.trips.length).toBeGreaterThan(0);
    expect(scene!.life!.rests.length).toBeGreaterThan(0);
    expect(scene!.life!.lights.length).toBeGreaterThan(0);

    // Physical & save invariants remain strictly conserved.
    expect(moneySupply(rt.world.money)).toBe(supply0);
    expect(validateMarketWorld(rt.world as unknown as Record<string, unknown>)).toBe(true);
    const packed = JSON.parse(JSON.stringify(packResourceGame(rt)));
    expect(parseSaveV5(packed, resourceSavePolicy)).not.toBeNull();
    expect(restoreResourceGame(packed, rt.home.realTime + 1000)).not.toBeNull();
  }, 30000);

  it("develops a V4 local AI settlement with diverse buildings, multiple techs, active builders and lit scene life", async () => {
    const n = seedV4Neighbor(34);
    const local = await buildNeighborLocal(n, async () => ({ land: "forest", slope: 0, elevation: 200 }));
    expect(local).toBeDefined();

    let s = local!;
    const initialCount = Object.keys(s.buildings).length;
    const initialTechs = s.progress.techs.length;
    let sawActiveBuild = false;
    let sawBuilderRest = false;

    for (let day = 0; day < 55; day++) {
      s = advanceNeighborLocal(s);
      if (Object.values(s.buildings).some((b) => b.state === "building")) {
        sawActiveBuild = true;
        const rv = regionView({ neighbors: [{ ...n, local: s }] }, s.gameMinutes);
        const scene = rv.neighbors[0].scene!;
        if (scene.life?.rests.some((r) => r.work?.build)) sawBuilderRest = true;
      }
    }

    const templates = new Set(Object.values(s.buildings).map((b) => b.template));
    expect(Object.keys(s.buildings).length).toBeGreaterThan(initialCount + 1);
    expect(s.progress.techs.length).toBeGreaterThanOrEqual(initialTechs + 2);
    expect(templates.has("sawpit")).toBe(true);
    expect(sawActiveBuild).toBe(true);
    expect(sawBuilderRest).toBe(true);

    const rv = regionView({ neighbors: [{ ...n, local: s }] }, s.gameMinutes);
    const scene = rv.neighbors[0].scene!;
    expect(scene.life!.trips.length).toBeGreaterThan(0);
    expect(scene.life!.lights.length).toBeGreaterThan(0);
    expect(scene.life!.lights.some((l) => l.kind === "house")).toBe(true);
  }, 20000);

  it("grows prosperous aggregate AI settlements from real timber, scales assets, advances eras, shrinks under famine, and stays deterministic", () => {
    const startCharteredWorld = () => {
      const base = initialResourceWorld(false);
      const point: LngLat = [6.7, 51.15];
      const faction = Array.from({ length: 19 }, (_, i) => factionForNumber(i + 1)!).find(
        (id) => foundingPreview(base, id, point).allowed,
      )!;
      const created = createLegacyResourceGame(
        { canonVersion: CANON_VERSION, name: "Agg QA", lngLat: point, factionId: faction, clientNonce: "agg.dev.qa" },
        NOW,
        { lngLat: point, dry: true, buildable: true },
      );
      if (!created.ok) throw new Error(created.reason);
      return created.runtime.world;
    };

    const runWorld = (days: number) => {
      let w = startCharteredWorld();
      const supply0 = moneySupply(w.money);
      for (let day = 1; day <= days; day++) {
        const season = (Math.floor(((day - 1) % 360) / 90) as 0 | 1 | 2 | 3);
        const res = advanceWorldDay(
          { world: w, locals: {}, ports: aggregatePorts(w), route: () => undefined },
          { day, season, hubs: canonicalHubs(w, {}, [], season), updateCells: (world) => world },
        );
        w = res.world;
      }
      expect(moneySupply(w.money)).toBe(supply0);
      expect(validateMarketWorld(w as unknown as Record<string, unknown>)).toBe(true);
      return w;
    };

    const initial = startCharteredWorld();
    const w1 = runWorld(44);
    const w2 = runWorld(44);
    expect(w1.settlements).toEqual(w2.settlements);
    expect(w1.market.assets).toEqual(w2.market.assets);

    const grown = Object.values(w1.settlements).filter(
      (n) => n.mode === "aggregate" && n.population > initial.settlements[n.id].population,
    );
    expect(grown.length).toBeGreaterThan(5);
    const assetScaled = grown.some(
      (n) =>
        (w1.market.assets[n.id]?.plots ?? 0) > (initial.market.assets[n.id]?.plots ?? 0) ||
        (w1.market.assets[n.id]?.fieldCrew ?? 0) > (initial.market.assets[n.id]?.fieldCrew ?? 0),
    );
    expect(assetScaled).toBe(true);

    // Era progression & famine shrinkage on isolated aggregate settlements.
    const probeWorld = startCharteredWorld();
    const boomId = Object.keys(probeWorld.settlements).find((id) => probeWorld.settlements[id].mode === "aggregate")!;
    const starveId = Object.keys(probeWorld.settlements).find((id) => id !== boomId && probeWorld.settlements[id].mode === "aggregate")!;
    const boomBase = probeWorld.settlements[boomId];
    const starveBase = probeWorld.settlements[starveId];
    if (boomBase.mode !== "aggregate" || starveBase.mode !== "aggregate") throw new Error("Expected aggregate settlements");

    let testW = {
      ...probeWorld,
      settlements: {
        ...probeWorld.settlements,
        [boomId]: {
          ...boomBase,
          eraId: 1 as const,
          population: 460,
          batches: [
            { itemId: "food.grain", q: 10_000_000, state: "fresh" as const },
            { itemId: "raw.logs", q: 500_000 },
          ],
        },
        [starveId]: {
          ...starveBase,
          population: 220,
          batches: [],
          inventory: {
            version: 2 as const,
            pages: { "0": { "150": { version: 2 as const, entries: [{ itemId: "gear.clothing.simple", q: 1, state: "used" as const }] } } },
          },
        },
      },
      market: {
        ...probeWorld.market,
        assets: {
          ...probeWorld.market.assets,
          [starveId]: { plots: 0, fieldCrew: 0, joiners: 0, carts: 1 },
        },
      },
    };

    for (let day = 1; day <= 24; day++) {
      const hubs = canonicalHubs(testW, {}, [], 1);
      const res = advanceWorldDay(
        { world: testW, locals: {}, ports: aggregatePorts(testW), route: () => undefined },
        { day, season: 1, hubs: { ...hubs, [starveId]: { ...hubs[starveId], works: [] } }, updateCells: (world) => world },
      );
      testW = res.world;
    }

    expect(testW.settlements[boomId].population).toBeGreaterThan(460);
    expect(testW.settlements[boomId].eraId).toBe(2);
    expect(testW.settlements[starveId].population).toBeLessThan(220);
    expect(testW.settlements[starveId].population).toBeGreaterThanOrEqual(150); // respects ordinalInventory minOrdinalPop
    expect(validateMarketWorld(testW as unknown as Record<string, unknown>)).toBe(true);
  }, 20000);
});
