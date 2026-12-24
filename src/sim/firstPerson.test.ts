import { describe, expect, it } from "vitest";
import { canStandInRoom, interiorLayout, type Fixture } from "../buildings/interior";
import { foodPatches } from "./forage";
import { makeWildland, WILD_RADIUS, WILD_SIDE } from "./wildland";
import { BUILDINGS } from "./buildings";
import { BASE_TICK, clockAt, FP_MS_PER_GAME_MINUTE, LIVE_MS_PER_GAME_MINUTE, NIGHT_BOOST, step, tickMs } from "./clock";
import { applyCmd } from "./commands";
import { applyFpTalk, buildDialogue } from "./dialogue";
import {
  FP_COOLDOWN_MIN,
  enterFirstPerson,
  exitFirstPerson,
  fpViewOf,
  performFpNeed,
  performFpWork,
  pickDefaultAvatar,
  stepFirstPerson,
  syncFirstPerson,
  updateFpMove,
  useFpDoor,
} from "./firstPerson";
import { emptyGrowth, placeBuilding, seedOf } from "./growth";
import { emptyRoads } from "./roads";
import { emptyZones } from "./zones";
import { fullNeeds } from "./needs";
import { parseSave } from "./save";
import { toSnapshot } from "./handler";
import type { Building, City, SimState } from "./types";

const NOW = 1_800_000_000_000;
const city: City = { name: "Тест", lat: 55.75, lng: 37.62, foundedAt: NOW };

function makeSim(): SimState {
  return {
    realTime: NOW,
    gameMinutes: 0,
    roads: emptyRoads(),
    zones: emptyZones(),
    ...emptyGrowth(seedOf(city.foundedAt), 0),
  };
}

function addActiveBuilding(sim: SimState, template: string, cx = 15, cy = 0): { sim: SimState; building: Building } {
  const t = BUILDINGS[template];
  const id = sim.nextBuildingId;
  const hw = t.along / 2;
  const hd = t.deep / 2;
  const b: Building = {
    id,
    template,
    zone: t.zone,
    lot: { cx, cy, angle: 0, w: t.w, d: t.d },
    side: 1,
    footprint: [
      [cx - hw, cy - hd],
      [cx + hw, cy - hd],
      [cx + hw, cy + hd],
      [cx - hw, cy + hd],
    ],
    height: t.height,
    state: "active",
    labor: t.labor,
    done: t.labor,
    created: 0,
    paid: true,
    level: t.homes ? Math.max(1, t.homes) : 1,
    streak: 0,
    site: { forest: 0.8, water: 0.5, rock: 0.2 },
  };
  return {
    sim: { ...sim, nextBuildingId: id + 1, buildings: { ...sim.buildings, [id]: b } },
    building: b,
  };
}

function atFixture(sim: SimState, b: Building, fixture: Fixture): SimState {
  const room = interiorLayout(b)!;
  let next = sim;
  if (!sim.fp?.interior) {
    const moved = updateFpMove(sim, ...room.outside, room.inward, 0, false);
    const entered = useFpDoor(moved, b.id);
    if (!entered.ok) throw new Error(entered.reason);
    next = entered.sim;
  }
  const f = room.fixtures.find(p => p.id === fixture)!;
  const [a, d, c, e] = f.box;
  const u = (a + c) / 2, v = (d + e) / 2;
  const from = [[u,d-.85],[c+.85,v],[a-.85,v],[u,e+.85]]
    .map(([x,y]) => room.toWorld(x,y)).find(point => canStandInRoom(room,point))!;
  const to = room.toWorld(u,v);
  const heading = Math.atan2(to[0] - from[0], to[1] - from[1]) * 180 / Math.PI;
  return updateFpMove(next, ...from, heading, 0, false);
}

describe("firstPerson simulation", () => {
  it("uses the street door, enforces each furnishing and preserves the resident outside on exit or reload", () => {
    const { sim, building } = addActiveBuilding(makeSim(), "izba5", 70, 0);
    const room = interiorLayout(building)!;
    const entered = enterFirstPerson(sim, undefined, room.outside, room.inward);
    if (!entered.ok) throw new Error(entered.reason);
    expect(performFpNeed(entered.sim, { kind: "eat", buildingId: building.id }).ok).toBe(false);
    const wrongSide = updateFpMove(entered.sim, ...room.toWorld(0, 15), room.inward + 180, 0, false);
    expect(useFpDoor(wrongSide, building.id).ok).toBe(false);
    const nearTable = atFixture(entered.sim, building, "table");
    expect(nearTable.fp?.interior?.id).toBe(building.id);
    expect(performFpNeed(nearTable, { kind: "sleep", buildingId: building.id }).ok).toBe(false);
    expect(useFpDoor(nearTable, building.id).ok).toBe(false);
    const outside = updateFpMove(nearTable, ...room.outside, room.inward, 0, false);
    expect(outside).toBe(nearTable);

    const justInsideDoor = atFixture(nearTable, building, "door");
    const left = useFpDoor(justInsideDoor, building.id);
    if (!left.ok) throw new Error(left.reason);
    expect(left.sim.fp?.active).toBe(true);
    expect(left.sim.fp?.residentId).toBe(entered.sim.fp?.residentId);
    expect(left.sim.fp?.interior).toBeUndefined();
    expect([left.sim.fp?.x, left.sim.fp?.y]).toEqual(room.outside);

    const map = exitFirstPerson(nearTable, [999, 999], 0);
    expect(map.fp?.active).toBe(false);
    expect([map.fp?.x, map.fp?.y]).toEqual(room.outside);
    const loaded = parseSave({ version: 4, city, sim: nearTable }, NOW)!;
    expect(loaded.sim.fp?.active).toBe(false);
    expect([loaded.sim.fp?.x, loaded.sim.fp?.y]).toEqual(room.outside);
    expect(loaded.sim.fp?.interior).toBeUndefined();
    const demolished = syncFirstPerson({ ...nearTable, buildings: {} });
    expect(demolished.fp?.interior).toBeUndefined();
    expect([demolished.fp?.x, demolished.fp?.y]).toEqual(room.outside);
  });
  it("picks an avatar, enters at camp/home, tracks movement, and exits cleanly", () => {
    const sim = makeSim();
    const avatar = pickDefaultAvatar(sim);
    expect(avatar).not.toBeNull();
    const entered = enterFirstPerson(sim);
    expect(entered.ok).toBe(true);
    if (!entered.ok) return;

    expect(entered.sim.fp?.active).toBe(true);
    expect(entered.sim.fp?.residentId).toBe(avatar!.id);
    const view = fpViewOf(entered.sim);
    expect(view?.active).toBe(true);
    expect(view?.needs).toEqual(fullNeeds());

    const moved = updateFpMove(entered.sim, 25, 10, 90, 20, true);
    expect(moved.fp?.x).toBe(25);
    expect(moved.fp?.y).toBe(10);
    expect(moved.fp?.heading).toBe(90);
    expect(moved.residents[avatar!.id].needs!.rest).toBeLessThan(100);
    expect(moved.residents[avatar!.id].needs!.food).toBeLessThan(100);

    const exited = exitFirstPerson(moved, [26, 11], 180);
    expect(exited.fp?.active).toBe(false);
    expect(exited.fp?.x).toBe(26);
    expect(exited.fp?.heading).toBe(180);
  });

  it("drains needs over time, warms near hearths, and recovers from collapse", () => {
    const base = makeSim();
    const entered = enterFirstPerson(base);
    if (!entered.ok) throw new Error("enter failed");

    // Move far from camp hearth in freezing weather -> warmth drops
    let sim = updateFpMove(entered.sim, 120, 120, 0, 10, false);
    sim = { ...sim, weather: { ...sim.weather, now: { ...sim.weather.now, temp: -10, precip: 0, wind: 5 } } };
    sim = stepFirstPerson(sim, 60);
    const n1 = sim.residents[sim.fp!.residentId].needs!;
    expect(n1.food).toBeLessThan(100);
    expect(n1.rest).toBeLessThan(100);
    expect(n1.social).toBeLessThan(100);
    expect(n1.warmth).toBeLessThan(100);

    // Move right beside the camp hearth with logs -> warmth recovers
    sim = updateFpMove(sim, 2, 0, 0, 5, false);
    sim = stepFirstPerson(sim, 60);
    const n2 = sim.residents[sim.fp!.residentId].needs!;
    expect(n2.warmth).toBeGreaterThan(n1.warmth);

    // Starve to 0 -> triggers collapse recovery back to hearth with mood penalty
    const id = sim.fp!.residentId;
    const beforeMood = sim.households[sim.residents[id].household].mood;
    sim = {
      ...sim,
      fp: { ...sim.fp!, x: 150, y: 150 },
      residents: { ...sim.residents, [id]: { ...sim.residents[id], needs: { food: 0.5, rest: 80, social: 80, warmth: 80 } } },
    };
    sim = stepFirstPerson(sim, 60);
    expect(sim.residents[id].needs!.food).toBe(25);
    expect(sim.fp!.x).toBe(3);
    expect(sim.fp!.lastCollapse).toBeTruthy();
    expect(sim.households[sim.residents[id].household].mood).toBeLessThan(beforeMood);
  });

  it("performs real construction work and finishes a planned building", () => {
    let sim = makeSim();
    const id = sim.nextBuildingId;
    const b: Building = {
      id,
      template: "well",
      zone: "placed",
      lot: { cx: 10, cy: 0, angle: 0, w: 1, d: 1 },
      side: 1,
      footprint: [
        [9, -1],
        [11, -1],
        [11, 1],
        [9, 1],
      ],
      height: 2,
      state: "planned",
      labor: 1.5,
      done: 0,
      created: 0,
      paid: false,
      level: 1,
      streak: 0,
    };
    sim = { ...sim, nextBuildingId: id + 1, buildings: { [id]: b } };
    const entered = enterFirstPerson(sim);
    if (!entered.ok) throw new Error("enter failed");

    const worked = performFpWork(entered.sim, { kind: "building", id }, 1.0);
    expect(worked.ok).toBe(true);
    if (!worked.ok) return;
    expect(worked.sim.buildings[id].state).toBe("active");
    expect(worked.sim.buildings[id].paid).toBe(true);
    expect(worked.sim.fp!.shiftsDone).toBe(1);
    expect(worked.sim.residents[worked.sim.fp!.residentId].needs!.rest).toBeLessThan(100);
  });

  it("produces real goods at a recipe workplace and rejects when missing inputs", () => {
    const base = makeSim();
    const { sim: withSaw, building: sawpit } = addActiveBuilding(base, "sawpit", 20, 0);
    const entered = enterFirstPerson(withSaw);
    if (!entered.ok) throw new Error("enter failed");

    const planksBefore = entered.sim.stock.planks;
    const logsBefore = entered.sim.stock.logs;
    const res = performFpWork(entered.sim, { kind: "building", id: sawpit.id }, 1.2);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.sim.stock.planks).toBeGreaterThan(planksBefore);
    expect(res.sim.stock.logs).toBeLessThan(logsBefore);

    // Without logs, sawpit work fails cleanly
    const noLogs = { ...res.sim, stock: { ...res.sim.stock, logs: 0 }, stores: {} };
    const failed = performFpWork(noLogs, { kind: "building", id: sawpit.id }, 1.0);
    expect(failed.ok).toBe(false);
  });

  it("works on roads, clearings, and foraging", () => {
    let sim: SimState = {
      ...makeSim(),
      roads: {
        nodes: { 1: { id: 1, x: 0, y: 0 }, 2: { id: 2, x: 10, y: 0 } },
        edges: { 3: { id: 3, a: 1, b: 2, kind: "path", length: 10, labor: 2, done: 0 } },
        nextId: 4,
      },
      clearings: [
        {
          id: 1,
          pts: [
            [20, 20],
            [40, 20],
            [40, 40],
            [20, 40],
          ],
          area: 400,
          forest: 1,
          labor: 25,
          done: 0,
        },
      ],
    };
    const entered = enterFirstPerson(sim);
    if (!entered.ok) throw new Error("enter failed");
    sim = entered.sim;

    const roadRes = performFpWork(sim, { kind: "road", id: 3 }, 1.0);
    expect(roadRes.ok).toBe(true);
    if (!roadRes.ok) return;
    expect(roadRes.sim.roads.edges[3].done).toBe(2);

    const logsBefore = roadRes.sim.stock.logs;
    const clearRes = performFpWork(roadRes.sim, { kind: "clearing", id: 1 }, 1.0);
    expect(clearRes.ok).toBe(true);
    if (!clearRes.ok) return;
    expect(clearRes.sim.clearings[0].done).toBe(2);
    expect(clearRes.sim.stock.logs).toBeGreaterThan(logsBefore);

    // Emergency forage works even at critical hunger
    const starvingId = clearRes.sim.fp!.residentId;
    const starving = {
      ...clearRes.sim,
      residents: {
        ...clearRes.sim.residents,
        [starvingId]: { ...clearRes.sim.residents[starvingId], needs: { food: 4, rest: 50, social: 50, warmth: 50 } },
      },
    };
    expect(performFpWork(starving, { kind: "clearing", id: 1 }, 1).ok).toBe(false);
    expect(performFpWork(starving, { kind: "forage", patchId: 0 }, 1).ok).toBe(false);
    const wooded: SimState = {
      ...starving, clearings: [],
      wildland: makeWildland(new Uint8Array(WILD_SIDE ** 2).fill(1)),
      weather: { ...starving.weather, site: { lat: 55, lng: 37, seed: 912, elev: 0, phase: 0, biome: "broadleaf" } },
    };
    const plant = [...foodPatches(wooded, 0, 0, 48)].find(p => p.x > 20)!;
    const looking = { ...wooded, fp: { ...wooded.fp!, x: plant.x, y: plant.y - 2, heading: 0 } };
    expect(performFpWork({ ...looking, fp: { ...looking.fp, heading: 180 } }, { kind: "forage", patchId: plant.id }, 1).ok).toBe(false);
    const foraged = performFpWork(looking, { kind: "forage", patchId: plant.id }, 1);
    expect(foraged.ok).toBe(true);
    if (foraged.ok) {
      expect(foraged.sim.residents[starvingId].needs!.food).toBeGreaterThan(4);
      expect(performFpWork(foraged.sim, { kind: "forage", patchId: plant.id }, 1).ok).toBe(false);
    }
  });

  it("credits an aimed rendering target if reachable and not cleared, even outside the woodland survey", () => {
    const entered = enterFirstPerson(makeSim());
    if (!entered.ok) throw new Error("enter failed");
    const { sim } = entered;
    const cells = new Uint8Array(WILD_SIDE ** 2);
    const mid = Math.floor(cells.length / 2);
    cells[mid + 4 * WILD_SIDE] = 1; // local (0, 32), separate from the camp and the clearing test above
    const woods = { ...sim, wildland: makeWildland(cells), fp: { ...sim.fp!, x: 0, y: 30, heading: 0 } };
    const target = { kind: "brushwood" as const, x: 0, y: 32, hitX: 0, hitY: 31.7 };
    const gather = (s: SimState, wood = target) => applyCmd(s, { type: "fpWork", target: wood, quality: 1 }, undefined, true);

    expect(gather({ ...woods, wildland: undefined }).ok).toBe(true);
    const x = WILD_RADIUS + 12;
    expect(gather({ ...woods, fp: { ...woods.fp, x } }, { ...target, x, hitX: x }).ok).toBe(true);
    expect(gather({ ...woods, fp: { ...woods.fp, y: 37, heading: 180 } }).ok).toBe(false);
    expect(gather({ ...woods, fp: { ...woods.fp, heading: 180 } }).ok).toBe(false);
    expect(gather(woods, { ...target, y: Number.NaN }).ok).toBe(false);
    expect(gather({ ...woods, clearings: [{
      id: 1, pts: [[-5, 28], [5, 28], [5, 36], [-5, 36]], area: 80, forest: 1, labor: 2, done: 2,
    }] }).ok).toBe(false);

    const brush = gather(woods);
    expect(brush.ok).toBe(true);
    if (brush.ok) expect(brush.sim.stock.logs).toBeCloseTo(woods.stock.logs + .35);
  });

  it("satisfies eat, warm, rest, and sleep needs from real town stocks and advances clock on sleep", () => {
    const base = makeSim();
    const { sim: withHouse, building: house } = addActiveBuilding(base, "izba", 15, 0);
    const entered = enterFirstPerson(withHouse);
    if (!entered.ok) throw new Error("enter failed");
    const id = entered.sim.fp!.residentId;
    let sim: SimState = {
      ...entered.sim,
      weather: { ...entered.sim.weather, now: { ...entered.sim.weather.now, temp: -5 } },
      residents: {
        ...entered.sim.residents,
        [id]: { ...entered.sim.residents[id], needs: { food: 20, rest: 20, social: 40, warmth: 20 } },
      },
    };

    sim = atFixture(sim, house, "table");
    const foodBefore = sim.stock.food;
    const ate = performFpNeed(sim, { kind: "eat", buildingId: house.id });
    expect(ate.ok).toBe(true);
    if (!ate.ok) return;
    expect(ate.sim.stock.food).toBeCloseTo(foodBefore - 0.35, 2);
    expect(ate.sim.residents[id].needs!.food).toBeGreaterThan(60);

    // Eating fails if town has no food (checked on a fresh non-cooldown state)
    const emptyFood = { ...sim, stock: { ...sim.stock, food: 0 }, stores: {} };
    expect(performFpNeed(emptyFood, { kind: "eat", buildingId: house.id }).ok).toBe(false);

    // Warming takes logs in cold weather
    const logsBefore = ate.sim.stock.logs;
    const warmed = performFpNeed(atFixture(ate.sim, house, "stove"), { kind: "warm", buildingId: house.id });
    expect(warmed.ok).toBe(true);
    if (!warmed.ok) return;
    expect(warmed.sim.stock.logs).toBeLessThan(logsBefore);
    expect(warmed.sim.residents[id].needs!.warmth).toBeGreaterThan(60);

    // Sleeping via applyCmd advances gameMinutes and restores rest
    const slept = applyCmd(atFixture(warmed.sim, house, "bed"), { type: "fpNeed", action: { kind: "sleep", buildingId: house.id } }, undefined, true);
    expect(slept.ok).toBe(true);
    if (!slept.ok) return;
    expect(slept.sim.gameMinutes).toBeGreaterThan(warmed.sim.gameMinutes);
    expect(slept.sim.residents[id].needs!.rest).toBe(100);
  });

  it("preserves fp state across saves (inactive on load) and strips fp from snapshots", () => {
    const base = makeSim();
    const entered = enterFirstPerson(base);
    if (!entered.ok) throw new Error("enter failed");
    const snap = toSnapshot(entered.sim);
    expect((snap as unknown as Record<string, unknown>).fp).toBeUndefined();
    expect(snap.fpView?.active).toBe(true);

    const parsed = parseSave({ version: 4, city, sim: entered.sim }, NOW + 5000);
    expect(parsed).not.toBeNull();
    expect(parsed!.sim.fp?.residentId).toBe(entered.sim.fp!.residentId);
    expect(parsed!.sim.fp?.active).toBe(false);

    // Dead avatar cleans up fp
    const dead = { ...entered.sim, residents: {} };
    expect(syncFirstPerson(dead).fp).toBeUndefined();
    // step() works cleanly when fp.active is true
    const stepped = step(entered.sim);
    expect(stepped.gameMinutes).toBe(10);
  });

  it("supports felling and replanting coupes in first-person and replant favors in dialogue", () => {
    const base = makeSim();
    const { sim: withWc, building: wc } = addActiveBuilding(base, "woodcutter", 60, 0);
    const entered = enterFirstPerson(withWc);
    if (!entered.ok) throw new Error("enter failed");
    const playerId = entered.sim.fp!.residentId;
    const worker = Object.values(entered.sim.residents).find((r) => r.id !== playerId)!;
    let sim: SimState = {
      ...entered.sim,
      residents: {
        ...entered.sim.residents,
        [worker.id]: { ...worker, job: wc.id },
      },
    };

    const logsBefore = sim.stock.logs;
    const fellRes = applyCmd(sim, { type: "fpWork", target: { kind: "fieldExtract", buildingId: wc.id, x: 60, y: 48 }, quality: 1.2 }, undefined, true);
    expect(fellRes.ok).toBe(true);
    if (!fellRes.ok) return;
    sim = fellRes.sim;
    expect(sim.stock.logs).toBeGreaterThan(logsBefore);
    expect(sim.fieldPatches).toHaveLength(1);
    expect(sim.fieldPatches[0].phase).toBe("depleted");

    // Dialogue with the woodcutter mentions felled coupes and offers a tend favor
    const dlg = buildDialogue(sim, worker.id);
    expect(dlg).not.toBeNull();
    const workTopic = dlg!.topics.find((t) => t.id === "work");
    expect(workTopic?.response).toMatch(/делянок|coupes/i);
    const favorTopic = dlg!.topics.find((t) => t.id === "favor");
    expect(favorTopic?.favorOffer?.kind).toBe("tend");

    const accepted = applyCmd(sim, { type: "fpTalk", targetId: worker.id, topic: "favor", acceptFavor: true }, undefined, true);
    expect(accepted.ok).toBe(true);
    if (!accepted.ok) return;
    sim = accepted.sim;
    expect(sim.fp?.favors).toHaveLength(1);
    expect(sim.fp?.favors[0].kind).toBe("tend");

    const plantRes = applyCmd(sim, { type: "fpWork", target: { kind: "fieldTend", patchId: sim.fieldPatches[0].id }, quality: 1.0 }, undefined, true);
    expect(plantRes.ok).toBe(true);
    if (!plantRes.ok) return;
    expect(plantRes.sim.fieldPatches[0].phase).toBe("recovering");
    expect(plantRes.sim.fieldPatches[0].progress).toBeGreaterThan(0);
    expect(plantRes.sim.fp?.favors[0].status).toBe("ready");
    expect(plantRes.sim.fp?.favorsDone).toBe(0);

    const turnIn = applyCmd(plantRes.sim, { type: "fpTalk", targetId: worker.id, topic: "turnin" }, undefined, true);
    expect(turnIn.ok).toBe(true);
    if (!turnIn.ok) return;
    expect(turnIn.sim.fp?.favors).toHaveLength(0);
    expect(turnIn.sim.fp?.favorsDone).toBe(1);
  });

  it("supports fishing and baiting spots in first-person and fishing favors in dialogue", () => {
    const base = makeSim();
    const { sim: withPier, building: pier } = addActiveBuilding(base, "fisher", 60, 0);
    const entered = enterFirstPerson(withPier);
    if (!entered.ok) throw new Error("enter failed");
    const playerId = entered.sim.fp!.residentId;
    const fisher = Object.values(entered.sim.residents).find((r) => r.id !== playerId)!;
    let sim: SimState = {
      ...entered.sim,
      stock: { ...entered.sim.stock, food: 2500 },
      stores: { ...entered.sim.stores, 0: { ...entered.sim.stores[0], food: 2500 } },
      residents: {
        ...entered.sim.residents,
        [fisher.id]: { ...fisher, job: pier.id },
      },
    };

    const foodBefore = sim.stock.food;
    const catchRes = applyCmd(sim, { type: "fpWork", target: { kind: "fieldExtract", buildingId: pier.id, x: 60, y: 40 }, quality: 1.1 }, undefined, true);
    expect(catchRes.ok).toBe(true);
    if (!catchRes.ok) return;
    sim = catchRes.sim;
    expect(sim.stock.food).toBeGreaterThan(foodBefore);
    expect(sim.fieldPatches).toHaveLength(1);
    expect(sim.fieldPatches[0].kind).toBe("fishing");
    expect(sim.fieldPatches[0].phase).toBe("depleted");

    const dlg = buildDialogue(sim, fisher.id);
    expect(dlg).not.toBeNull();
    expect(dlg!.topics.find((t) => t.id === "work")?.response).toMatch(/прикорм|bait/i);
    expect(dlg!.topics.find((t) => t.id === "favor")?.favorOffer?.kind).toBe("tend");

    const accepted = applyCmd(sim, { type: "fpTalk", targetId: fisher.id, topic: "favor", acceptFavor: true }, undefined, true);
    expect(accepted.ok).toBe(true);
    if (!accepted.ok) return;
    sim = accepted.sim;

    const baitRes = applyCmd(sim, { type: "fpWork", target: { kind: "fieldTend", patchId: sim.fieldPatches[0].id }, quality: 1.0 }, undefined, true);
    expect(baitRes.ok).toBe(true);
    if (!baitRes.ok) return;
    expect(baitRes.sim.fieldPatches[0].phase).toBe("recovering");
    expect(baitRes.sim.fp?.favors[0].status).toBe("ready");
    expect(baitRes.sim.fp?.favorsDone).toBe(0);

    const turnedIn = applyCmd(baitRes.sim, { type: "fpTalk", targetId: fisher.id, topic: "turnin" }, undefined, true);
    expect(turnedIn.ok).toBe(true);
    if (!turnedIn.ok) return;
    expect(turnedIn.sim.fp?.favors).toHaveLength(0);
    expect(turnedIn.sim.fp?.favorsDone).toBe(1);
  });

  it("prunes favors if giver dies and respects noNightBoost for strict 1x speed", () => {
    const base = makeSim();
    const entered = enterFirstPerson(base);
    if (!entered.ok) throw new Error("enter failed");
    const playerId = entered.sim.fp!.residentId;
    const giver = Object.values(entered.sim.residents).find((r) => r.id !== playerId)!;
    const withFavor: SimState = {
      ...entered.sim,
      fp: {
        ...entered.sim.fp!,
        favors: [
          {
            id: 1,
            fromId: giver.id,
            fromName: `${giver.first} ${giver.last}`,
            fromRole: "Строитель",
            kind: "food",
            goal: 1,
            progress: 0,
            status: "active",
            text: "Добыть еду",
            what: "Добыть еду",
            where: "Окрестности",
          },
        ],
      },
    };
    const withoutGiver: SimState = {
      ...withFavor,
      residents: { [playerId]: withFavor.residents[playerId] },
    };
    const synced = syncFirstPerson(withoutGiver);
    expect(synced.fp?.favors).toEqual([]);

    const nightMin = 16 * 60; // START_MINUTE_OF_DAY is 08:00, so +16h is 00:00 (night)
    const normalNight = tickMs(nightMin, { speed: 1, offline: false });
    const noBoostNight = tickMs(nightMin, { speed: 1, offline: false, noNightBoost: true });
    const fpNight = tickMs(nightMin, { speed: 1, offline: false, firstPerson: true, noNightBoost: true });
    const fpDay = tickMs(100, { speed: 1, offline: false, firstPerson: true, noNightBoost: true });
    expect(normalNight).toBe((BASE_TICK * LIVE_MS_PER_GAME_MINUTE) / NIGHT_BOOST);
    expect(noBoostNight).toBe(BASE_TICK * LIVE_MS_PER_GAME_MINUTE);
    expect(fpNight).toBe(BASE_TICK * FP_MS_PER_GAME_MINUTE);
    expect(fpDay).toBe(BASE_TICK * FP_MS_PER_GAME_MINUTE);
    expect(clockAt(100, NOW, NOW + 2000, 1, true)).toBeCloseTo(102, 6);
    expect(clockAt(100, NOW, NOW + 2000, 1, false)).toBeCloseTo(108, 6);
  });

  it("enforces full-need thresholds and cooldowns across recovery actions, well, re-entry, and saves", () => {
    const base = makeSim();
    const { sim: withHouse, building: house } = addActiveBuilding(base, "izba", 15, 0);
    const { sim: withTavern, building: tavern } = addActiveBuilding(withHouse, "tavern", 30, 0);
    const { sim: withWell, building: well } = addActiveBuilding(withTavern, "well", 45, 0);
    const entered = enterFirstPerson(withWell);
    if (!entered.ok) throw new Error("enter failed");

    const id = entered.sim.fp!.residentId;
    // Full needs cannot be spammed
    expect(performFpNeed(atFixture(entered.sim, house, "table"), { kind: "eat", buildingId: house.id }).ok).toBe(false);
    expect(performFpNeed(atFixture(entered.sim, house, "bench"), { kind: "rest", buildingId: house.id }).ok).toBe(false);
    expect(performFpNeed(atFixture(entered.sim, house, "bed"), { kind: "sleep", buildingId: house.id }).ok).toBe(false); // gameMinutes=0 is 06:00 (day)
    expect(performFpNeed(atFixture(entered.sim, house, "stove"), { kind: "warm", buildingId: house.id }).ok).toBe(false);
    expect(performFpNeed(entered.sim, { kind: "socialize", buildingId: tavern.id }).ok).toBe(false);

    // Lower all needs and test cooldowns
    let sim: SimState = {
      ...entered.sim,
      weather: { ...entered.sim.weather, now: { ...entered.sim.weather.now, temp: -5 } },
      residents: {
        ...entered.sim.residents,
        [id]: { ...entered.sim.residents[id], needs: { food: 20, rest: 20, social: 20, warmth: 20 } },
      },
    };

    // Eat once -> succeeds and sets eat cooldown; even if hungry again immediately, cannot eat again until cooldown expires
    const stockBefore = sim.stock.food;
    const ate = performFpNeed(atFixture(sim, house, "table"), { kind: "eat", buildingId: house.id });
    expect(ate.ok).toBe(true);
    if (!ate.ok) return;
    expect(ate.detail).toContain("+52");
    expect(ate.sim.stock.food).toBeCloseTo(stockBefore - 0.35, 2);

    const stillHungry: SimState = {
      ...ate.sim,
      residents: {
        ...ate.sim.residents,
        [id]: { ...ate.sim.residents[id], needs: { ...ate.sim.residents[id].needs!, food: 30 } },
      },
    };
    const eatSpam = performFpNeed(stillHungry, { kind: "eat", buildingId: house.id });
    expect(eatSpam.ok).toBe(false);
    expect(stillHungry.stock.food).toBeCloseTo(stockBefore - 0.35, 2);

    // Exiting and re-entering FP does not reset cooldowns
    const exited = exitFirstPerson(stillHungry);
    const reentered = enterFirstPerson(exited);
    expect(reentered.ok).toBe(true);
    if (!reentered.ok) return;
    expect(performFpNeed(atFixture(reentered.sim, house, "table"), { kind: "eat", buildingId: house.id }).ok).toBe(false);

    // Save/load preserves cooldowns and cheeredToday
    const savedSim = { ...reentered.sim, fp: { ...reentered.sim.fp!, cheeredToday: { 2: 1 } } };
    const parsed = parseSave({ version: 4, city, sim: savedSim }, NOW + 1000);
    expect(parsed).not.toBeNull();
    expect(parsed!.sim.fp?.cooldowns?.eat).toBe(FP_COOLDOWN_MIN.eat);
    expect(parsed!.sim.fp?.cheeredToday).toEqual({ 2: 1 });

    // After eat cooldown expires, eating succeeds again
    const afterEatCd = { ...reentered.sim, gameMinutes: reentered.sim.gameMinutes + FP_COOLDOWN_MIN.eat };
    expect(performFpNeed(atFixture(afterEatCd, house, "table"), { kind: "eat", buildingId: house.id }).ok).toBe(true);

    // Warm once -> blocked during cooldown; logs untouched
    const logsBefore = sim.stock.logs;
    const warmed = performFpNeed(atFixture(sim, house, "stove"), { kind: "warm", buildingId: house.id });
    expect(warmed.ok).toBe(true);
    if (!warmed.ok) return;
    const coldAgain: SimState = {
      ...warmed.sim,
      residents: { ...warmed.sim.residents, [id]: { ...warmed.sim.residents[id], needs: { ...warmed.sim.residents[id].needs!, warmth: 30 } } },
    };
    expect(performFpNeed(coldAgain, { kind: "warm", buildingId: house.id }).ok).toBe(false);
    expect(coldAgain.stock.logs).toBeCloseTo(logsBefore - 0.02, 4);

    // Rest once -> blocked during cooldown
    const rested = performFpNeed(atFixture(sim, house, "bench"), { kind: "rest", buildingId: house.id });
    expect(rested.ok).toBe(true);
    if (!rested.ok) return;
    expect(performFpNeed(rested.sim, { kind: "rest", buildingId: house.id }).ok).toBe(false);

    // Socialize at tavern once -> blocked during cooldown; household mood not farmed
    const moodBefore = sim.households[sim.residents[id].household].mood;
    const socialized = performFpNeed(sim, { kind: "socialize", buildingId: tavern.id });
    expect(socialized.ok).toBe(true);
    if (!socialized.ok) return;
    expect(sim.households[sim.residents[id].household].mood).toBe(moodBefore);
    expect(socialized.sim.households[sim.residents[id].household].mood).toBe(Math.min(100, moodBefore + 2));
    const lonelyAgain: SimState = {
      ...socialized.sim,
      residents: { ...socialized.sim.residents, [id]: { ...socialized.sim.residents[id], needs: { ...socialized.sim.residents[id].needs!, social: 30 } } },
    };
    expect(performFpNeed(lonelyAgain, { kind: "socialize", buildingId: tavern.id }).ok).toBe(false);

    // Sleep via applyCmd sets post-sleep cooldown; daytime sleep with tired resident is blocked right after waking
    const slept = applyCmd(atFixture(sim, house, "bed"), { type: "fpNeed", action: { kind: "sleep", buildingId: house.id } }, undefined, true);
    expect(slept.ok).toBe(true);
    if (!slept.ok) return;
    const tiredAfterWake: SimState = {
      ...slept.sim,
      residents: { ...slept.sim.residents, [id]: { ...slept.sim.residents[id], needs: { ...slept.sim.residents[id].needs!, rest: 40 } } },
    };
    expect(performFpNeed(tiredAfterWake, { kind: "sleep", buildingId: house.id }).ok).toBe(false);
    // At night (22:00, gameMinutes = 16*60 = 960), sleep is allowed even with high rest
    const nightSim = { ...slept.sim, gameMinutes: 960 };
    expect(performFpNeed(nightSim, { kind: "sleep", buildingId: house.id }).ok).toBe(true);

    // Well cooldown prevents spamming water for rest/food
    const well1 = performFpWork(sim, { kind: "building", id: well.id }, 1.0);
    expect(well1.ok).toBe(true);
    if (!well1.ok) return;
    const well2 = performFpWork(well1.sim, { kind: "building", id: well.id }, 1.0);
    expect(well2.ok).toBe(false);
    expect(well1.sim.fp!.shiftsDone).toBe(1);
    const afterWellCd = { ...well1.sim, gameMinutes: well1.sim.gameMinutes + FP_COOLDOWN_MIN.well };
    expect(performFpWork(afterWellCd, { kind: "building", id: well.id }, 1.0).ok).toBe(true);
  });

  it("advances and completes work favors at food, wood, farm, and service buildings, and prunes finished build favors", () => {
    const base = makeSim();
    const { sim: withHunter, building: hunter } = addActiveBuilding(base, "hunter", 15, 0);
    const { sim: withSaw, building: sawpit } = addActiveBuilding(withHunter, "sawpit", 30, 0);
    const { sim: withTavern, building: tavern } = addActiveBuilding(withSaw, "tavern", 45, 0);
    const { sim: withSite, building: site } = addActiveBuilding(withTavern, "izba", 60, 0);
    const entered = enterFirstPerson(withSite);
    if (!entered.ok) throw new Error("enter failed");

    const ids = Object.keys(entered.sim.residents).map(Number);
    const giverId = ids.find((rid) => rid !== entered.sim.fp!.residentId)!;
    let sim: SimState = {
      ...entered.sim,
      stock: { ...entered.sim.stock, logs: 50 },
      fp: {
        ...entered.sim.fp!,
        favors: [
          {
            id: 1,
            fromId: giverId,
            fromName: "Дарья",
            fromRole: "Охотник",
            kind: "work",
            targetId: hunter.id,
            targetPos: [hunter.lot.cx, hunter.lot.cy],
            goal: 1,
            progress: 0,
            status: "active",
            text: "Подсобить",
            what: "Подсобить",
            where: "Охотник",
          },
          {
            id: 2,
            fromId: giverId,
            fromName: "Дарья",
            fromRole: "Плотник",
            kind: "work",
            targetId: sawpit.id,
            targetPos: [sawpit.lot.cx, sawpit.lot.cy],
            goal: 1,
            progress: 0,
            status: "active",
            text: "Подсобить",
            what: "Подсобить",
            where: "Лесопилка",
          },
          {
            id: 3,
            fromId: giverId,
            fromName: "Дарья",
            fromRole: "Трактирщик",
            kind: "work",
            targetId: tavern.id,
            targetPos: [tavern.lot.cx, tavern.lot.cy],
            goal: 1,
            progress: 0,
            status: "active",
            text: "Подсобить",
            what: "Подсобить",
            where: "Таверна",
          },
          {
            id: 4,
            fromId: giverId,
            fromName: "Дарья",
            fromRole: "Строитель",
            kind: "build",
            targetId: site.id,
            targetPos: [site.lot.cx, site.lot.cy],
            goal: 1,
            progress: 0,
            status: "active",
            text: "Помочь на стройке",
            what: "Помочь на стройке",
            where: "Изба",
          },
        ],
      },
    };

    const w1 = performFpWork(sim, { kind: "building", id: hunter.id }, 1.0);
    expect(w1.ok).toBe(true);
    if (!w1.ok) return;
    expect(w1.sim.fp!.favors.find((f) => f.id === 1)?.status).toBe("ready");

    const w2 = performFpWork(w1.sim, { kind: "building", id: sawpit.id }, 1.0);
    expect(w2.ok).toBe(true);
    if (!w2.ok) return;
    expect(w2.sim.fp!.favors.find((f) => f.id === 2)?.status).toBe("ready");

    const w3 = performFpWork(w2.sim, { kind: "building", id: tavern.id }, 1.0);
    expect(w3.ok).toBe(true);
    if (!w3.ok) return;
    expect(w3.sim.fp!.favors.find((f) => f.id === 3)?.status).toBe("ready");

    // Stale active build favor on an already-finished building is pruned by syncFirstPerson, while ready favors stay
    const synced = syncFirstPerson(w3.sim);
    expect(synced.fp!.favors.some((f) => f.id === 4)).toBe(false);
    expect(synced.fp!.favors.filter((f) => f.status === "ready")).toHaveLength(3);

    // Turning in completed errands via dialogue increments favorsDone and clears ready favors
    const turnedIn = applyFpTalk(synced, giverId, "turnin");
    expect(turnedIn.ok).toBe(true);
    if (!turnedIn.ok) return;
    expect(turnedIn.sim.fp!.favorsDone).toBe(3);
    expect(turnedIn.sim.fp!.favors).toHaveLength(0);
  });
});
