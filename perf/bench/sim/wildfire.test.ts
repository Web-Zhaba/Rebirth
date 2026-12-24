// npx vitest run --config vitest.perf.config.ts perf/bench/sim/wildfire.test.ts
import { expect, it } from "vitest";
import { planBuckets } from "../../../src/sim/bucketCrew";
import { incidentStep, type FirePoint } from "../../../src/sim/incidents";
import { makeWildland, WILD_SIDE } from "../../../src/sim/wildland";
import { makeCity, median } from "./lib";

it("measures the incident step outside the town on a dry, windy woodland map", async () => {
  const city = await makeCity({ buildings: Number(process.env.SIM_B ?? 500), weather: true });
  const base = city.sim();
  const wildland = makeWildland(new Uint8Array(WILD_SIDE ** 2).fill(1));
  const gameMinutes = base.gameMinutes + 20;
  const s = { ...base, gameMinutes, wildland, weather: { ...base.weather, front: undefined,
    surface: 0, snowpack: 0, now: { temp: 30, wind: 14, cloud: 0.8, precip: 0, snow: false } } };
  expect(s.weather.site).toBeDefined();
  const points = Array.from({ length: 96 }, (_, j): FirePoint => ({
    x: -696 + 8 * Math.floor(j / 12), y: -696 + 8 * (j % 12), buildingId: 0, at: gameMinutes - 20, phase: "burning", intensity: 0.65,
  }));
  const counts = city.counts();
  console.log(counts.buildings, "buildings,", counts.edges, "edges");
  for (const n of [0, 1, 8, 80, 96]) {
    const fire = n ? { ...points[0], direction: 0, neighbors: points.slice(1, n) } : undefined;
    const fieldPatches = Array.from({ length: n > 8 ? 384 : 0 }, (_, i) => ({
      id: i + 1, kind: "forestry" as const, phase: "depleted" as const, burned: true as const, r: 4, buildingId: 0,
      x: -704 - 8 * (i % 8), y: -696 + 8 * Math.floor(i / 8), at: gameMinutes - 60, progress: 0,
    }));
    const input = { ...s, fieldPatches, weather: { ...s.weather, fire } };
    let result = input.weather.fire?.intensity ?? 0;
    const timings = [];
    for (let pass = 0; pass < 12; pass++) {
      const t = performance.now();
      for (let i = 0; i < 1000; i++) result += incidentStep(input).weather.fire?.intensity ?? 0;
      if (pass >= 3) timings.push(performance.now() - t);
    }
    if (n) expect(result).toBeGreaterThan(0);
    else expect(incidentStep(input)).toBe(input);
    console.log(n, "trees, median microseconds per tick", median(timings).toFixed(2));
  }
}, 60_000);

it("measures roof spread, durability loss and resident dispatch together", async () => {
  const city = await makeCity({ buildings: 500, weather: true, settlers: 60, ticksAfter: 80 });
  const base = city.sim();
  const all = Object.values(base.buildings).filter(b => b.state === "active");
  // Reuse a central lot for a controlled water supply on the actual road network.
  const well = { ...all[6], template: "well" };
  const byDistance = (b: typeof well) => Math.hypot(well.lot.cx - b.lot.cx, well.lot.cy - b.lot.cy);
  const roofs = all.filter(b => b.id !== well.id && b.template !== "well").sort((a, b) => byDistance(a) - byDistance(b));
  const gameMinutes = base.gameMinutes + 20;
  const points = roofs.slice(0, 12).map((b): FirePoint => ({
    x: b.lot.cx, y: b.lot.cy, buildingId: 0, structureId: b.id, at: gameMinutes - 20, phase: "burning", intensity: 0.65,
  }));
  for (const n of [1, 6, 12]) {
    const fire = { ...points[0], direction: 0, neighbors: points.slice(1, n), exposed: points.slice(0, n).map(p => p.structureId!) };
    const input = { ...base, buildings: { ...base.buildings, [well.id]: well }, gameMinutes, weather: { ...base.weather, fire, front: undefined,
      surface: 0, snowpack: 0, now: { temp: 30, wind: 14, cloud: 0.8, precip: 0, snow: false } } };
    const trips = planBuckets(input).length;
    expect(trips).toBeGreaterThan(0);
    const timings = [];
    let sum = 0;
    for (let pass = 0; pass < 9; pass++) {
      const t = performance.now();
      for (let i = 0; i < 250; i++) sum += incidentStep(input).weather.fire!.intensity;
      if (pass >= 2) timings.push(4 * (performance.now() - t));
    }
    expect(sum).toBeGreaterThan(0);
    console.log(city.counts().buildings, "buildings,", city.counts().residents, "residents,", n,
      "roofs,", trips, "carriers, median microseconds per tick", median(timings).toFixed(2));
  }
}, 60_000);
