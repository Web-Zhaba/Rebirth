import { aimAtEntrance, aimInRoom, interiorLayout, type Fixture, type HouseAction } from "../buildings/interior";
import { burningStructures } from "../sim/people";
import { wildFoodName } from "../sim/forage";
import { L } from "../i18n";
import { BUILDINGS, isFarm, recipeOf, storeRoom } from "../sim/buildings";
import { isCleared } from "../sim/clearing";
import { isDig } from "../sim/excavation";
import { fieldCentroid } from "../sim/fields";
import { fpNeedBlock, fpWellBlock, type FirstPersonView, type FpNeedAction, type FpWorkTarget } from "../sim/firstPerson";
import {
  FIELD_WORK_PROFILES,
  fieldWorkProfileOf,
  fieldWorkReach,
  fieldWorkStats,
  isFieldWorkBuilding,
  nearestFieldPatch,
  nearestFreshSpot,
} from "../sim/fieldWork";
import { distToEdge, needsWork, ROAD_KINDS } from "../sim/roads";
import type { Building, ClientState, Needs, Stock } from "../sim/types";
import { pointInPolygon } from "../sim/zones";
import type { FirstPersonPose, NearbyWalker } from "../view/view";
import type { IconName } from "./icons";
import { OUTPUT, templateIcon } from "./inspectorModel";

export interface InteractAction {
  key: "E" | "R" | "T" | "G" | "F";
  label: string;
  icon: IconName;
  kind: "talk" | "work" | "need" | "door";
  buildingId?: number;
  residentId?: number;
  workTarget?: FpWorkTarget;
  needAction?: FpNeedAction;
  workLabel?: string;
  workStrokes?: number;
  disabledReason?: string;
  disabledTag?: string;
}

export interface InteractContext {
  title: string;
  subtitle?: string;
  dist: number;
  isWilds?: boolean;
  actions: InteractAction[];
}

export interface FpWaypoint {
  label: string;
  icon: IconName;
  dist: number;
  relDeg: number; // signed angle from heading
  dirText: string;
}

export const COMPASS_FOV_DEG = 150;

export interface CompassTick {
  deg: number;
  label?: string;
  major: boolean;
  pct: number;
  opacity: number;
}

export type CompassMarkerKind = "favor-ready" | "favor-active" | "work" | "home" | "landmark";

export interface CompassMarker {
  id: string;
  label: string;
  icon: IconName;
  dist: number;
  relDeg: number;
  pct: number;
  opacity: number;
  clamped: boolean;
  kind: CompassMarkerKind;
}

export interface FpFavorEntry {
  id: number;
  status: "active" | "ready";
  what: string;
  where: string;
  whereDist: number | null;
  fromName: string;
  fromRole: string;
  turnInPlace: string;
  turnInDist: number;
  progress: number;
  goal: number;
}

const GOOD_WORK_VERB: Record<keyof Stock, string> = {
  food: L("Добыть провизию", "Gather food"),
  logs: L("Заготовить лес", "Chop timber"),
  planks: L("Напилить досок", "Saw planks"),
  stone: L("Добыть камень", "Quarry stone"),
  clothes: L("Сшить одежду", "Sew clothes"),
  dishes: L("Слепить посуду", "Throw pottery"),
  furniture: L("Смастерить мебель", "Craft furniture"),
  tools: L("Выковать инструменты", "Forge tools"),
};

function lotDistance(b: Building, x: number, y: number): number {
  const half = Math.max(b.lot.w, b.lot.d) * 4;
  const centerDist = Math.max(0, Math.hypot(b.lot.cx - x, b.lot.cy - y) - half);
  const doorDist = b.door ? Math.hypot(b.door[0] - x, b.door[1] - y) : Infinity;
  return Math.min(centerDist, doorDist);
}

function needBlockFields(
  kind: FpNeedAction["kind"],
  sim: ClientState,
  fp?: FirstPersonView | null,
  emptyFoodReason?: string,
): { disabledReason?: string; disabledTag?: string } {
  if (fp) {
    const b = fpNeedBlock(kind, fp.needs, fp.cooldowns, sim.gameMinutes, sim.stock, sim.weather.now.temp);
    return b ? { disabledReason: b.reason, disabledTag: b.tag } : {};
  }
  if (kind === "eat" && sim.stock.food < 0.35) {
    return { disabledReason: emptyFoodReason ?? L("Нет еды на складе", "No food in store") };
  }
  if (kind === "warm" && sim.weather.now.temp < 15 && sim.stock.logs < 0.02) {
    return { disabledReason: L("Нет дров", "No firewood") };
  }
  return {};
}

function wellBlockFields(sim: ClientState, fp?: FirstPersonView | null): { disabledReason?: string; disabledTag?: string } {
  if (!fp) return {};
  const b = fpWellBlock(fp.cooldowns, sim.gameMinutes);
  return b ? { disabledReason: b.reason, disabledTag: b.tag } : {};
}

function buildingActions(
  b: Building,
  sim: ClientState,
  fp?: FirstPersonView | null,
): { title: string; subtitle?: string; actions: InteractAction[] } {
  const t = BUILDINGS[b.template];
  const title = t?.name ?? b.template;
  const icon = templateIcon(b.template);
  const hasWorkFavor = (fp?.favors ?? []).some((f) => f.status === "active" && f.kind === "work" && f.targetId === b.id);

  if (b.state !== "active" || b.upgrade) {
    const pct = b.upgrade
      ? Math.floor((b.upgrade.done / Math.max(1, b.upgrade.labor)) * 100)
      : Math.floor((b.done / Math.max(1, b.labor)) * 100);
    return {
      title,
      subtitle: b.awaitsRoad
        ? L("Ждёт дорогу к участку", "Awaiting a road to the site")
        : L(`Стройка: ${pct} %`, `Construction: ${pct}%`),
      actions: [
        {
          key: "E",
          label: b.upgrade ? L("Помочь с перестройкой", "Help rebuild") : L("Помочь на стройке", "Help build"),
          icon: "build",
          kind: "work",
          workTarget: { kind: "building", id: b.id },
          workLabel: title,
          workStrokes: 3,
          ...(b.awaitsRoad ? { disabledReason: L("Сначала достройте дорогу", "Build the road first") } : {}),
        },
      ],
    };
  }

  if (b.zone === "res") {
    return { title, subtitle: L("Ко входу — со стороны улицы", "The entrance faces the street"), actions: [] };
  }

  if (t?.evenings) {
    const actions: InteractAction[] = [
      {
        key: "E",
        label: L("Пообщаться в зале", "Socialize inside"),
        icon: "mood",
        kind: "need",
        needAction: { kind: "socialize", buildingId: b.id },
        ...needBlockFields("socialize", sim, fp),
      },
      {
        key: "R",
        label: L("Поесть", "Eat"),
        icon: "food",
        kind: "need",
        needAction: { kind: "eat", buildingId: b.id },
        ...needBlockFields("eat", sim, fp),
      },
      {
        key: "G",
        label: L("Погреться у очага", "Warm by the hearth"),
        icon: "log",
        kind: "need",
        needAction: { kind: "warm", buildingId: b.id },
        ...needBlockFields("warm", sim, fp),
      },
    ];
    if (hasWorkFavor) {
      actions.push({
        key: "T",
        label: L("Помочь по хозяйству", "Help out"),
        icon: "build",
        kind: "work",
        workTarget: { kind: "building", id: b.id },
        workLabel: title,
        workStrokes: 2,
      });
    }
    return {
      title,
      subtitle: L("Общение, еда и тепло", "Company, food and warmth"),
      actions,
    };
  }

  const room = storeRoom(b);
  if (t?.keeps || room.food) {
    const actions: InteractAction[] = [
      {
        key: "E",
        label: L("Поесть из припасов", "Eat from store"),
        icon: "food",
        kind: "need",
        needAction: { kind: "eat", buildingId: b.id },
        ...needBlockFields("eat", sim, fp, L("На складе пусто", "Store is empty")),
      },
    ];
    if (hasWorkFavor) {
      actions.push({
        key: "R",
        label: L("Помочь по хозяйству", "Help out"),
        icon: "build",
        kind: "work",
        workTarget: { kind: "building", id: b.id },
        workLabel: title,
        workStrokes: 2,
      });
    }
    return {
      title,
      subtitle: L("Провизия поселения", "Settlement food store"),
      actions,
    };
  }

  if (isDig(b)) {
    return {
      title,
      subtitle: L("Археологический раскоп", "Archaeological dig"),
      actions: [
        {
          key: "E",
          label: L("Помочь на раскопе", "Work the dig"),
          icon,
          kind: "work",
          workTarget: { kind: "building", id: b.id },
          workLabel: title,
          workStrokes: 3,
        },
      ],
    };
  }

  if (isFarm(b.template)) {
    return {
      title,
      subtitle: L("Полевое хозяйство", "Farm work"),
      actions: [
        {
          key: "E",
          label: L("Работать в поле", "Work the fields"),
          icon,
          kind: "work",
          workTarget: { kind: "building", id: b.id },
          workLabel: title,
          workStrokes: 3,
        },
      ],
    };
  }

  const recipe = recipeOf(b.template);
  if (recipe) {
    const missing = recipe.input && sim.stock[recipe.input.good] <= 1e-4 ? L(`Нет сырья: ${recipe.input.missing}`, `Missing: ${recipe.input.missing}`) : undefined;
    const actions: InteractAction[] = [
      {
        key: "E",
        label: GOOD_WORK_VERB[recipe.good],
        icon: OUTPUT[recipe.good].icon,
        kind: "work",
        workTarget: { kind: "building", id: b.id },
        workLabel: title,
        workStrokes: 3,
        ...(missing ? { disabledReason: missing } : {}),
      },
    ];
    let subtitle = t?.job ?? L("Рабочее место", "Workplace");
    if (isFieldWorkBuilding(b)) {
      const profile = fieldWorkProfileOf(b)!;
      const fs = fieldWorkStats(sim, b);
      subtitle = profile.fp.yardSubtitle(fs);
      if (fs.depleted > 0) {
        const oldestDepleted = sim.fieldPatches
          .filter((p) => p.buildingId === b.id && p.kind === profile.kind && p.phase === "depleted")
          .sort((a, c) => a.at - c.at || a.id - c.id)[0];
        if (oldestDepleted) {
          actions.push({
            key: "R",
            label: profile.fp.tendYardActionLabel,
            icon: profile.fp.tendIcon,
            kind: "work",
            workTarget: { kind: "fieldTend", patchId: oldestDepleted.id },
            workLabel: profile.fp.tendWorkLabel,
            workStrokes: profile.fp.tendStrokes,
          });
        }
      }
    }
    if (t?.group === "crafts") {
      actions.push({
        key: "G",
        label: L("Погреться у горна", "Warm by the hearth"),
        icon: "log",
        kind: "need",
        needAction: { kind: "warm", buildingId: b.id },
        ...needBlockFields("warm", sim, fp),
      });
    }
    return { title, subtitle, actions };
  }

  if (t?.water) {
    return {
      title,
      subtitle: L("Источник чистой воды", "Fresh water source"),
      actions: [
        {
          key: "E",
          label: L("Набрать воды и освежиться", "Draw water and refresh"),
          icon: "well",
          kind: "work",
          workTarget: { kind: "building", id: b.id },
          workLabel: title,
          workStrokes: 2,
          ...wellBlockFields(sim, fp),
        },
      ],
    };
  }

  if (t?.seats) {
    return {
      title,
      subtitle: L("Учёба и грамота", "School and literacy"),
      actions: [
        {
          key: "E",
          label: L("Позаниматься в школе", "Study or help in class"),
          icon: "school",
          kind: "work",
          workTarget: { kind: "building", id: b.id },
          workLabel: title,
          workStrokes: 3,
        },
      ],
    };
  }

  if (t?.service && t.sizeClass === "hall") {
    const actions: InteractAction[] = [
      {
        key: "E",
        label: L("Побыть на службе", "Attend gathering"),
        icon,
        kind: "need",
        needAction: { kind: "socialize", buildingId: b.id },
        ...needBlockFields("socialize", sim, fp),
      },
      {
        key: "R",
        label: L("Передохнуть", "Rest"),
        icon: "chair",
        kind: "need",
        needAction: { kind: "rest", buildingId: b.id },
        ...needBlockFields("rest", sim, fp),
      },
    ];
    if (hasWorkFavor) {
      actions.push({
        key: "T",
        label: L("Помочь по хозяйству", "Help out"),
        icon: "build",
        kind: "work",
        workTarget: { kind: "building", id: b.id },
        workLabel: title,
        workStrokes: 2,
      });
    }
    return {
      title,
      subtitle: L("Место тишины и собраний", "Place of gathering"),
      actions,
    };
  }

  if (t?.service && !t.trades) {
    return {
      title,
      subtitle: L("Помощь и уход", "Care and recovery"),
      actions: [
        {
          key: "E",
          label: L("Отдохнуть и набраться сил", "Rest and recover"),
          icon,
          kind: "need",
          needAction: { kind: "rest", buildingId: b.id },
          ...needBlockFields("rest", sim, fp),
        },
        { key: "R", label: L("Помочь по хозяйству", "Help out"), icon: "build", kind: "work", workTarget: { kind: "building", id: b.id }, workLabel: title, workStrokes: 2 },
      ],
    };
  }

  return {
    title,
    subtitle: L("Постройка поселения", "Settlement building"),
    actions: [
      {
        key: "E",
        label: L("Помочь с делами", "Help out"),
        icon,
        kind: "work",
        workTarget: { kind: "building", id: b.id },
        workLabel: title,
        workStrokes: 2,
      },
    ],
  };
}

const RAD = Math.PI / 180;

function headingUnit(headingDeg: number): [number, number] {
  const rad = headingDeg * RAD;
  return [Math.sin(rad), Math.cos(rad)];
}

function rayHitsCircle(
  ox: number,
  oy: number,
  dx: number,
  dy: number,
  cx: number,
  cy: number,
  r: number,
  maxDist: number,
): number | null {
  const fx = ox - cx;
  const fy = oy - cy;
  const rr = r * r;
  if (fx * fx + fy * fy <= rr) return 0;
  const b = fx * dx + fy * dy;
  const c = fx * fx + fy * fy - rr;
  const disc = b * b - c;
  if (disc < 0) return null;
  const t = -b - Math.sqrt(disc);
  return t >= 0 && t <= maxDist ? t : null;
}

function closestRaySegment(
  ox: number,
  oy: number,
  dx: number,
  dy: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  maxDist: number,
): { dist: number; t: number } {
  const d1x = dx * maxDist;
  const d1y = dy * maxDist;
  const d2x = bx - ax;
  const d2y = by - ay;
  const rx = ox - ax;
  const ry = oy - ay;
  const a = d1x * d1x + d1y * d1y;
  const e = d2x * d2x + d2y * d2y;
  const f = d2x * rx + d2y * ry;
  const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
  let s: number;
  let u: number;
  if (a <= 1e-12) {
    s = 0;
    u = e <= 1e-12 ? 0 : clamp01(f / e);
  } else {
    const c = d1x * rx + d1y * ry;
    if (e <= 1e-12) {
      u = 0;
      s = clamp01(-c / a);
    } else {
      const b = d1x * d2x + d1y * d2y;
      const denom = a * e - b * b;
      s = denom > 1e-12 ? clamp01((b * f - c * e) / denom) : 0;
      u = (b * s + f) / e;
      if (u < 0) {
        u = 0;
        s = clamp01(-c / a);
      } else if (u > 1) {
        u = 1;
        s = clamp01((b - c) / a);
      }
    }
  }
  const cx = rx + d1x * s - d2x * u;
  const cy = ry + d1y * s - d2y * u;
  return { dist: Math.hypot(cx, cy), t: s * maxDist };
}

function rayHitsSegment(
  ox: number,
  oy: number,
  dx: number,
  dy: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  band: number,
  maxDist: number,
): number | null {
  const { dist, t } = closestRaySegment(ox, oy, dx, dy, ax, ay, bx, by, maxDist);
  return dist <= band ? t : null;
}

function rayHitsPolygon(
  ox: number,
  oy: number,
  dx: number,
  dy: number,
  poly: readonly [number, number][],
  maxDist: number,
  pad = 0.35,
): number | null {
  if (poly.length < 3) return null;
  if (pointInPolygon(ox, oy, poly as [number, number][])) return 0;
  let best = Infinity;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [ax, ay] = poly[j];
    const [bx, by] = poly[i];
    const { dist, t } = closestRaySegment(ox, oy, dx, dy, ax, ay, bx, by, maxDist);
    if (dist <= pad && t < best) best = t;
  }
  return best <= maxDist ? best : null;
}

type InteractPose = Pick<FirstPersonPose, "x" | "y" | "heading" | "wildFood" | "brushwood" | "interiorId" | "roomEyeHeight"> & { elevation?: number };

const PROP_LABEL: Record<Exclude<Fixture, "door">, { title: string; label: string; icon: IconName; need: HouseAction }> = {
  table: { title: L("Стол", "Table"), label: L("Поесть за столом", "Eat at the table"), icon: "food", need: "eat" },
  bench: { title: L("Лавка", "Bench"), label: L("Отдохнуть на лавке", "Rest on the bench"), icon: "chair", need: "rest" },
  bed: { title: L("Кровать", "Bed"), label: L("Лечь спать", "Sleep in the bed"), icon: "night", need: "sleep" },
  stove: { title: L("Печь", "Stove"), label: L("Погреться у печи", "Warm by the stove"), icon: "log", need: "warm" },
};

function roomContext(pose: InteractPose, sim: ClientState, fp?: FirstPersonView | null): InteractContext {
  const b = sim.buildings[pose.interiorId!];
  const layout = interiorLayout(b);
  const title = b ? BUILDINGS[b.template]?.name : null;
  const hit = layout && aimInRoom(layout, pose);
  if (!hit) return {
    title: title ?? L("В помещении", "Indoors"),
    subtitle: L("Подойдите к мебели или двери и посмотрите на неё", "Move closer to a furnishing or the door and look at it"),
    dist: 0, actions: [],
  };
  if (hit.fixture.id === "door") return {
    title: L("Дверь", "Door"), dist: hit.dist,
    actions: [{ key: "E", label: L("Выйти на улицу", "Go outside"), icon: "res", kind: "door", buildingId: b.id }],
  };
  const p = PROP_LABEL[hit.fixture.id];
  return { title: p.title, subtitle: title ?? undefined, dist: hit.dist, actions: [{
    key: "E", label: p.label, icon: p.icon, kind: "need", needAction: { kind: p.need, buildingId: b.id },
    ...needBlockFields(p.need, sim, fp),
  }] };
}

function entranceContext(pose: InteractPose, sim: ClientState): InteractContext | null {
  let best: { b: Building; dist: number } | null = null;
  for (const b of Object.values(sim.buildings)) {
    if (b.upgrade || BUILDINGS[b.template]?.interior === undefined) continue;
    // Ignore distant buildings before pulling their room plan.
    const [x, y] = b.door ?? [b.lot.cx, b.lot.cy];
    if (!b.foundationId && Math.hypot(x - pose.x, y - pose.y) > 16) continue;
    const layout = interiorLayout(b);
    const dist = layout && aimAtEntrance(layout, pose);
    if (dist !== null && (!best || dist < best.dist)) best = { b, dist };
  }
  if (!best) return null;
  const { b, dist } = best;
  const onFire = burningStructures(sim.weather.fire)?.has(b.id);
  const reason = L("Здание горит. Вход опасен.", "This building is on fire. Do not enter.");
  return {
    title: BUILDINGS[b.template]?.name ?? L("Дверь", "Door"),
    subtitle: L("Дверь", "Door"),
    dist,
    actions: [{ key: "E", label: L("Войти в дом", "Enter house"), icon: "res", kind: "door", buildingId: b.id,
      ...(onFire ? { disabledReason: reason, disabledTag: L("пожар", "on fire") } : {}) }],
  };
}

export function findInteractContext(
  pose: InteractPose,
  sim: ClientState,
  nearbyWalkers: readonly NearbyWalker[],
  fp?: FirstPersonView | null,
): InteractContext {
  if (pose.interiorId !== undefined) return roomContext(pose, sim, fp);
  const entrance = entranceContext(pose, sim);
  if (entrance) return entrance;
  const ctx = nearbyInteractContext(pose, sim, nearbyWalkers, fp);
  const target = pose.brushwood;
  if (!target || pose.wildFood || (ctx.dist <= target.dist && ctx.actions.some(a => a.kind === "talk"))) return ctx;
  const workOnLand = ctx.actions.filter(a => a.key === "E" && (
    a.workTarget?.kind === "clearing" || a.workTarget?.kind === "fieldExtract" || a.workTarget?.kind === "fieldTend"
  ));
  const { x, y, hitX, hitY, dist } = target;
  return {
    title: workOnLand.length ? ctx.title : L("Дерево", "Tree"),
    subtitle: workOnLand.length ? ctx.subtitle : L("Лес", "Woodland"),
    dist,
    actions: [...workOnLand, {
      key: "R", label: L("Набрать хвороста (дрова)", "Gather brushwood"),
      icon: "log", kind: "work",
      workTarget: { kind: "brushwood", x, y, hitX, hitY },
      workLabel: L("Сбор хвороста", "Gathering brushwood"), workStrokes: 2,
    }],
  };
}

function nearbyInteractContext(
  pose: InteractPose,
  sim: ClientState,
  nearbyWalkers: readonly NearbyWalker[],
  fp?: FirstPersonView | null,
): InteractContext {
  const [dx, dy] = headingUnit(pose.heading);
  const elev = pose.elevation;

  if (pose.wildFood) return {
    title: wildFoodName(pose.wildFood.kind),
    subtitle: L("Спелые дикоросы", "Ripe wild food"),
    dist: pose.wildFood.dist,
    actions: [{
      key: "E", label: L("Собрать", "Pick"),
      icon: "forager", kind: "work",
      workTarget: { kind: "forage", patchId: pose.wildFood.id },
      workLabel: L("Сбор дикоросов", "Foraging"), workStrokes: 2,
    }],
  };

  // 1. Nearby villager directly in front of the player's gaze
  const walkerAllowed = elev === undefined || (elev >= -45 && elev <= 35);
  const walker = walkerAllowed
    ? nearbyWalkers
        .filter((w) => w.dist <= (w.moving ? 6.5 : 4.6) && Math.abs(w.angleDiff) <= 18)
        .sort((a, b) => Math.abs(a.angleDiff) - Math.abs(b.angleDiff) || a.dist - b.dist)[0]
    : undefined;
  if (walker) {
    const readyFavor = fp?.favors.find((f) => f.fromId === walker.id && f.status === "ready");
    const activeFavor = fp?.favors.find((f) => f.fromId === walker.id && f.status === "active");
    const known = readyFavor ?? activeFavor;
    const talkLabel = readyFavor
      ? L("Сдать поручение", "Turn in errand")
      : walker.moving && walker.dist > 4.6
        ? L("Окликнуть", "Hail")
        : L("Поговорить", "Talk");
    return {
      title: known ? known.fromName : L("Житель поселения", "Villager"),
      subtitle: readyFavor
        ? L("Ждёт сдачи поручения", "Waiting for errand turn-in")
        : L(`В ${Math.max(1, Math.round(walker.dist))} м от вас`, `${Math.max(1, Math.round(walker.dist))} m away`),
      dist: walker.dist,
      actions: [
        {
          key: "E",
          label: talkLabel,
          icon: readyFavor ? "check" : "mood",
          kind: "talk",
          residentId: walker.id,
        },
      ],
    };
  }

  // 2. Closest aimed building / site within 8 m
  let bestBuilding: { b: Building; d: number } | null = null;
  if (elev === undefined || (elev <= 50 && elev >= -65)) {
    for (const b of Object.values(sim.buildings)) {
      if (lotDistance(b, pose.x, pose.y) > 8.5) continue;
      let hit = rayHitsPolygon(pose.x, pose.y, dx, dy, b.footprint, 8, 0.35);
      if (b.door) {
        const doorHit = rayHitsCircle(pose.x, pose.y, dx, dy, b.door[0], b.door[1], 1.2, 8);
        if (doorHit !== null && (hit === null || doorHit < hit)) hit = doorHit;
      }
      if (hit !== null && (!bestBuilding || hit < bestBuilding.d)) {
        bestBuilding = { b, d: hit };
      }
    }
  }

  // 3. Closest aimed unfinished road within 6 m
  let bestRoad: { id: number; d: number } | null = null;
  if (elev === undefined || elev <= 25) {
    for (const e of Object.values(sim.roads.edges)) {
      if (!needsWork(e)) continue;
      if (distToEdge(sim.roads, e, pose.x, pose.y) > 6.5) continue;
      const na = sim.roads.nodes[e.a];
      const nb = sim.roads.nodes[e.b];
      if (!na || !nb) continue;
      const band = (ROAD_KINDS[e.kind]?.width ?? 3) / 2 + 0.5;
      const hit = rayHitsSegment(pose.x, pose.y, dx, dy, na.x, na.y, nb.x, nb.y, band, 6);
      if (hit !== null && (!bestRoad || hit < bestRoad.d)) {
        bestRoad = { id: e.id, d: hit };
      }
    }
  }

  // 4. Aimed unfinished clearing within 12 m
  let bestClearing: { id: number; d: number } | null = null;
  if (elev === undefined || elev <= 25) {
    for (const c of sim.clearings) {
      if (isCleared(c)) continue;
      const hit = rayHitsPolygon(pose.x, pose.y, dx, dy, c.pts, 12, 0.5);
      if (hit !== null && (!bestClearing || hit < bestClearing.d)) {
        bestClearing = { id: c.id, d: hit };
      }
    }
  }

  // 5. Aimed field within 6 m
  let bestField: { id: number; d: number } | null = null;
  if (elev === undefined || elev <= 25) {
    for (const f of sim.zones.fields) {
      const hit = rayHitsPolygon(pose.x, pose.y, dx, dy, f.pts, 6, 0.3);
      if (hit !== null && (!bestField || hit < bestField.d)) {
        bestField = { id: f.id, d: hit };
      }
    }
  }

  const campHit = elev === undefined || elev <= 30 ? rayHitsCircle(pose.x, pose.y, dx, dy, 0, 0, 2.5, 9) : null;

  // Pick nearest physical target
  if (bestBuilding && (!bestRoad || bestBuilding.d <= bestRoad.d) && (!bestClearing || bestBuilding.d <= bestClearing.d)) {
    const info = buildingActions(bestBuilding.b, sim, fp);
    const readyAtBuilding = (fp?.favors ?? []).filter(
      (f) => f.status === "ready" && (f.fromJobId === bestBuilding!.b.id || f.fromHomeId === bestBuilding!.b.id),
    );
    if (readyAtBuilding.length > 0) {
      const usedKeys = new Set(info.actions.map((a) => a.key));
      const allKeys: InteractAction["key"][] = ["E", "R", "T", "G", "F"];
      for (const rf of readyAtBuilding) {
        const key = allKeys.find((k) => !usedKeys.has(k));
        if (!key) break;
        usedKeys.add(key);
        info.actions.push({
          key,
          label: L(`Позвать ${rf.fromName} — сдать поручение`, `Call ${rf.fromName} — turn in`),
          icon: "check",
          kind: "talk",
          residentId: rf.fromId,
        });
      }
    }
    return { ...info, dist: bestBuilding.d };
  }

  if (bestRoad && (!bestClearing || bestRoad.d <= bestClearing.d)) {
    return {
      title: L("Строящаяся дорога", "Road under construction"),
      dist: bestRoad.d,
      actions: [
        {
          key: "E",
          label: L("Строить дорогу", "Build road"),
          icon: "dirt",
          kind: "work",
          workTarget: { kind: "road", id: bestRoad.id },
          workLabel: L("Дорога", "Road"),
          workStrokes: 3,
        },
      ],
    };
  }

  if (bestClearing) {
    return {
      title: L("Лесная вырубка", "Forest clearing"),
      dist: bestClearing.d,
      actions: [
        {
          key: "E",
          label: L("Валить лес", "Chop timber"),
          icon: "clearing",
          kind: "work",
          workTarget: { kind: "clearing", id: bestClearing.id },
          workLabel: L("Вырубка леса", "Clearing forest"),
          workStrokes: 3,
        },
      ],
    };
  }

  if (bestField) {
    return {
      title: L("Пашня", "Field"),
      dist: 0,
      actions: [
        {
          key: "E",
          label: L("Работать на поле", "Work the field"),
          icon: "field",
          kind: "work",
          workTarget: { kind: "field", id: bestField.id },
          workLabel: L("Полевые работы", "Field work"),
          workStrokes: 3,
        },
      ],
    };
  }

  if (campHit !== null) {
    return {
      title: L("Лагерь у очага", "Camp hearth"),
      subtitle: L("Общий запас и костёр", "Town camp and fire"),
      dist: campHit,
      actions: [
        {
          key: "E",
          label: L("Поесть из запасов", "Eat from store"),
          icon: "food",
          kind: "need",
          needAction: { kind: "eat" },
          ...needBlockFields("eat", sim, fp),
        },
        {
          key: "R",
          label: L("Передохнуть", "Rest"),
          icon: "tent",
          kind: "need",
          needAction: { kind: "rest" },
          ...needBlockFields("rest", sim, fp),
        },
        {
          key: "T",
          label: L("Поспать", "Sleep"),
          icon: "night",
          kind: "need",
          needAction: { kind: "sleep" },
          ...needBlockFields("sleep", sim, fp),
        },
        {
          key: "G",
          label: L("Погреться у костра", "Warm by the fire"),
          icon: "log",
          kind: "need",
          needAction: { kind: "warm" },
          ...needBlockFields("warm", sim, fp),
        },
      ],
    };
  }

  if (elev === undefined || elev <= 25) {
    let bestDepleted: { patch: ClientState["fieldPatches"][number]; d: number } | null = null;
    for (const patch of sim.fieldPatches) {
      if (patch.phase !== "depleted") continue;
      const fp = FIELD_WORK_PROFILES[patch.kind].fp;
      const maxR = Math.min(fp.tendDepletedSearchMax, patch.r + fp.tendDepletedRangePad);
      const rayHit = rayHitsCircle(pose.x, pose.y, dx, dy, patch.x, patch.y, patch.r, maxR);
      if (rayHit !== null && (!bestDepleted || rayHit < bestDepleted.d)) {
        bestDepleted = { patch, d: rayHit };
      }
    }
    if (bestDepleted) {
      const fp = FIELD_WORK_PROFILES[bestDepleted.patch.kind].fp;
      return {
        title: fp.tendDepletedTitle,
        subtitle: fp.tendDepletedSubtitle,
        dist: bestDepleted.d,
        actions: [
          {
            key: "E",
            label: fp.tendActionLabel,
            icon: fp.tendIcon,
            kind: "work",
            workTarget: { kind: "fieldTend", patchId: bestDepleted.patch.id },
            workLabel: fp.tendWorkLabel,
            workStrokes: fp.tendStrokes,
          },
        ],
      };
    }

    let bestRecover: { patch: ClientState["fieldPatches"][number]; d: number } | null = null;
    for (const patch of sim.fieldPatches) {
      if (patch.phase !== "recovering") continue;
      const fp = FIELD_WORK_PROFILES[patch.kind].fp;
      const maxR = Math.min(fp.tendRecoverSearchMax, patch.r + fp.tendRecoverRangePad);
      const rayHit = rayHitsCircle(pose.x, pose.y, dx, dy, patch.x, patch.y, patch.r, maxR);
      if (rayHit !== null && (!bestRecover || rayHit < bestRecover.d)) {
        bestRecover = { patch, d: rayHit };
      }
    }
    if (bestRecover) {
      const fp = FIELD_WORK_PROFILES[bestRecover.patch.kind].fp;
      return {
        title: fp.tendRecoverTitle(sim.weather),
        subtitle: fp.tendRecoverSubtitle(bestRecover.patch.progress),
        dist: bestRecover.d,
        actions: [],
      };
    }
  }

  let bestFresh: { b: Building; spot: [number, number]; d: number } | null = null;
  if (elev === undefined || elev <= 25) {
    for (const b of Object.values(sim.buildings)) {
      const profile = isFieldWorkBuilding(b) ? fieldWorkProfileOf(b) : null;
      if (!profile) continue;
      const bd = Math.hypot(pose.x - b.lot.cx, pose.y - b.lot.cy);
      if (bd < profile.fp.yardCheckMinDist || bd > fieldWorkReach(b)) continue;
      const candidates = [
        nearestFreshSpot(sim, b, pose.x, pose.y, profile.fp.extractSearchMax),
        nearestFreshSpot(sim, b, pose.x + dx * 6, pose.y + dy * 6, profile.fp.extractSearchMax),
      ];
      for (const spot of candidates) {
        if (!spot) continue;
        const rayHit = rayHitsCircle(pose.x, pose.y, dx, dy, spot[0], spot[1], 3.0, profile.fp.extractSearchMax);
        if (rayHit !== null && (!bestFresh || rayHit < bestFresh.d)) {
          bestFresh = { b, spot, d: rayHit };
        }
      }
    }
  }
  if (bestFresh) {
    const profile = fieldWorkProfileOf(bestFresh.b)!;
    const bName = BUILDINGS[bestFresh.b.template]?.name ?? bestFresh.b.template;
    return {
      title: profile.fp.extractTitle,
      subtitle: L(`Участок: ${bName}`, `Zone: ${bName}`),
      dist: bestFresh.d,
      actions: [
        {
          key: "E",
          label: profile.fp.extractActionLabel,
          icon: profile.fp.extractIcon,
          kind: "work",
          workTarget: { kind: "fieldExtract", buildingId: bestFresh.b.id, x: bestFresh.spot[0], y: bestFresh.spot[1] },
          workLabel: profile.fp.extractWorkLabel,
          workStrokes: profile.fp.extractStrokes,
        },
      ],
    };
  }

  return {
    title: L("Окрестности", "Wilds"),
    subtitle: L("Наведитесь на растение для сбора еды или на дерево в лесу для хвороста", "Aim at a ripe plant for food or at a tree in the woods for brushwood"),
    dist: 0,
    isWilds: true,
    actions: [],
  };
}

const CARDINALS = [
  L("С", "N"),
  L("СВ", "NE"),
  L("В", "E"),
  L("ЮВ", "SE"),
  L("Ю", "S"),
  L("ЮЗ", "SW"),
  L("З", "W"),
  L("СЗ", "NW"),
];

export function compassCardinal(headingDeg: number): string {
  const h = ((headingDeg % 360) + 360) % 360;
  return CARDINALS[Math.round(h / 45) % 8];
}

function relDir(relDeg: number): string {
  if (Math.abs(relDeg) <= 25) return L("прямо", "ahead");
  if (relDeg > 25 && relDeg < 135) return L("справа", "right");
  if (relDeg < -25 && relDeg > -135) return L("слева", "left");
  return L("позади", "behind");
}

function signedAngleDiff(headingDeg: number, targetDeg: number): number {
  let relDeg = ((targetDeg - headingDeg) % 360 + 540) % 360 - 180;
  if (relDeg === -180) relDeg = 180;
  return relDeg;
}

function makeWaypoint(label: string, icon: IconName, pose: Pick<FirstPersonPose, "x" | "y" | "heading">, tx: number, ty: number): FpWaypoint {
  const dist = Math.round(Math.hypot(tx - pose.x, ty - pose.y));
  const targetDeg = ((Math.atan2(tx - pose.x, ty - pose.y) * 180) / Math.PI + 360) % 360;
  const relDeg = signedAngleDiff(pose.heading, targetDeg);
  return { label, icon, dist, relDeg, dirText: relDir(relDeg) };
}

function resolveFavorTargetPos(
  f: FirstPersonView["favors"][number],
  sim: ClientState,
  pose: Pick<FirstPersonPose, "x" | "y">,
): [number, number] | null {
  if (f.targetId !== undefined && sim.buildings[f.targetId]) {
    const tb = sim.buildings[f.targetId];
    if (f.kind === "tend") {
      const depleted = nearestFieldPatch(sim.fieldPatches, pose.x, pose.y, 1e6, {
        phase: "depleted",
        buildingId: tb.id,
      });
      if (depleted) return [depleted.patch.x, depleted.patch.y];
    }
    return [tb.lot.cx, tb.lot.cy];
  }
  if (f.targetPos) return f.targetPos;
  return null;
}

export function fpWaypoints(pose: Pick<FirstPersonPose, "x" | "y" | "heading">, sim: ClientState, fp: FirstPersonView): FpWaypoint[] {
  const out: FpWaypoint[] = [];
  const home = fp.homeId !== null ? sim.buildings[fp.homeId] : undefined;
  if (home) out.push(makeWaypoint(L("Дом", "Home"), "res", pose, home.lot.cx, home.lot.cy));
  else out.push(makeWaypoint(L("Лагерь", "Camp"), "tent", pose, 0, 0));

  const primaryFavor = fp.favors[0];
  if (primaryFavor) {
    if (primaryFavor.status === "ready") {
      out.push(makeWaypoint(L("Сдать", "Turn in"), "check", pose, primaryFavor.turnInPos[0], primaryFavor.turnInPos[1]));
    } else {
      const pos = resolveFavorTargetPos(primaryFavor, sim, pose);
      if (pos) out.push(makeWaypoint(L("Поручение", "Favor"), "flag", pose, pos[0], pos[1]));
    }
  } else if (fp.jobId !== null && sim.buildings[fp.jobId]) {
    const jb = sim.buildings[fp.jobId];
    out.push(makeWaypoint(L("Работа", "Work"), templateIcon(jb.template), pose, jb.lot.cx, jb.lot.cy));
    if (isFieldWorkBuilding(jb)) {
      const profile = fieldWorkProfileOf(jb)!;
      const depleted = nearestFieldPatch(sim.fieldPatches, pose.x, pose.y, 1e6, {
        kind: profile.kind,
        phase: "depleted",
        buildingId: jb.id,
      });
      if (depleted) out.push(makeWaypoint(profile.fp.waypointLabel, profile.fp.waypointIcon, pose, depleted.patch.x, depleted.patch.y));
    }
  } else {
    const site = Object.values(sim.buildings).find((b) => b.state !== "active" && !b.awaitsRoad);
    if (site) out.push(makeWaypoint(L("Стройка", "Site"), "build", pose, site.lot.cx, site.lot.cy));
  }
  return out;
}

export function compassTicks(headingDeg: number): CompassTick[] {
  const half = COMPASS_FOV_DEG / 2;
  const fadeStart = half - 17;
  const ticks: CompassTick[] = [];
  for (let deg = 0; deg < 360; deg += 15) {
    const rel = signedAngleDiff(headingDeg, deg);
    if (Math.abs(rel) > half) continue;
    const pct = 50 + (rel / half) * 50;
    const opacity =
      Math.abs(rel) <= fadeStart
        ? 1
        : Math.max(0.08, 1 - (Math.abs(rel) - fadeStart) / (half - fadeStart));
    const major = deg % 90 === 0;
    const label = deg % 45 === 0 ? CARDINALS[Math.round(deg / 45) % 8] : undefined;
    ticks.push({ deg, label, major, pct, opacity });
  }
  return ticks;
}

function makeCompassMarker(
  id: string,
  label: string,
  icon: IconName,
  kind: CompassMarkerKind,
  clamped: boolean,
  pose: Pick<FirstPersonPose, "x" | "y" | "heading">,
  tx: number,
  ty: number,
): CompassMarker | null {
  const half = COMPASS_FOV_DEG / 2;
  const fadeStart = half - 17;
  const dist = Math.round(Math.hypot(tx - pose.x, ty - pose.y));
  const targetDeg = ((Math.atan2(tx - pose.x, ty - pose.y) * 180) / Math.PI + 360) % 360;
  const relDeg = signedAngleDiff(pose.heading, targetDeg);
  if (!clamped && Math.abs(relDeg) > half) return null;
  const clampedRel = Math.max(-half, Math.min(half, relDeg));
  const pct = Math.max(3, Math.min(97, 50 + (clampedRel / half) * 50));
  const opacity = clamped
    ? Math.abs(relDeg) > half
      ? 0.72
      : 1
    : Math.abs(relDeg) <= fadeStart
      ? 1
      : Math.max(0.12, 1 - (Math.abs(relDeg) - fadeStart) / (half - fadeStart));
  return { id, label, icon, dist, relDeg, pct, opacity, clamped, kind };
}

export function compassMarkers(
  pose: Pick<FirstPersonPose, "x" | "y" | "heading">,
  sim: ClientState,
  fp: FirstPersonView,
  getWalkerPos?: (residentId: number) => [number, number] | null,
): CompassMarker[] {
  const out: CompassMarker[] = [];
  const usedBuildingIds = new Set<number>();

  // 1. Active & ready errands (always clamped so quests remain visible at compass edges)
  for (const f of fp.favors) {
    if (f.status === "ready") {
      const pos = getWalkerPos?.(f.fromId) ?? f.turnInPos;
      const m = makeCompassMarker(
        `favor-ready-${f.id}`,
        L(`Сдать: ${f.fromName}`, `Turn in: ${f.fromName}`),
        "check",
        "favor-ready",
        true,
        pose,
        pos[0],
        pos[1],
      );
      if (m) out.push(m);
    } else {
      const pos = resolveFavorTargetPos(f, sim, pose);
      if (pos) {
        if (f.targetId !== undefined) usedBuildingIds.add(f.targetId);
        const m = makeCompassMarker(
          `favor-active-${f.id}`,
          f.where,
          "flag",
          "favor-active",
          true,
          pose,
          pos[0],
          pos[1],
        );
        if (m) out.push(m);
      }
    }
  }

  // 2. Home / camp
  const home = fp.homeId !== null ? sim.buildings[fp.homeId] : undefined;
  if (home) {
    usedBuildingIds.add(home.id);
    const m = makeCompassMarker("home", L("Дом", "Home"), "res", "home", false, pose, home.lot.cx, home.lot.cy);
    if (m) out.push(m);
  } else {
    const m = makeCompassMarker("camp", L("Лагерь", "Camp"), "tent", "home", false, pose, 0, 0);
    if (m) out.push(m);
  }

  // 3. Workplace (+ depleted patch if any)
  const job = fp.jobId !== null ? sim.buildings[fp.jobId] : undefined;
  if (job) {
    usedBuildingIds.add(job.id);
    const jName = BUILDINGS[job.template]?.name ?? L("Работа", "Work");
    const jm = makeCompassMarker(`work-${job.id}`, jName, templateIcon(job.template), "work", false, pose, job.lot.cx, job.lot.cy);
    if (jm) out.push(jm);
    if (isFieldWorkBuilding(job)) {
      const profile = fieldWorkProfileOf(job)!;
      const depleted = nearestFieldPatch(sim.fieldPatches, pose.x, pose.y, 1e6, {
        kind: profile.kind,
        phase: "depleted",
        buildingId: job.id,
      });
      if (depleted) {
        const pm = makeCompassMarker(
          `patch-${depleted.patch.id}`,
          profile.fp.waypointLabel,
          profile.fp.waypointIcon,
          "landmark",
          false,
          pose,
          depleted.patch.x,
          depleted.patch.y,
        );
        if (pm) out.push(pm);
      }
    }
  }

  // 4. Nearest notable town landmarks / active construction sites (up to 5)
  const landmarks: { b: Building; d: number; icon: IconName; label: string }[] = [];
  for (const b of Object.values(sim.buildings)) {
    if (usedBuildingIds.has(b.id)) continue;
    const t = BUILDINGS[b.template];
    if (!t) continue;
    const isSite = b.state !== "active" && !b.awaitsRoad;
    const isCivic = Boolean(t.service || t.evenings || t.seats || t.water || t.monument || t.keeps || t.seat);
    if (!isSite && !isCivic) continue;
    const d = Math.hypot(b.lot.cx - pose.x, b.lot.cy - pose.y);
    landmarks.push({
      b,
      d,
      icon: isSite ? "build" : templateIcon(b.template),
      label: isSite ? L(`Стройка: ${t.name}`, `Site: ${t.name}`) : t.name,
    });
  }
  landmarks.sort((a, b) => a.d - b.d);
  for (const lm of landmarks.slice(0, 5)) {
    const m = makeCompassMarker(`lm-${lm.b.id}`, lm.label, lm.icon, "landmark", false, pose, lm.b.lot.cx, lm.b.lot.cy);
    if (m) out.push(m);
  }

  return out;
}

const MARKER_PRIORITY: Record<CompassMarkerKind, number> = {
  "favor-ready": 0,
  "favor-active": 1,
  work: 2,
  home: 3,
  landmark: 4,
};

export function focusedCompassMarker(markers: readonly CompassMarker[]): CompassMarker | null {
  const candidates = markers.filter((m) => Math.abs(m.relDeg) <= 18);
  if (candidates.length === 0) return null;
  candidates.sort((a, b) => MARKER_PRIORITY[a.kind] - MARKER_PRIORITY[b.kind] || Math.abs(a.relDeg) - Math.abs(b.relDeg));
  return candidates[0];
}

export function fpFavorEntries(
  pose: Pick<FirstPersonPose, "x" | "y">,
  sim: ClientState,
  fp: FirstPersonView,
  getWalkerPos?: (residentId: number) => [number, number] | null,
): FpFavorEntry[] {
  return fp.favors.map((f) => {
    const wherePos = resolveFavorTargetPos(f, sim, pose);
    const whereDist = wherePos ? Math.round(Math.hypot(wherePos[0] - pose.x, wherePos[1] - pose.y)) : null;
    const turnPos = getWalkerPos?.(f.fromId) ?? f.turnInPos;
    const turnInDist = Math.round(Math.hypot(turnPos[0] - pose.x, turnPos[1] - pose.y));
    return {
      id: f.id,
      status: f.status,
      what: f.what,
      where: f.where,
      whereDist,
      fromName: f.fromName,
      fromRole: f.fromRole,
      turnInPlace: f.turnInPlace,
      turnInDist,
      progress: f.progress,
      goal: f.goal,
    };
  });
}

export function fpNeedAlerts(needs: Needs, temp: number, stock: Stock, indoors = false): string[] {
  const out: string[] = [];
  if (needs.food < 30) {
    out.push(
      stock.food >= 0.35
        ? L("Голод: поешьте у лагеря, дома или амбара", "Hungry: eat at camp, home or a food store")
        : L("Голод: соберите дикоросы [E] в окрестностях", "Hungry: forage wild food [E] outdoors"),
    );
  }
  if (needs.warmth < 30) {
    out.push(
      stock.logs >= 0.02 || temp >= 15
        ? L("Холод: согрейтесь у очага, костра или в доме", "Cold: warm up by a hearth, camp fire or house")
        : L("Холод: подойдите к дереву в лесу и наберите хвороста", "Cold: gather brushwood from a tree in the woods"),
    );
  }
  if (needs.rest < 30) {
    out.push(indoors ? L("Усталость: найдите лавку или кровать", "Tired: find a bench or bed")
      : L("Усталость: отдохните в лагере или в доме", "Tired: get some rest at camp or inside a house"));
  }
  if (needs.social < 30) {
    out.push(L("Одиночество: поговорите с жителем или зайдите в таверну", "Lonely: talk to a villager or visit a tavern"));
  }
  return out;
}

export const WORK_ZONE_MIN_W = 0.10;
export const WORK_ZONE_MAX_W = 0.16;
export const WORK_ZONE_MARGIN = 0.10;

export function randomWorkZone(rng: () => number = Math.random): { lo: number; hi: number } {
  const width = WORK_ZONE_MIN_W + rng() * (WORK_ZONE_MAX_W - WORK_ZONE_MIN_W);
  const span = 1 - 2 * WORK_ZONE_MARGIN - width;
  const lo = WORK_ZONE_MARGIN + rng() * Math.max(0, span);
  return { lo, hi: lo + width };
}

export function workStrikeScore(cursor01: number, zoneLo: number, zoneHi: number): { hit: boolean; quality: number } {
  const hit = cursor01 >= zoneLo && cursor01 <= zoneHi;
  return { hit, quality: hit ? 1.4 : 0.9 };
}
