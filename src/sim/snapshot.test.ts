import { expect, it } from "vitest";
import { BUILDINGS, startLevel } from "./buildings";
import { applyDelta, snapshotDelta } from "./delta";
import { emptyGrowth } from "./growth";
import { callBlock } from "./leverCmds";
import { freeHomes, foodOutlook } from "./people";
import { emptyRoads } from "./roads";
import { toSnapshot } from "./snapshot";
import type { SimState } from "./types";
import { emptyZones } from "./zones";

function town(): SimState {
  const t = BUILDINGS.izba;
  return {
    ...emptyGrowth(123), zones: emptyZones(), roads: emptyRoads(), realTime: 123, gameMinutes: 0,
    buildings: { 1: {
      id: 1, template: t.id, zone: t.zone, state: "active", paid: true, level: startLevel(t.id), streak: 0,
      lot: { cx: 100, cy: 12, angle: 0, w: t.w, d: t.d }, side: 1,
      footprint: [[96, 8], [104, 8], [104, 16], [96, 16]], height: t.height, labor: t.labor, done: t.labor, created: 0,
    } },
  };
}

it("reuses stable house maps and invalidates derived data across promises, fire, settlement and loss", () => {
  const s = town();
  const first = toSnapshot(s);
  const posted = { snap: first, text: {} };
  let client = structuredClone(first);
  const later = toSnapshot({ ...s, gameMinutes: 10 });
  expect(later.houseMood).toBe(first.houseMood);
  expect(later.houseResidents).toBe(first.houseResidents);
  expect(later.houseGoods).toBe(first.houseGoods);
  expect(first.people.housing.free).toBe(1);
  const h = Object.values(s.households)[0];
  const housed = { ...s, households: { ...s.households, [h.id]: { ...h, home: 1, served: 0.4, mood: 74 } } };
  const fire = { structureId: 1, buildingId: 0, x: 100, y: 12, at: 0, phase: "burning" as const, intensity: 0.6 };
  const states: SimState[] = [
    { ...s, incoming: [{ house: 1, arrive: 10 }] }, s, { ...s, weather: { ...s.weather, fire } },
    s, housed, { ...housed, landValue: { 1: 80 } }, { ...s, buildings: {} }, s,
  ];
  for (const state of states) {
    const free = freeHomes(state.buildings, state.households, state.incoming, state.weather.fire).length;
    const snap = toSnapshot(state);
    expect(snap.people.housing.free).toBe(free);
    expect(snap.inflow.free).toBe(free);
    expect(snap.callBlock).toBe(callBlock(state));
    expect(snap.economy.outlook).toBe(foodOutlook(state));
    client = applyDelta(client, structuredClone(snapshotDelta(posted, snap)));
    expect(client).toEqual(toSnapshot(structuredClone(state)));
  }
  expect(toSnapshot(housed)).toMatchObject({ houseGoods: { 1: 0.4 }, houseMood: { 1: 74 }, houseResidents: { 1: h.members.length } });
});
