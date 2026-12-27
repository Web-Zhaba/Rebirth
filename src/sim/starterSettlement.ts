import { cultureRole } from "../buildings/cultureRole";
import { STARTER_ROAD, STARTER_SLOTS } from "../buildings/starter";
import type { BiomeKey } from "../world/biomeCatalog";
import { BUILDINGS } from "./buildings";
import { computeCoverage } from "./coverage";
import { resolveStyle, type StyleIdentity, type StyleRole } from "./cultureCatalog";
import { cellIndex, makeBuilding } from "./growth";
import { ROAD_KINDS } from "./roads";
import type { Building, RoadGraph, SimState } from "./types";
import type { LngLat } from "./worldTypes";
import { regenerateCells } from "./zones";

const STARTER_AVAILABLE = ["raw.logs", "mat.planks", "raw.stone"] as const;
const DEFAULT_STARTER_BIOME: BiomeKey = "broadleaf";

export interface StarterPreviewBuilding {
  readonly slotId: string;
  readonly building: Building;
  readonly style: StyleIdentity | null;
}

export interface StarterPreviewPlan {
  readonly roads: RoadGraph;
  readonly buildings: readonly StarterPreviewBuilding[];
}

export function resolveStarterStyle(
  cultureId: string,
  role: StyleRole,
  lngLat: LngLat,
  biomeKey?: BiomeKey,
  elevationM?: number,
): StyleIdentity | null {
  if (!cultureId) return null;
  const resolved = resolveStyle({
    cultureId,
    eraId: 1,
    role,
    lngLat,
    site: {
      biomeKey: biomeKey ?? DEFAULT_STARTER_BIOME,
      elevationM: Number.isFinite(elevationM) ? elevationM : undefined,
      localEarth: true,
      available: STARTER_AVAILABLE,
    },
  });
  return resolved;
}

function starterRoadGraph(): RoadGraph {
  const [ax, ay] = STARTER_ROAD.a;
  const [bx, by] = STARTER_ROAD.b;
  const length = Math.hypot(bx - ax, by - ay);
  const labor = Math.round(length * ROAD_KINDS[STARTER_ROAD.kind].labor * 100) / 100;
  return {
    nodes: {
      1: { id: 1, x: ax, y: ay },
      2: { id: 2, x: bx, y: by },
    },
    edges: {
      3: { id: 3, a: 1, b: 2, kind: STARTER_ROAD.kind, length, labor, done: labor },
    },
    nextId: 4,
  };
}

// Pure layout generator shared by the worker (real founding buildings) and the 3D founding scene
// so preview and live town share exact coordinates, footprints, road geometry and style stamps.
export function buildStarterPlan(
  cultureId: string,
  lngLat: LngLat,
  opts?: { biomeKey?: BiomeKey; elevationM?: number },
): StarterPreviewPlan {
  const roads = starterRoadGraph();
  const cells = regenerateCells(roads, [], {});
  const idx = cellIndex({ cells, fields: [], terrain: {}, rev: 1 });
  const buildings: StarterPreviewBuilding[] = [];
  let nextId = 1;
  for (const slot of STARTER_SLOTS) {
    const t = BUILDINGS[slot.template];
    if (!t) continue;
    const c0 = idx.at(3, slot.side, slot.i, 0);
    const far = idx.at(3, slot.side, slot.i + t.w - 1, t.d - 1);
    if (!c0 || !far) continue;
    const base = makeBuilding(t, c0, far, nextId++, 0);
    const role = cultureRole(t.id);
    const style = role ? resolveStarterStyle(cultureId, role, lngLat, opts?.biomeKey, opts?.elevationM) : null;
    const building: Building = {
      ...base,
      state: "active",
      done: base.labor,
      paid: true,
      ...(style ? { styleId: style.id, materialProfileId: style.materialProfileId } : {}),
    };
    buildings.push({ slotId: slot.id, building, style });
  }
  return { roads, buildings };
}

// Seeds a brand-new settlement at minute 0 with its starter path, well, and styled starter houses,
// moving founding families into the starter homes and computing initial service coverage.
export function seedStarterSettlement(
  home: SimState,
  cultureId: string,
  lngLat: LngLat,
): SimState {
  const plan = buildStarterPlan(cultureId, lngLat, {
    biomeKey: home.weather.site?.biome,
    elevationM: home.weather.site?.elev,
  });
  const cells = regenerateCells(plan.roads, home.zones.fields, home.zones.terrain);
  const buildings: Record<number, Building> = {};
  const houseIds: number[] = [];
  let maxId = 0;
  for (const entry of plan.buildings) {
    buildings[entry.building.id] = entry.building;
    if (entry.building.id > maxId) maxId = entry.building.id;
    if (entry.building.zone === "res") houseIds.push(entry.building.id);
  }
  const households = { ...home.households };
  const families = Object.values(households).sort((a, b) => a.id - b.id);
  for (let i = 0; i < Math.min(families.length, houseIds.length); i++) {
    const fam = families[i];
    const { shelter: _dropped, ...rest } = fam;
    households[fam.id] = { ...rest, home: houseIds[i] };
  }
  const next: SimState = {
    ...home,
    roads: plan.roads,
    zones: { ...home.zones, cells, rev: home.zones.rev + 1 },
    buildings,
    nextBuildingId: Math.max(home.nextBuildingId, maxId + 1),
    households,
  };
  return {
    ...next,
    coverage: computeCoverage(next),
  };
}
