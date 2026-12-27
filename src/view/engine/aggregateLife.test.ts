import { describe, expect, it } from "vitest";
import type { WorkSpot } from "../../map/modelGeometry";
import { standAt } from "../../map/life";
import type { StyleSite } from "../../sim/cultureCatalog";
import type { WorldSceneMarker } from "../../sim/region";
import { CANON_NODES } from "../../sim/worldCanon";
import { computeAggregateLife } from "./aggregateLife";
import { aggregateConstructionState, aggregateTownLayout, aggregateWorkHours } from "./aggregateTown";

const site: StyleSite = { biomeKey: "broadleaf", localEarth: true, available: ["raw.logs", "raw.stone"] };
const baseNode = CANON_NODES.find((n) => n.population === 5200)!;
const villageMarker: WorldSceneMarker = {
  id: "community.regional.test",
  name: ["Посёлок", "Village"],
  lng: baseNode.lngLat[0],
  lat: baseNode.lngLat[1],
  population: 320,
  eraId: 2,
  cultureId: baseNode.cultureId,
  mode: "aggregate",
};
const cityMarker: WorldSceneMarker = {
  ...villageMarker,
  id: baseNode.id,
  population: 2800,
  eraId: 3,
};

describe("aggregate AI settlement construction and resident life", () => {
  it("tracks work hours strictly during 07:00-19:00 and pauses overnight", () => {
    // START_MINUTE_OF_DAY is 06:00 (360 min), so gameMinutes = 60 -> 07:00, 420 -> 13:00, 780 -> 19:00.
    expect(aggregateWorkHours(0)).toBe(0); // 06:00
    expect(aggregateWorkHours(60)).toBe(0); // 07:00
    expect(aggregateWorkHours(420)).toBe(6); // 13:00
    expect(aggregateWorkHours(780)).toBe(12); // 19:00
    expect(aggregateWorkHours(1080)).toBe(12); // 00:00 (overnight pause)
    expect(aggregateWorkHours(1440)).toBe(12); // next day 06:00
    expect(aggregateWorkHours(1500)).toBe(12); // next day 07:00
    expect(aggregateWorkHours(1560)).toBe(13); // next day 08:00
  });

  it("overlays live frontier house construction that advances by day, pauses at night, and scales with population", () => {
    const village = aggregateTownLayout(villageMarker, site, () => 100);
    const city = aggregateTownLayout(cityMarker, site, () => 100);

    const morning = aggregateConstructionState(village, villageMarker.id, villageMarker.population, 120); // 08:00
    const evening = aggregateConstructionState(village, villageMarker.id, villageMarker.population, 720); // 18:00
    const midnight = aggregateConstructionState(village, villageMarker.id, villageMarker.population, 1080); // 00:00
    const nextDawn = aggregateConstructionState(village, villageMarker.id, villageMarker.population, 1500); // next day 07:00

    expect(morning.active.length).toBeGreaterThanOrEqual(1);
    expect(morning.active.length).toBeLessThanOrEqual(3);
    for (const a of morning.active) {
      expect(a.progress).toBeGreaterThan(0);
      expect(a.progress).toBeLessThan(1);
      const item = morning.items[a.site.itemIndex];
      expect(item.progress).toBe(a.progress);
      expect(item.lamp).toBeUndefined();
    }
    // Completed houses retain full progress and warm house lamps.
    expect(morning.items.some((it) => it.style === "town" && it.progress === 1 && it.lamp === "house")).toBe(true);

    // Scaffolding changes during daylight work hours and stays frozen overnight.
    expect(evening.phaseKey).not.toBe(morning.phaseKey);
    expect(midnight.phaseKey).toBe(nextDawn.phaseKey);

    // Larger cities sustain more simultaneous frontier construction sites.
    const cityBuild = aggregateConstructionState(city, cityMarker.id, cityMarker.population, 180);
    expect(cityBuild.active.length).toBeGreaterThanOrEqual(morning.active.length);
    expect(cityBuild.active.length).toBeLessThanOrEqual(6);

    // Deterministic across calls.
    expect(aggregateConstructionState(village, villageMarker.id, villageMarker.population, 120)).toEqual(morning);
  });

  it("generates street-routed builders, workers, errands, tavern guests, and supply carts", () => {
    const layout = aggregateTownLayout(villageMarker, site, () => 100);
    const build = aggregateConstructionState(layout, villageMarker.id, villageMarker.population, 180);
    expect(build.active.length).toBeGreaterThan(0);

    // Provide authored workSpots on a workplace to verify outdoor artisan binding.
    const firstWork = layout.sites!.find((s) => !s.isHome)!;
    expect(firstWork).toBeDefined();
    const authoredSpot: WorkSpot = { at: [firstWork.center[0] + 1.5, firstWork.center[1] - 1.5], facing: 1.25, height: 101.5 };
    const workSpots = new Map<string | number, readonly WorkSpot[]>([[firstWork.id, [authoredSpot]]]);

    const life = computeAggregateLife(layout, villageMarker, build.active, workSpots);
    expect(life.trips.length).toBeGreaterThan(20);
    expect(life.rests.length).toBeGreaterThan(15);

    // Builders exist for active construction sites, carry materials, hammer during work hours, and haul midday timber.
    const builderRests = life.rests.filter((r) => r.work?.build);
    expect(builderRests.length).toBeGreaterThanOrEqual(2);
    const firstBuilder = builderRests[0];
    const builderWalks = life.trips.filter((t) => t.who === firstBuilder.who);
    expect(builderWalks.some((t) => t.purpose === "work")).toBe(true);
    expect(builderWalks.some((t) => t.purpose === "home")).toBe(true);
    expect(life.trips.some((t) => t.purpose === "work" && t.carry && (t.carryCargo === "logs" || t.carryCargo === "planks"))).toBe(true);
    // At 10:00 (600 min), builders stand and work at the construction site.
    const workingAt10 = builderRests.some((r) => {
      const walks = life.trips.filter((t) => t.who === r.who);
      const st = standAt(r, walks, 10 * 60);
      return !!st && st.working;
    });
    expect(workingAt10).toBe(true);

    // Authored workSpot binds exact position, facing and height.
    expect(
      life.rests.some(
        (r) =>
          r.work?.at?.[0] === authoredSpot.at[0] &&
          r.work?.at?.[1] === authoredSpot.at[1] &&
          r.work?.facing === authoredSpot.facing &&
          r.work?.height === authoredSpot.height,
      ),
    ).toBe(true);

    // Daytime errands (with carry cargo), carts, and deterministic repetition.
    expect(life.trips.some((t) => t.purpose === "errand" && t.midday)).toBe(true);
    expect(life.trips.some((t) => t.purpose === "errand" && t.carry)).toBe(true);
    expect(life.trips.some((t) => t.kind === "cart")).toBe(true);
    expect(computeAggregateLife(layout, villageMarker, build.active, workSpots)).toEqual(life);
  });
});
