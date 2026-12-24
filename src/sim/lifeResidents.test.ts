import { describe, expect, it } from "vitest";
import { enterFirstPerson, stepFirstPerson, updateFpMove } from "./firstPerson";
import { emptyGrowth } from "./growth";
import { lifeResidentsChanged } from "./lifeResidents";
import { emptyRoads } from "./roads";
import type { SimState } from "./types";
import { emptyZones } from "./zones";

function town(): SimState {
  const start = { ...emptyGrowth(17), gameMinutes: 0, realTime: 1, roads: emptyRoads(), zones: emptyZones() };
  const entered = enterFirstPerson(start, 1);
  if (!entered.ok) throw new Error(entered.reason);
  return entered.sim;
}

const walk = (s: SimState) => updateFpMove(s, s.fp!.x + 2, s.fp!.y, 90, 2, false);

describe("resident changes since the last life message", () => {
  it("recognises a chain of moves and ticks even when a new message was posted midway", () => {
    const start = town();
    const moved = walk(start);
    const later = walk(stepFirstPerson(moved, 10));
    expect(later.residents[1].needs!.food).toBeLessThan(start.residents[1].needs!.food);
    expect(lifeResidentsChanged(start.residents, later.residents, later.fp)).toBe(false);
    expect(lifeResidentsChanged(moved.residents, later.residents, later.fp)).toBe(false);
    expect(lifeResidentsChanged(start.residents, later.residents, undefined)).toBe(true);
    expect(lifeResidentsChanged(start.residents, later.residents, { ...later.fp!, active: false })).toBe(true);
    expect(lifeResidentsChanged(start.residents, later.residents, { ...later.fp!, residentId: 2 })).toBe(true);
    expect(lifeResidentsChanged(start.residents, structuredClone(later.residents), later.fp)).toBe(true);
  });

  it("keeps the existing roster when only the heading changes", () => {
    const start = town();
    const turned = updateFpMove(start, start.fp!.x, start.fp!.y, 90, 0, false);
    expect(turned.fp!.heading).toBe(90);
    expect(turned.residents).toBe(start.residents);
  });

  it("preserves invalidation for other edits, including a change back before the next move", () => {
    const start = town();
    const moved = walk(start);
    for (const id of [1, 2]) {
      const residents = { ...moved.residents, [id]: { ...moved.residents[id], job: 42 } };
      const after = walk({ ...moved, residents });
      expect(lifeResidentsChanged(start.residents, after.residents, after.fp)).toBe(true);
      expect(lifeResidentsChanged(residents, after.residents, after.fp)).toBe(false);
      const reverted = walk({ ...after, residents: { ...after.residents, [id]: moved.residents[id] } });
      expect(lifeResidentsChanged(start.residents, reverted.residents, reverted.fp)).toBe(true);
    }
  });

  it("starts a separate chain when switching avatars", () => {
    const start = town();
    const moved = walk(start);
    const switched = enterFirstPerson(moved, 2);
    if (!switched.ok) throw new Error(switched.reason);
    const after = walk(switched.sim);
    expect(lifeResidentsChanged(start.residents, after.residents, after.fp)).toBe(true);
    expect(lifeResidentsChanged(switched.sim.residents, after.residents, after.fp)).toBe(false);
    const back = enterFirstPerson(after, 1);
    if (!back.ok) throw new Error(back.reason);
    expect(lifeResidentsChanged(start.residents, walk(back.sim).residents, start.fp)).toBe(true);
  });
});
