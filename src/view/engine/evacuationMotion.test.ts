import { expect, it } from "vitest";
import type { Rest } from "../../map/life";
import type { Building } from "../../sim/types";
import { EvacuationMotion } from "./evacuationMotion";

const params = { mode: "fp", mpp: 0.1, gameMinPerSec: 1 } as const;
const rests: Rest[] = [1, 2].map(who => ({ who, age: who === 1 ? 7 : 30, sex: "f", home: null }));
const pts: [number, number][] = [[0, 0], [8, 0]];
const orders = rests.map(({ who }) => ({ residentId: who, child: who === 1, structureId: 3, pts }));

it("staggers exits, holds position across snapshots on pause and returns to a safe home", () => {
  const m = new EvacuationMotion();
  m.step(orders, rests, 0.1, params);
  expect([...m.pending]).toEqual([2]);
  const start = m.active.get(1)!.at;
  expect(start[0]).toBeGreaterThan(0);
  m.step([...orders], [...rests], 1, { ...params, gameMinPerSec: 0 });
  expect(m.active.get(1)!.at).toEqual(start);
  m.step(orders, rests, 10, params);
  expect(m.active.get(1)?.speedMps).toBe(0);
  expect(m.active.get(2)?.at).not.toEqual(m.active.get(1)?.at);
  const homes = { 3: { state: "active" } as Building };
  m.step(undefined, rests, 1, params, homes);
  expect(m.active.get(1)?.dir[0]).toBe(-1);
  m.step(undefined, rests, 10, params, homes);
  expect(m.active.size).toBe(0);
});

it("starts at the facade and preserves the street route on a deep lot", () => {
  const m = new EvacuationMotion();
  const house = { lot: { cx: 0, cy: 12 }, state: "active" } as Building;
  m.step(orders, rests, 0, params, { 3: house });
  expect(m.active.get(1)?.at).toEqual([0, 1.75]);
  expect(pts[0]).toEqual([0, 0]);
});

it("waits at a blocked exit and never walks back into a failed house", () => {
  const m = new EvacuationMotion();
  m.step([{ ...orders[0], pts: [pts[0]] }], rests, 1, params);
  expect(m.active.get(1)?.speedMps).toBe(0);
  m.step(orders, rests, 4, params);
  m.step(undefined, rests, 0, params, { 3: { state: "building" } as Building });
  expect(m.active.size).toBe(0);
});
