import { describe, expect, it } from "vitest";
import { BUILDINGS } from "../sim/buildings";
import { emptyGrowth, seedOf } from "../sim/growth";
import { emptyRoads } from "../sim/roads";
import type { Building, ClientState } from "../sim/types";
import { emptyZones } from "../sim/zones";
import { toSnapshot } from "../sim/handler";
import {
  compassCardinal,
  compassMarkers,
  compassTicks,
  findInteractContext,
  focusedCompassMarker,
  fpFavorEntries,
  fpNeedAlerts,
  fpWaypoints,
  randomWorkZone,
  WORK_ZONE_MARGIN,
  WORK_ZONE_MAX_W,
  WORK_ZONE_MIN_W,
  workStrikeScore,
} from "./firstPersonModel";
import { enterFirstPerson, fpViewOf, type FirstPersonFavorView } from "../sim/firstPerson";
import { nearestFreshSpot } from "../sim/fieldWork";

const headingTo = (fx: number, fy: number, tx: number, ty: number) =>
  (((Math.atan2(tx - fx, ty - fy) * 180) / Math.PI) % 360 + 360) % 360;

const NOW = 1_800_000_000_000;

function makeClient(extraBuildings: Building[] = []): ClientState {
  const growth = emptyGrowth(seedOf(NOW), 0);
  const buildings: Record<number, Building> = {};
  for (const b of extraBuildings) buildings[b.id] = b;
  const sim = {
    realTime: NOW,
    gameMinutes: 0,
    roads: emptyRoads(),
    zones: emptyZones(),
    ...growth,
    buildings,
    nextBuildingId: extraBuildings.length + 1,
  };
  const snap = toSnapshot(sim);
  return { ...snap, zones: sim.zones, chronicle: sim.chronicle, finds: sim.finds, articles: sim.articles };
}

function makeBuilding(id: number, template: string, cx: number, cy: number, state: Building["state"] = "active"): Building {
  const t = BUILDINGS[template];
  const hw = t.along / 2;
  const hd = t.deep / 2;
  return {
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
    state,
    labor: t.labor,
    done: state === "active" ? t.labor : 0,
    created: 0,
    paid: true,
    level: 1,
    streak: 0,
  };
}

describe("firstPersonModel", () => {
  it("prioritizes a villager in gaze cone, else nearby building, else camp/wilds", () => {
    const house = makeBuilding(1, "izba", 20, 0, "active");
    const sim = makeClient([house]);

    const talkCtx = findInteractContext(
      { x: 18, y: 0, heading: 90 },
      sim,
      [{ id: 4, x: 20, y: 0, dist: 2, angleDiff: 0 }],
    );
    expect(talkCtx.actions[0].kind).toBe("talk");
    expect(talkCtx.actions[0].residentId).toBe(4);

    const houseCtx = findInteractContext({ x: 19, y: 0, heading: 90 }, sim, []);
    expect(houseCtx.actions).toEqual([]);
    expect(findInteractContext({ x: 20, y: -6, heading: 0 }, sim, []).actions[0]).toMatchObject({ kind: "door", buildingId: house.id });

    const campCtx = findInteractContext({ x: 2, y: 0, heading: 0 }, sim, []);
    expect(campCtx.actions[0].needAction?.kind).toBe("eat");

    const wildCtx = findInteractContext({ x: 200, y: 200, heading: 0 }, sim, []);
    expect(wildCtx.actions).toEqual([]);
    const tree = findInteractContext({
      x: 200, y: 200, heading: 0, brushwood: { x: 200, y: 203, hitX: 200, hitY: 202.75, dist: 2.75 },
    }, sim, []);
    expect(tree.actions.map(a => a.workTarget)).toEqual([{ kind: "brushwood", x: 200, y: 203, hitX: 200, hitY: 202.75 }]);
    const plant = findInteractContext({ x: 200, y: 200, heading: 0, wildFood: { id: 33, kind: "mushrooms", dist: 2 } }, sim, []);
    expect(plant.actions[0].workTarget).toEqual({ kind: "forage", patchId: 33 });
  });

  it("maps recipe workplaces, construction sites, and dig sites from rules", () => {
    const site = makeBuilding(1, "sawpit", 30, 0, "building");
    const activeSaw = makeBuilding(2, "sawpit", 60, 0, "active");
    const dig = makeBuilding(3, "dig", 90, 0, "active");
    const sim = makeClient([site, activeSaw, dig]);

    expect(findInteractContext({ x: 30, y: 0, heading: 0 }, sim, []).actions[0].workTarget).toEqual({ kind: "building", id: 1 });
    expect(findInteractContext({ x: 60, y: 0, heading: 0 }, sim, []).actions[0].workTarget).toEqual({ kind: "building", id: 2 });
    expect(findInteractContext({ x: 90, y: 0, heading: 0 }, sim, []).actions[0].workTarget).toEqual({ kind: "building", id: 3 });
  });

  it("computes compass cardinals, waypoints, need alerts, and minigame scores", () => {
    expect(compassCardinal(0)).toBe("С");
    expect(compassCardinal(90)).toBe("В");
    expect(compassCardinal(225)).toBe("ЮЗ");

    const raw = {
      realTime: NOW,
      gameMinutes: 0,
      roads: emptyRoads(),
      zones: emptyZones(),
      ...emptyGrowth(seedOf(NOW), 0),
    };
    const ent = enterFirstPerson(raw);
    if (!ent.ok) throw new Error("enter failed");
    const fp = fpViewOf(ent.sim)!;
    const client = makeClient();
    const wps = fpWaypoints({ x: 0, y: -20, heading: 0 }, client, fp);
    expect(wps[0].dist).toBe(20);
    expect(wps[0].dirText).toBe("прямо");

    const alerts = fpNeedAlerts({ food: 15, rest: 10, social: 20, warmth: 5 }, -5, client.stock);
    expect(alerts.length).toBe(4);

    expect(workStrikeScore(0.5, 0.35, 0.65)).toEqual({ hit: true, quality: 1.4 });
    expect(workStrikeScore(0.1, 0.35, 0.65)).toEqual({ hit: false, quality: 0.9 });
  });

  it("offers felling on standing timber, replanting on felled stumps, and sapling info while growing", () => {
    const wc: Building = {
      ...makeBuilding(1, "woodcutter", 60, 0, "active"),
      site: { forest: 0.9, water: 0, rock: 0 },
    };
    const sim = makeClient([wc]);

    // Standing timber inside woodcutter reach while aiming at the fresh spot
    const spot = nearestFreshSpot(sim, wc, 60, 40)!;
    const standCtx = findInteractContext({ x: 60, y: 40, heading: headingTo(60, 40, spot[0], spot[1]) }, sim, []);
    expect(standCtx.actions[0].workTarget?.kind).toBe("fieldExtract");

    // Depleted patch under foot -> plant saplings
    const withFelled: ClientState = {
      ...sim,
      fieldPatches: [{ id: 1, kind: "forestry", buildingId: 1, x: 60, y: 40, r: 9.5, phase: "depleted", progress: 0, at: 0 }],
    };
    const felledCtx = findInteractContext({ x: 60, y: 40, heading: 0 }, withFelled, []);
    expect(felledCtx.actions.map(a => a.workTarget)).toEqual([{ kind: "fieldTend", patchId: 1 }]);

    // Woodcutter yard also offers [R] tending when depleted coupes exist
    const yardCtx = findInteractContext({ x: 60, y: 0, heading: 0 }, withFelled, []);
    expect(yardCtx.actions.some((a) => a.key === "R" && a.workTarget?.kind === "fieldTend")).toBe(true);

    // Recovering sapling patch shows growth %
    const withGrowing: ClientState = {
      ...sim,
      fieldPatches: [{ id: 1, kind: "forestry", buildingId: 1, x: 60, y: 40, r: 9.5, phase: "recovering", progress: 0.45, at: 0 }],
    };
    const growCtx = findInteractContext({ x: 60, y: 40, heading: 0 }, withGrowing, []);
    expect(growCtx.subtitle).toContain("45 %");
  });

  it("offers shoreline fishing, trap-setting on depleted fishing spots, and ice-hole labels in winter", () => {
    const pier: Building = {
      ...makeBuilding(1, "fisher", 60, 0, "active"),
      site: { forest: 0, water: 0.7, rock: 0 },
    };
    const sim = makeClient([pier]);

    const fishSpot = nearestFreshSpot(sim, pier, 60, 24)!;
    const freshCtx = findInteractContext({ x: 60, y: 24, heading: headingTo(60, 24, fishSpot[0], fishSpot[1]) }, sim, []);
    expect(freshCtx.actions[0].workTarget?.kind).toBe("fieldExtract");

    const withFished: ClientState = {
      ...sim,
      fieldPatches: [{ id: 1, kind: "fishing", buildingId: 1, x: 60, y: 36, r: 6.5, phase: "depleted", progress: 0, at: 0 }],
    };
    const depletedCtx = findInteractContext({ x: 60, y: 24, heading: 0 }, withFished, []);
    expect(depletedCtx.actions[0].workTarget).toEqual({ kind: "fieldTend", patchId: 1 });

    const pierCtx = findInteractContext({ x: 60, y: 0, heading: 0 }, withFished, []);
    expect(pierCtx.actions.some((a) => a.key === "R" && a.workTarget?.kind === "fieldTend")).toBe(true);

    const winterHole: ClientState = {
      ...sim,
      weather: { ...sim.weather, ice: 0.8 },
      fieldPatches: [{ id: 1, kind: "fishing", buildingId: 1, x: 60, y: 36, r: 6.5, phase: "recovering", progress: 0.6, at: 0 }],
    };
    const holeCtx = findInteractContext({ x: 60, y: 24, heading: 0 }, winterHole, []);
    expect(holeCtx.title).toMatch(/Лунка|Ice-fishing/);
    expect(holeCtx.subtitle).toContain("60 %");
  });

  it("computes Skyrim compass ticks, clamped quest markers, focused readout, and errand turn-in prompts", () => {
    const house = makeBuilding(1, "izba", 20, 0, "active");
    const saw = makeBuilding(2, "sawpit", 0, 50, "active");
    const sim = makeClient([house, saw]);
    const raw = {
      realTime: NOW,
      gameMinutes: 0,
      roads: emptyRoads(),
      zones: emptyZones(),
      ...emptyGrowth(seedOf(NOW), 0),
    };
    const ent = enterFirstPerson(raw);
    if (!ent.ok) throw new Error("enter failed");
    const baseFp = fpViewOf(ent.sim)!;

    // Facing North (0°): North tick is centered at 50%, East (90°) is outside +/-75°
    const ticks = compassTicks(0);
    const north = ticks.find((t) => t.deg === 0);
    expect(north?.pct).toBeCloseTo(50, 4);
    expect(north?.major).toBe(true);
    expect(ticks.some((t) => t.deg === 90)).toBe(false);

    const activeFavor: FirstPersonFavorView = {
      id: 1,
      fromId: 77,
      fromName: "Пётр Кузнецов",
      fromRole: "Плотник",
      kind: "work",
      targetId: saw.id,
      targetPos: [saw.lot.cx, saw.lot.cy],
      goal: 1,
      progress: 0,
      status: "active",
      text: "Подсобить на лесопилке",
      what: "Подсобить на лесопилке",
      where: "«Лесопилка»",
      fromHomeId: house.id,
      fromJobId: saw.id,
      turnInPos: [saw.lot.cx, saw.lot.cy],
      turnInPlace: "у «Лесопилка»",
    };
    const readyFavor: FirstPersonFavorView = {
      ...activeFavor,
      id: 2,
      fromId: 88,
      fromName: "Анна Соколова",
      status: "ready",
      progress: 1,
      turnInPos: [house.lot.cx, house.lot.cy],
      turnInPlace: "у дома",
    };

    const fpWithFavors = { ...baseFp, favors: [activeFavor, readyFavor] };
    // Facing North (0°) from (0, 0): active favor at (0, 50) is straight ahead; ready favor at (20, 0) is at +90° (clamped right)
    const markers = compassMarkers({ x: 0, y: 0, heading: 0 }, sim, fpWithFavors, (id) => (id === 88 ? [-20, 0] : null));
    const activeM = markers.find((m) => m.id === "favor-active-1");
    const readyM = markers.find((m) => m.id === "favor-ready-2");
    expect(activeM?.pct).toBeCloseTo(50, 4);
    expect(readyM?.clamped).toBe(true);
    expect(readyM?.pct).toBe(3); // clamped left because live walker pos (-20, 0) is -90° from North

    const focused = focusedCompassMarker(markers);
    expect(focused?.id).toBe("favor-active-1");

    const entries = fpFavorEntries({ x: 0, y: 0 }, sim, fpWithFavors, (id) => (id === 88 ? [-20, 0] : null));
    expect(entries).toHaveLength(2);
    expect(entries[0].whereDist).toBe(50);
    expect(entries[1].turnInDist).toBe(20);

    // Standing near giver's house offers a turn-in call action alongside house needs
    const nearHouse = findInteractContext({ x: 19, y: 0, heading: 90 }, sim, [], fpWithFavors);
    expect(nearHouse.actions.some((a) => a.kind === "talk" && a.residentId === 88)).toBe(true);

    // Standing directly in front of the ready favor giver shows their name & turn-in action
    const nearWalker = findInteractContext(
      { x: 0, y: 0, heading: 0 },
      sim,
      [{ id: 88, x: 0, y: 2, dist: 2, angleDiff: 0 }],
      fpWithFavors,
    );
    expect(nearWalker.title).toBe("Анна Соколова");
    expect(nearWalker.actions[0].icon).toBe("check");

    // Moving passer-by at 6 m ahead can be hailed, while a stationary villager at 6 m is out of reach
    const movingHail = findInteractContext(
      { x: 0, y: 0, heading: 0 },
      sim,
      [{ id: 99, x: 0, y: 6, dist: 6, angleDiff: 0, moving: true }],
      fpWithFavors,
    );
    expect(movingHail.actions[0].kind).toBe("talk");
    expect(movingHail.actions[0].label).toMatch(/Окликнуть|Hail/);

    const staticFar = findInteractContext(
      { x: 0, y: 0, heading: 0 },
      sim,
      [{ id: 99, x: 0, y: 6, dist: 6, angleDiff: 0, moving: false }],
      fpWithFavors,
    );
    expect(staticFar.actions.some((a) => a.kind === "talk" && a.residentId === 99)).toBe(false);
  });

  it("attaches disabledReason and disabledTag on recovery actions and wells when full or on cooldown", () => {
    const house = makeBuilding(1, "izba", 20, 0, "active");
    const tavern = makeBuilding(2, "tavern", 50, 0, "active");
    const well = makeBuilding(3, "well", 80, 0, "active");
    const sim = makeClient([house, tavern, well]);
    const raw = {
      realTime: NOW,
      gameMinutes: 0,
      roads: emptyRoads(),
      zones: emptyZones(),
      ...emptyGrowth(seedOf(NOW), 0),
    };
    const ent = enterFirstPerson(raw);
    if (!ent.ok) throw new Error("enter failed");
    const baseFp = fpViewOf(ent.sim)!;

    // Full needs -> eat, rest, sleep, warm, socialize are disabled with tags
    const fullHouseCtx = findInteractContext({ x: 19, y: 0, heading: 90 }, sim, [], baseFp);
    for (const a of fullHouseCtx.actions) {
      expect(a.disabledReason).toBeTruthy();
      expect(a.disabledTag).toBeTruthy();
    }
    const fullTavernCtx = findInteractContext({ x: 49, y: 0, heading: 90 }, sim, [], baseFp);
    for (const a of fullTavernCtx.actions) {
      expect(a.disabledReason).toBeTruthy();
      expect(a.disabledTag).toBeTruthy();
    }

    // Hungry/tired/lonely/cold with active cooldowns -> disabledReason shows cooldown wait, cleared when expired
    const needyFp = {
      ...baseFp,
      needs: { food: 20, rest: 20, social: 20, warmth: 20 },
      cooldowns: { eat: 90, rest: 60, sleep: 120, warm: 30, socialize: 180, well: 45 },
    };
    const cdHouseCtx = findInteractContext({ x: 19, y: 0, heading: 90 }, sim, [], needyFp);
    for (const a of cdHouseCtx.actions) {
      expect(a.disabledReason).toBeTruthy();
      expect(a.disabledTag).toBeTruthy();
    }
    const cdTavernCtx = findInteractContext({ x: 49, y: 0, heading: 90 }, sim, [], needyFp);
    expect(cdTavernCtx.actions.find((a) => a.needAction?.kind === "socialize")?.disabledTag).toBeTruthy();
    const cdWellCtx = findInteractContext({ x: 79, y: 0, heading: 90 }, sim, [], needyFp);
    expect(cdWellCtx.actions[0].disabledReason).toBeTruthy();
    expect(cdWellCtx.actions[0].disabledTag).toBeTruthy();

    // Once gameMinutes advances past all cooldowns, all actions are enabled again
    const laterSim = { ...sim, gameMinutes: 200 };
    const readyHouseCtx = findInteractContext({ x: 19, y: 0, heading: 90 }, laterSim, [], needyFp);
    for (const a of readyHouseCtx.actions) {
      expect(a.disabledReason).toBeUndefined();
      expect(a.disabledTag).toBeUndefined();
    }
    const readyTavernCtx = findInteractContext({ x: 49, y: 0, heading: 90 }, laterSim, [], needyFp);
    expect(readyTavernCtx.actions.find((a) => a.needAction?.kind === "socialize")?.disabledReason).toBeUndefined();
    const readyWellCtx = findInteractContext({ x: 79, y: 0, heading: 90 }, laterSim, [], needyFp);
    expect(readyWellCtx.actions[0].disabledReason).toBeUndefined();
  });

  it("offers work action on tavern/store when an active work favor targets it, and randomizes a smaller minigame zone", () => {
    const tavern = makeBuilding(2, "tavern", 50, 0, "active");
    const sim = makeClient([tavern]);
    const raw = {
      realTime: NOW,
      gameMinutes: 0,
      roads: emptyRoads(),
      zones: emptyZones(),
      ...emptyGrowth(seedOf(NOW), 0),
    };
    const ent = enterFirstPerson(raw);
    if (!ent.ok) throw new Error("enter failed");
    const baseFp = fpViewOf(ent.sim)!;

    const workFavor: FirstPersonFavorView = {
      id: 10,
      fromId: 77,
      fromName: "Иван",
      fromRole: "Трактирщик",
      kind: "work",
      targetId: tavern.id,
      targetPos: [tavern.lot.cx, tavern.lot.cy],
      goal: 1,
      progress: 0,
      status: "active",
      text: "Подсобить в таверне",
      what: "Подсобить в таверне",
      where: "Таверна",
      fromHomeId: null,
      fromJobId: tavern.id,
      turnInPos: [tavern.lot.cx, tavern.lot.cy],
      turnInPlace: "у Таверны",
    };
    const ctx = findInteractContext({ x: 49, y: 0, heading: 90 }, sim, [], { ...baseFp, favors: [workFavor] });
    expect(ctx.actions.some((a) => a.kind === "work" && a.workTarget?.kind === "building" && a.workTarget.id === tavern.id)).toBe(true);

    // Minigame target zone is smaller (10-16%) and varies across rng values within margins
    const zMin = randomWorkZone(() => 0);
    const zMid = randomWorkZone(() => 0.5);
    const zMax = randomWorkZone(() => 0.999);
    for (const z of [zMin, zMid, zMax]) {
      const w = z.hi - z.lo;
      expect(w).toBeGreaterThanOrEqual(WORK_ZONE_MIN_W - 1e-6);
      expect(w).toBeLessThanOrEqual(WORK_ZONE_MAX_W + 1e-6);
      expect(z.lo).toBeGreaterThanOrEqual(WORK_ZONE_MARGIN - 1e-6);
      expect(z.hi).toBeLessThanOrEqual(1 - WORK_ZONE_MARGIN + 1e-6);
    }
    expect(zMin.lo).not.toBeCloseTo(zMax.lo, 3);
  });

  it("requires direct aiming at villagers, buildings, unfinished roads, and camp hearth", () => {
    const house = makeBuilding(1, "izba", 20, 0, "active");
    const sim = makeClient([house]);
    sim.roads = {
      nodes: { 1: { id: 1, x: 50, y: 5 }, 2: { id: 2, x: 50, y: -5 } },
      edges: { 10: { id: 10, a: 1, b: 2, kind: "dirt", length: 10, labor: 10, done: 0 } },
      nextId: 20,
    };

    // Villager to the side (angleDiff 45 > 18) is ignored; villager straight ahead (angleDiff 5) is targeted
    const sideWalker = findInteractContext(
      { x: 10, y: 0, heading: 0 },
      sim,
      [{ id: 4, x: 12, y: 2, dist: 2.8, angleDiff: 45 }],
    );
    expect(sideWalker.isWilds).toBe(true);
    const aimedWalker = findInteractContext(
      { x: 10, y: 0, heading: 45 },
      sim,
      [{ id: 4, x: 12, y: 2, dist: 2.8, angleDiff: 5 }],
    );
    expect(aimedWalker.actions[0].kind).toBe("talk");

    // Standing beside house at (13, 0): looking north (0°) ignores house; looking east (90°) targets house
    const awayHouse = findInteractContext({ x: 13, y: 0, heading: 0 }, sim, []);
    expect(awayHouse.isWilds).toBe(true);
    const aimedHouse = findInteractContext({ x: 13, y: 0, heading: 90 }, sim, []);
    expect(aimedHouse.isWilds).not.toBe(true);
    expect(aimedHouse.actions).toEqual([]);

    // Standing beside unfinished road at (46, 0): looking west (270°) ignores road; looking east (90°) targets road
    const awayRoad = findInteractContext({ x: 46, y: 0, heading: 270 }, sim, []);
    expect(awayRoad.isWilds).toBe(true);
    const aimedRoad = findInteractContext({ x: 46, y: 0, heading: 90 }, sim, []);
    expect(aimedRoad.actions[0].workTarget).toEqual({ kind: "road", id: 10 });

    // Standing 5 m south of camp hearth (0, -5): looking south (180°) ignores camp; looking north (0°) targets camp
    const awayCamp = findInteractContext({ x: 0, y: -5, heading: 180 }, sim, []);
    expect(awayCamp.isWilds).toBe(true);
    const aimedCamp = findInteractContext({ x: 0, y: -5, heading: 0 }, sim, []);
    expect(aimedCamp.actions[0].needAction?.kind).toBe("eat");
  });
});
