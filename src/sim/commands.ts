import {recallCaravan} from "./caravans";
import { applyInventory } from "./inventoryActions";
import { foreignPolygon, foreignRoads, FOREIGN_BLOCK } from './neighborCollision';
import { canEditRegionalRoad, findRegionalSegment, MAX_REMOVED_LINKS, REGIONAL_TOO_FAR, removedLinkSet } from "./regionalRoadAccess";
import { makeFrame } from "../world/frame";
import { refreshServices } from "./coverage";
import { BUILDINGS } from "./buildings";
import { addArticles } from "./articles";
import { isCleared, nextClearingId, validateClearing } from "./clearing";
import { loseSite } from "./restore";
import { orderDig, orderStreetDig } from "./digging";
import { applyStroke, cancelPlans, planStroke, roadSpans, strokeTemplate, type StrokeSpan } from "./stroke";
import { returnFind, useFind } from "./items";
import { arrangeExhibitions, museumDaily, setExhibition } from "./museum";
import { cancelResearch, queueResearch, startResearch } from "./research";
import { lockReason } from "./tech";
import { callSettlers, callToloka, chooseHeadCmd, setAdultSchool, setFormCmd, setJobPriority, setPriority, setRations, setSchedule, setStaff, setTermCmd, setTrade, grantSupplies, nameStall } from "./leverCmds";
import { keepRevealed, recordFinds } from "./excavation";
import { canPlace, canPlaceOnFoundation, placeOnFoundation, placeBuilding, reconcile } from "./growth";
import { burningStructures, rebalanceJobs, syncPeople } from "./people";
import { pruneFieldWork } from "./fields";
import { dispatchBuckets } from "./bucketCrew";
import { fireDepotRadius, validFireDepotRadius } from "./fireDepotRadius";
import { L } from "../i18n";
import type { Cmd } from "./protocol";
import { addRoad, effectiveSpans, finishedRoadsChanged, removeEdge, ROAD_KINDS, spanReason, upgradeRoads } from "./roads";
import { nextFieldId, regenerateCells, validateField } from "./zones";
import { step } from "./clock";
import { pruneFieldPatches } from "./fieldWork";
import { enterFirstPerson, exitFirstPerson, finishFpSleep, performFpNeed, performFpWork, syncFirstPerson, updateFpMove, useFpDoor } from "./firstPerson";
import { applyFpTalk } from "./dialogue";
import { playerWildlife } from "./wildlifeFight";
import type { Clearing, DialogueTopicId, Field, FpNeedAction, FpWorkTarget, RoadGraph, RoadHouses, SimState, Site, ZoneState } from "./types";

export const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

// Cells are derived data: rebuild them so saves without them (or with stale ones) are consistent.
export function rezone(z: ZoneState, roads: RoadGraph, fields: Field[]): ZoneState {
  return { ...z, fields, cells: regenerateCells(roads, fields, z.terrain), rev: z.rev + 1 };
}

// What one command yields: a new sim state, or the reason the player sees. Road commands also carry the road-laying
// queue (`roads` marks them), placeStroke the ids of what it laid; `unchanged` says nothing new came of the command
// (no snapshot, no save).
export type CmdOutcome =
  | { ok: true; sim: SimState; roads?: true; roadHouses?: RoadHouses[]; ids?: number[]; unchanged?: true; detail?: string }
  | { ok: false; reason: string };

// Applies one command of the protocol to the sim state. Session-level commands (setCityIdentity, the admin panel) and
// the free-finish rule stay in handler.ts; everything a player sends goes through the domain's own rules here.
export function applyCmd(sim: SimState, cmd: Cmd, roadHouses: RoadHouses[] | undefined, firstPersonEnabled = false): CmdOutcome {
  if (cmd.type === "inventory") return applyInventory(sim,cmd.op);
  const roads = sim.roads;
  const z = sim.zones;
  let next: RoadGraph = roads;
  let prod = sim.prod;
  let zones: ZoneState;
  if(cmd.type==="recallCaravan"){
    const state=recallCaravan(sim,cmd.id);return state?{ok:true,sim:state}:{ok:false,reason:L("Этот караван нельзя отозвать","This caravan cannot be recalled")};
  }
  if (cmd.type === "addRoad") {
    const bad = validateAddRoad(cmd);
    if (bad) return { ok: false, reason: bad };
    const locked = lockReason(sim, cmd.kind);
    if (locked) return { ok: false, reason: locked };
    const tooLong = cmd.span === undefined ? null : spanReason(cmd.kind, cmd.span, effectiveSpans(sim.progress));
    if (tooLong) return { ok: false, reason: tooLong };
    const r = addRoad(roads, cmd.pts, cmd.kind, cmd.snapTol, cmd.labor, cmd.shape);
    if (!r.ok) return { ok: false, reason: r.reason };
    if (cmd.shape && (!cmd.verified || cmd.verified.length !== r.path.length || r.path.some((p,i)=>Math.hypot(p[0]-cmd.verified![i][0],p[1]-cmd.verified![i][1])>1e-5)))
      return {ok:false,reason:L("Дороги изменились, повторите построение", "Roads changed; please draw again")};
    if (foreignRoads(sim.region,r.graph,r.added)) return {ok:false,reason:FOREIGN_BLOCK()};
    next = r.graph;
    zones = rezone(z, next, z.fields);
    let queued = roadHouses;
    if (queued && r.splits.size) queued = queued.map((h) => ({ ...h, edges: h.edges.flatMap((id) => r.splits.get(id) ?? [id]) }));
    const t = cmd.houses ? strokeTemplate(cmd.houses.template) : null;
    // a house template the town cannot build yet leaves the road without them
    if (t && !(lockReason(sim, t.zone) ?? lockReason(sim, t.id))) {
      queued = [...(queued ?? []), { edges: r.added, template: t.id, only: cmd.houses?.onlyFoundations === true }];
    }
    roadHouses = queued;
  } else if (cmd.type === "upgradeRoad") {
    const bad = validateUpgradeRoad(cmd);
    if (bad) return { ok: false, reason: bad };
    const locked = lockReason(sim, cmd.kind);
    if (locked) return { ok: false, reason: locked };
    const tooLong = cmd.span === undefined ? null : spanReason(cmd.kind, cmd.span, effectiveSpans(sim.progress));
    if (tooLong) return { ok: false, reason: tooLong };
    const r = upgradeRoads(roads, cmd.edges, cmd.kind, cmd.labor);
    if (!r.ok) return { ok: false, reason: r.reason };
    if (foreignRoads(sim.region,r.graph,cmd.edges,cmd.kind)) return {ok:false,reason:FOREIGN_BLOCK()};
    next = r.graph;
    zones = rezone(z, next, z.fields);
  } else if (cmd.type === "removeRoad") {
    if (!Object.hasOwn(roads.edges, cmd.edgeId)) return { ok: false, reason: L("Участок уже убран", "The section is already removed") };
    next = removeEdge(roads, cmd.edgeId);
    zones = rezone(z, next, z.fields);
  } else if (cmd.type === "claimRegionalRoad") {
    if (!Array.isArray(cmd.a) || cmd.a.length !== 2 || !Array.isArray(cmd.b) || cmd.b.length !== 2 || !cmd.a.every(finite) || !cmd.b.every(finite)) {
      return { ok: false, reason: L("Некорректный участок", "Invalid section") };
    }
    if (!sim.region?.origin) return { ok: false, reason: L("Региональная дорога недоступна", "Regional road unavailable") };
    const f = makeFrame(sim.region.origin[1], sim.region.origin[0]);
    const mx = (cmd.a[0] + cmd.b[0]) / 2, my = (cmd.a[1] + cmd.b[1]) / 2;
    const seg = findRegionalSegment(sim.region, f, mx, my, 8, true);
    if (!seg) return { ok: false, reason: L("Участок дороги не найден", "Road section not found") };
    if (!canEditRegionalRoad(sim, (seg.a[0] + seg.b[0]) / 2, (seg.a[1] + seg.b[1]) / 2)) return { ok: false, reason: REGIONAL_TOO_FAR() };
    const len = Math.hypot(seg.b[0] - seg.a[0], seg.b[1] - seg.a[1]);
    const labor = Math.max(1, Math.round(len * ROAD_KINDS[seg.level].labor * 100) / 100);
    const added = addRoad(roads, [seg.a, seg.b], seg.level, 1, [labor]);
    if (!added.ok) return { ok: false, reason: added.reason };
    const edges = { ...added.graph.edges };
    for (const id of added.added) {
      const e = edges[id];
      if (e) edges[id] = { ...e, done: e.labor };
    }
    next = { ...added.graph, edges };
    zones = rezone(z, next, z.fields);
  } else if (cmd.type === "removeRegionalRoad") {
    if (!Array.isArray(cmd.a) || cmd.a.length !== 2 || !Array.isArray(cmd.b) || cmd.b.length !== 2 || !cmd.a.every(finite) || !cmd.b.every(finite)) {
      return { ok: false, reason: L("Некорректный участок", "Invalid section") };
    }
    if (!sim.region?.origin) return { ok: false, reason: L("Региональная дорога недоступна", "Regional road unavailable") };
    const f = makeFrame(sim.region.origin[1], sim.region.origin[0]);
    const mx = (cmd.a[0] + cmd.b[0]) / 2, my = (cmd.a[1] + cmd.b[1]) / 2;
    const seg = findRegionalSegment(sim.region, f, mx, my, 8, false);
    if (!seg) return { ok: false, reason: L("Участок дороги уже убран", "Road section already removed") };
    if (!canEditRegionalRoad(sim, (seg.a[0] + seg.b[0]) / 2, (seg.a[1] + seg.b[1]) / 2)) return { ok: false, reason: REGIONAL_TOO_FAR() };
    const removed = removedLinkSet(sim.region);
    if (removed.has(seg.key)) return { ok: true, sim, unchanged: true };
    if (removed.size >= MAX_REMOVED_LINKS) return { ok: false, reason: L("Достигнут лимит удалённых участков", "Removed section limit reached") };
    removed.add(seg.key);
    const region = { ...sim.region, removedLinks: [...removed] };
    return { ok: true, sim: { ...sim, region } };
  } else if (cmd.type === "addField") {
    const v = validateField(cmd.pts, roads, z.fields, Object.values(sim.buildings).map((b) => b.footprint));
    if (!v.ok) return { ok: false, reason: v.reason };
    if (foreignPolygon(sim.region,v.pts)) return {ok:false,reason:FOREIGN_BLOCK()};
    zones = rezone(z, roads, [...z.fields, { id: nextFieldId(z.fields), pts: v.pts, area: v.area }]);
  } else if (cmd.type === "removeField") {
    if (!z.fields.some((f) => f.id === cmd.id)) return { ok: false, reason: L("Поле уже убрано", "The field is already removed") };
    zones = rezone(z, roads, z.fields.filter((f) => f.id !== cmd.id));
    const fields = pruneFieldWork(zones.fields, prod.fields);
    if (fields !== prod.fields) prod = { ...prod, fields };
  } else if (cmd.type === "addClearing") {
    const v = validateClearing(cmd.pts, cmd.forest, roads, z.fields, sim.clearings);
    if (!v.ok) return { ok: false, reason: v.reason };
    if (foreignPolygon(sim.region,v.pts)) return {ok:false,reason:FOREIGN_BLOCK()};
    const c: Clearing = { id: nextClearingId(sim.clearings), pts: v.pts, area: v.area, forest: cmd.forest, labor: v.labor, done: 0 };
    const clearings = [...sim.clearings, c];
    return { ok: true, sim: { ...sim, clearings, fieldPatches: pruneFieldPatches({ ...sim, clearings }) } };
  } else if (cmd.type === "removeClearing") {
    const c = sim.clearings.find((x) => x.id === cmd.id);
    if (!c) return { ok: false, reason: L("Вырубка уже убрана", "The clearing is already removed") };
    if (isCleared(c)) return { ok: false, reason: L("Участок уже расчищен", "The area is already cleared") };
    return { ok: true, sim: { ...sim, clearings: sim.clearings.filter((x) => x !== c) } }; // logs already made stay in the stock
  } else if (cmd.type === "placeBuilding") {
    const t = typeof cmd.template === "string" && Object.hasOwn(BUILDINGS, cmd.template) ? BUILDINGS[cmd.template] : null;
    if (!t) return { ok: false, reason: L("Это здание нельзя поставить", "This building can’t be placed") };
    const locked = lockReason(sim, t.zone) ?? lockReason(sim, t.id);
    if (locked) return { ok: false, reason: locked };
    if (!Number.isInteger(cmd.edge) || !Number.isInteger(cmd.i) || (cmd.side !== 1 && cmd.side !== -1) || !validSite(cmd.site)) {
      return { ok: false, reason: L("Некорректное место", "Invalid place") };
    }
    const ok = canPlace(sim, t, cmd.edge, cmd.side, cmd.i, cmd.site);
    if (!ok.ok) return { ok: false, reason: ok.reason };
    const placed = placeBuilding(sim, t, cmd.edge, cmd.side, cmd.i, cmd.site);
    return { ok: true, sim: { ...placed, fieldPatches: pruneFieldPatches(placed) } };
  } else if (cmd.type === "placeOnFoundation") {
    const t = typeof cmd.template === "string" && Object.hasOwn(BUILDINGS, cmd.template) ? BUILDINGS[cmd.template] : null;
    if (!t) return { ok: false, reason: L("Это здание нельзя поставить", "This building can’t be placed") };
    const locked = lockReason(sim, t.zone) ?? lockReason(sim, t.id);
    if (locked) return { ok: false, reason: locked };
    if (typeof cmd.foundationId !== "string") return { ok: false, reason: L("Некорректное место", "Invalid place") };
    const ok = canPlaceOnFoundation(sim, t, cmd.foundationId);
    if (!ok.ok) return { ok: false, reason: ok.reason };
    const placed = placeOnFoundation(sim, t, cmd.foundationId);
    return { ok: true, sim: { ...placed, fieldPatches: pruneFieldPatches(placed) } };
  } else if (cmd.type === "placeStroke") {
    const t = strokeTemplate(cmd.template);
    if (!t) return { ok: false, reason: L("Это здание нельзя поставить", "This building can’t be placed") };
    const locked = lockReason(sim, t.zone) ?? lockReason(sim, t.id);
    if (locked) return { ok: false, reason: locked };
    if (!validSpans(cmd.spans) || (cmd.drop !== undefined && !validKeys(cmd.drop)) || (cmd.keep !== undefined && !validKeys(cmd.keep))) return { ok: false, reason: L("Некорректное место", "Invalid place") };
    const plan = planStroke(sim, t, cmd.spans, cmd.onlyFoundations === true, true);
    const drop = new Set(cmd.drop ?? []);
    const keep = cmd.keep && new Set(cmd.keep);
    const r = applyStroke(sim, plan.items.filter((it) => (!keep || keep.has(it.key)) && !drop.has(it.key)));
    if (r.placed === 0) return { ok: false, reason: plan.skipped[0]?.reason ?? plan.rejected?.[0]?.reason ?? L("Вдоль дороги здесь нет места", "No room along the road here") };
    const ids: number[] = [];
    for (let b = sim.nextBuildingId; b < r.sim.nextBuildingId; b++) ids.push(b);
    return { ok: true, sim: { ...r.sim, fieldPatches: pruneFieldPatches(r.sim) }, ids };
  } else if (cmd.type === "cancelStroke") {
    if (!Array.isArray(cmd.ids) || cmd.ids.length > 10_000 || !cmd.ids.every((x) => Number.isInteger(x))) return { ok: false, reason: L("Некорректные здания", "Invalid buildings") };
    const r = cancelPlans(sim, cmd.ids);
    if (r.removed === 0) return { ok: false, reason: L("Отменять нечего: стройка уже началась", "Nothing to undo: work has already started") };
    return { ok: true, sim: refreshServices(syncPeople(r.sim)) };
  } else if (cmd.type === "returnFind" || cmd.type === "useFind" || cmd.type === "setExhibition" || cmd.type === "arrangeExhibitions") {
    const r = cmd.type === "returnFind" ? returnFind(sim, cmd.id) : cmd.type === "useFind" ? useFind(sim, cmd.id) : cmd.type === "setExhibition" ? setExhibition(sim, cmd.building, cmd.hall, cmd.theme) : arrangeExhibitions(sim);
    if (!r.ok) return { ok: false, reason: r.reason };
    return { ok: true, sim: museumDaily(r.sim) }; // the halls show what changed at once
  } else if (cmd.type === "digFoundation" || cmd.type === "digStreet") {
    const r = cmd.type === "digFoundation" ? orderDig(sim, cmd.foundationId) : orderStreetDig(sim, cmd.streetId);
    if (!r.ok) return { ok: false, reason: r.reason };
    if (Object.values(r.sim.buildings).some(b=>!sim.buildings[b.id]&&foreignPolygon(sim.region,b.footprint))) return {ok:false,reason:FOREIGN_BLOCK()};
    return { ok: true, sim: r.sim };
  } else if (cmd.type === "setFireDepotRadius") {
    const b = sim.buildings[cmd.id];
    if (!Number.isInteger(cmd.id) || !b || !BUILDINGS[b.template]?.fireDepot || !validFireDepotRadius(cmd.radius)) {
      return { ok: false, reason: L("Недопустимый радиус пожарного депо", "Invalid fire depot radius") };
    }
    if (fireDepotRadius(b) === cmd.radius) return { ok: true, sim, unchanged: true };
    return { ok: true, sim: dispatchBuckets({ ...sim, buildings: { ...sim.buildings, [b.id]: { ...b, fireRadius: cmd.radius } } }) };
  } else if (cmd.type === "setFireResponse") {
    if (typeof cmd.on !== "boolean") return { ok: false, reason: L("Некорректный режим тушения", "Invalid fire response setting") };
    if ((sim.weather.fireResponse !== false) === cmd.on) return { ok: true, sim, unchanged: true };
    return { ok: true, sim: dispatchBuckets({ ...sim, weather: { ...sim.weather, fireResponse: cmd.on } }) };
  } else if (cmd.type === "setFirePriority") {
    const current = sim.weather.fire;
    const id = cmd.id;
    if (!current || (id !== null && (!Number.isInteger(id) || id <= 0 ||
        (current.structureId !== id && !current.neighbors?.some(p => p.structureId === id))))) {
      return { ok: false, reason: L("Здание уже не горит", "The building is no longer burning") };
    }
    const fire = { ...current };
    if (id === null) delete fire.priority;
    else fire.priority = id;
    return { ok: true, sim: dispatchBuckets({ ...sim, weather: { ...sim.weather, fire } }) };
  } else if (cmd.type === "recordFinds") {
    const r = recordFinds(sim, cmd);
    if (!r.ok) return { ok: false, reason: r.reason };
    if (r.sim === sim) return { ok: true, sim, unchanged: true }; // nothing new: no save
    return { ok: true, sim: r.sim };
  } else if (cmd.type === "addArticles") {
    const r = addArticles(sim, cmd);
    if (!r.ok) return { ok: false, reason: r.reason };
    if (r.sim === sim) return { ok: true, sim, unchanged: true }; // nothing new: no save
    return { ok: true, sim: r.sim };
  } else if (cmd.type === "setPriority" || cmd.type === "callToloka" || cmd.type === "setSchedule" || cmd.type === "setRations" || cmd.type === "setAdultSchool" || cmd.type === "callSettlers" || cmd.type === "grantSupplies" || cmd.type === "setJobPriority" || cmd.type === "setStaff" || cmd.type === "setTrade" || cmd.type === "nameStall" || cmd.type === "chooseHead" || cmd.type === "setGovForm" || cmd.type === "setTerm") {
    const r =
      cmd.type === "setPriority" ? setPriority(sim, cmd.key)
      : cmd.type === "callToloka" ? callToloka(sim, cmd.key)
      : cmd.type === "setSchedule" ? setSchedule(sim, cmd.strada)
      : cmd.type === "setRations" ? setRations(sim, cmd.rations)
      : cmd.type === "setAdultSchool" ? setAdultSchool(sim, cmd.on)
      : cmd.type === "setJobPriority" ? setJobPriority(sim, cmd.group, cmd.priority)
      : cmd.type === "setStaff" ? setStaff(sim, cmd.id, cmd.staff)
      : cmd.type === "setTrade" ? setTrade(sim, cmd.orders)
      : cmd.type === "nameStall" ? nameStall(sim, cmd.index, cmd.name)
      : cmd.type === "grantSupplies" ? grantSupplies(sim)
      : cmd.type === "chooseHead" ? chooseHeadCmd(sim, cmd.id)
      : cmd.type === "setGovForm" ? setFormCmd(sim, cmd.form)
      : cmd.type === "setTerm" ? setTermCmd(sim, cmd.term)
      : callSettlers(sim);
    if (!r.ok) return { ok: false, reason: r.reason };
    return { ok: true, sim: r.sim };
  } else if (cmd.type === "startResearch" || cmd.type === "queueResearch" || cmd.type === "cancelResearch") {
    const r = cmd.type === "startResearch" ? startResearch(sim, cmd.techId) : cmd.type === "queueResearch" ? queueResearch(sim, cmd.techId) : cancelResearch(sim, cmd.techId);
    if (!r.ok) return { ok: false, reason: r.reason };
    return { ok: true, sim: r.sim };
  } else if (cmd.type === "demolish") {
    if (!Object.hasOwn(sim.buildings, cmd.id)) return { ok: false, reason: L("Здание уже снесено", "The building is already demolished") };
    const gone = sim.buildings[cmd.id];
    const rest = { ...sim.buildings };
    delete rest[cmd.id];
    return { ok: true, sim: syncFirstPerson(refreshServices(syncPeople(loseSite({ ...sim, buildings: rest, finds: keepRevealed(sim.finds, gone) }, gone)))) };
  } else {
    if (import.meta.env.DEV && firstPersonEnabled) return applyFirstPersonCmd(sim, cmd);
    return unknownCommand();
  }
  const buildings = reconcile(sim.buildings, next);
  const updated = syncPeople({ ...sim, roads: next, zones, buildings, prod });
  const fieldPatches = pruneFieldPatches(updated);
  return { ok: true, sim: refreshServices(finishedRoadsChanged(roads, next) ? rebalanceJobs({ ...updated, fieldPatches }) : { ...updated, fieldPatches }), roads: true, roadHouses };
}

const unknownCommand = (): CmdOutcome => ({ ok: false, reason: L("Неизвестная команда", "Unknown command") });

function applyFirstPersonCmd(sim: SimState, cmd: Cmd): CmdOutcome {
  if (cmd.type === "fpEnter") {
    const pos = validPointOpt(cmd.pos);
    if (cmd.pos !== undefined && !pos) return { ok: false, reason: L("Некорректные координаты", "Invalid position") };
    if (cmd.residentId !== undefined && !Number.isInteger(cmd.residentId)) return { ok: false, reason: L("Некорректный житель", "Invalid resident") };
    if (cmd.heading !== undefined && !finite(cmd.heading)) return { ok: false, reason: L("Неверное направление", "Invalid heading") };
    const r = enterFirstPerson(sim, cmd.residentId, pos, cmd.heading);
    if (!r.ok) return { ok: false, reason: r.reason };
    return { ok: true, sim: r.sim };
  } else if (cmd.type === "fpExit") {
    const pos = validPointOpt(cmd.pos);
    if (cmd.pos !== undefined && !pos) return { ok: false, reason: L("Некорректные координаты", "Invalid position") };
    if (cmd.heading !== undefined && !finite(cmd.heading)) return { ok: false, reason: L("Некорректное направление", "Invalid heading") };
    return { ok: true, sim: exitFirstPerson(sim, pos, cmd.heading) };
  } else if (cmd.type === "fpMove") {
    if (!finite(cmd.x) || !finite(cmd.y) || !finite(cmd.heading) || !finite(cmd.dist) || typeof cmd.sprint !== "boolean") {
      return { ok: false, reason: L("Некорректное перемещение", "Invalid movement") };
    }
    return { ok: true, sim: updateFpMove(sim, cmd.x, cmd.y, cmd.heading, cmd.dist, cmd.sprint) };
  } else if (cmd.type === "fpDoor") {
    if (!Number.isInteger(cmd.id)) return { ok: false, reason: L("Неверная дверь", "Invalid door") };
    return useFpDoor(sim, cmd.id);
  } else if (cmd.type === "fpWork") {
    if (!validWorkTarget(cmd.target) || !finite(cmd.quality)) return { ok: false, reason: L("Некорректная цель работы", "Invalid work target") };
    const r = performFpWork(sim, cmd.target, cmd.quality);
    if (!r.ok) return { ok: false, reason: r.reason };
    return { ok: true, sim: r.sim, detail: r.detail };
  } else if (cmd.type === "fpNeed") {
    if (!validNeedAction(cmd.action)) return { ok: false, reason: L("Некорректное действие", "Invalid action") };
    const r = performFpNeed(sim, cmd.action);
    if (!r.ok) return { ok: false, reason: r.reason };
    if (r.sleepTicks && r.sleepTicks > 0) {
      let cur = r.sim;
      for (let i = 0; i < r.sleepTicks; i++) {
        cur = step(cur, true);
        if (cmd.action.buildingId && burningStructures(cur.weather.fire)?.has(cmd.action.buildingId)) {
          return { ok: true, sim: cur, detail: L("Пожар! Пора покинуть дом.", "Fire! Leave the house.") };
        }
      }
      const slept = finishFpSleep(cur, cmd.action.buildingId);
      return { ok: true, sim: slept.sim, detail: slept.detail };
    }
    return { ok: true, sim: r.sim, detail: r.detail };
  } else if (cmd.type === "fpWildlife") {
    if (!Number.isInteger(cmd.animalId) || !["attack", "collect"].includes(cmd.action))
      return { ok: false, reason: L("Неверное действие", "Invalid wildlife action") };
    return playerWildlife(sim, cmd.animalId, cmd.action);
  } else if (cmd.type === "fpTalk") {
    if (!Number.isInteger(cmd.targetId) || !TOPIC_IDS.has(cmd.topic)) return { ok: false, reason: L("Некорректный разговор", "Invalid dialogue") };
    const r = applyFpTalk(sim, cmd.targetId, cmd.topic, cmd.acceptFavor === true);
    if (!r.ok) return { ok: false, reason: r.reason };
    return { ok: true, sim: r.sim, detail: r.detail };
  } else {
    return unknownCommand();
  }
}

const MAX_SPANS = 256;
const validSpans = (v: unknown): v is StrokeSpan[] =>
  Array.isArray(v) &&
  v.length >= 1 &&
  v.length <= MAX_SPANS &&
  v.every((x) => typeof x === "object" && x !== null && Number.isInteger(x.edge) && (x.side === 1 || x.side === -1) && [x.from, x.to].every((m) => Number.isFinite(m) && Math.abs(m) < 1e6));
const validKeys = (v: unknown): v is string[] => Array.isArray(v) && v.length <= 10_000 && v.every((k) => typeof k === "string" && k.length <= 300);

const validSite = (v: unknown): v is Site =>
  typeof v === "object" && v !== null && ["forest", "water", "rock"].every((k) => finite((v as Record<string, unknown>)[k]) && (v as Record<string, number>)[k] >= 0 && (v as Record<string, number>)[k] <= 1);

const validPointOpt = (v: unknown): [number, number] | undefined =>
  Array.isArray(v) && v.length === 2 && finite(v[0]) && finite(v[1]) && Math.abs(v[0]) < 1e6 && Math.abs(v[1]) < 1e6
    ? [v[0], v[1]]
    : undefined;

const TOPIC_IDS = new Set<DialogueTopicId>(["life", "work", "news", "favor", "turnin", "cheer"]);

function validWorkTarget(v: unknown): v is FpWorkTarget {
  if (typeof v !== "object" || v === null) return false;
  const o = v as Record<string, unknown>;
  if (o.kind === "forage") return Number.isInteger(o.patchId);
  if (o.kind === "brushwood") return finite(o.x) && finite(o.y) && finite(o.hitX) && finite(o.hitY);
  if (o.kind === "fieldTend") return Number.isInteger(o.patchId);
  if (o.kind === "fieldExtract") {
    return Number.isInteger(o.buildingId) && finite(o.x) && finite(o.y) && Math.abs(o.x) < 1e6 && Math.abs(o.y) < 1e6;
  }
  if (o.kind === "building" || o.kind === "road" || o.kind === "clearing" || o.kind === "field") return Number.isInteger(o.id);
  return false;
}

function validNeedAction(v: unknown): v is FpNeedAction {
  if (typeof v !== "object" || v === null) return false;
  const o = v as Record<string, unknown>;
  if (o.buildingId !== undefined && !Number.isInteger(o.buildingId)) return false;
  if (o.kind === "socialize") return Number.isInteger(o.buildingId);
  return o.kind === "eat" || o.kind === "rest" || o.kind === "sleep" || o.kind === "warm";
}

function validateUpgradeRoad(cmd: Extract<Cmd, { type: "upgradeRoad" }>): string | null {
  const { kind, edges, labor, span } = cmd;
  if (span !== undefined && (!finite(span) || span < 0)) return L("Некорректный пролёт", "Invalid span");
  if (typeof kind !== "string" || !Object.hasOwn(ROAD_KINDS, kind)) return L("Неизвестный вид дороги", "Unknown road type");
  if (!Array.isArray(edges) || edges.length < 1 || edges.length > 512 || !edges.every((id) => Number.isInteger(id))) return L("Некорректный участок", "Invalid section");
  if (!Array.isArray(labor) || labor.length !== edges.length || !labor.every((l) => finite(l) && l >= 0)) return L("Некорректная стоимость", "Invalid cost");
  return null;
}

// The message crossed a thread boundary, so check the shape at runtime.
function validateAddRoad(cmd: Extract<Cmd, { type: "addRoad" }>): string | null {
  const { pts, labor, kind, snapTol, span, shape, verified } = cmd;
  if (shape !== undefined && shape !== "line" && shape !== "arc" && shape !== "restore") return L("Некорректная кривая", "Invalid curve");
  if (shape && (!Array.isArray(verified) || verified.length<2 || verified.length>8192 || !verified.every(p=>Array.isArray(p)&&p.length===2&&finite(p[0])&&finite(p[1])))) return L("Некорректный проверенный маршрут", "Invalid surveyed route");
  if (span !== undefined && (!finite(span) || span < 0)) return L("Некорректный пролёт", "Invalid span");
  if (typeof kind !== "string" || !Object.hasOwn(ROAD_KINDS, kind)) return L("Неизвестный вид дороги", "Unknown road type");
  if (!finite(snapTol) || snapTol <= 0 || snapTol > 1000) return L("Некорректный допуск", "Invalid tolerance");
  if (!Array.isArray(pts) || pts.length < 2 || pts.length > 512) return L("Некорректная линия", "Invalid line");
  if (!pts.every((p) => Array.isArray(p) && p.length === 2 && finite(p[0]) && finite(p[1]) && Math.abs(p[0]) < 1e6 && Math.abs(p[1]) < 1e6)) {
    return L("Некорректная линия", "Invalid line");
  }
  if (!Array.isArray(labor) || labor.length !== pts.length - 1 || !labor.every((l) => finite(l) && l >= 0)) return L("Некорректная стоимость", "Invalid cost");
  return null;
}
