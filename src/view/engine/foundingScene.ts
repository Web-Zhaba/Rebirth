import { effect, signal } from "@preact/signals";
import { facadeDirection } from "../../buildings/facade";
import { STARTER_FLAG_POS, STARTER_ROAD } from "../../buildings/starter";
import type { Engine } from "../../engine/engine";
import { enuAt, geodeticToEcef } from "../../engine/geo/ellipsoid";
import { TOWN_VERTEX_FLOATS, TownMesh, type TownMeshData } from "../../engine/scene/townMesh";
import { ARRIVAL_DURATION_MS, ARRIVAL_FLAG_IMPACT_AT_MS, sampleFoundingAnim, type SlotAnimFrame } from "../../map/foundingAnim";
import { buildDustFigureVerts, buildFoundingFlagModel, type DustBurst } from "../../map/foundingFlagModel";
import { drapeRoad } from "../../map/groundSeat";
import type { Model, XY } from "../../map/modelGeometry";
import { coverOf, seatedModelOf, type ModelItem } from "../../map/modelItems";
import { prefersReducedMotion } from "../../map/motion";
import { buildRoadModel } from "../../map/roadModels";
import { buildStarterPlan, type StarterPreviewPlan } from "../../sim/starterSettlement";
import { city, frame, state } from "../../simClient";
import { makeFrame, type Frame } from "../../world/frame";
import { clearFoundingStaging, foundingCue, foundingHandoffPending, foundingStaging, type FoundingStaging } from "../foundingScene";
import { GroundSeat } from "./groundSeat";
import { townLight } from "./townLight";
import { townBlend } from "../townEntrance";

// WebGPU renderer for the founding ceremony & persistent town-square flagpole.
// Two lightweight TownMesh drawables:
// 1. stagingMesh — road rollout, staggered building erection, fast style-switch rebuild waves, and 3D dust bursts.
//    Holds seamlessly until the live town's attachModels uploads its first seated buildings (zero-flicker handoff).
// 2. flagMesh — the standalone 3D founding flagpole + billowing cloth, dropping from the sky during staging and
//    remaining on the plaza at (0, 0) in the live town whenever city.flag is set.

export const foundingForestMask = signal<{ frame: Frame; plan: StarterPreviewPlan } | null>(null);
export const liveTownSeated = signal(false);

const EMPTY_MESH: TownMeshData = { vertices: new Float32Array(0), indices: new Uint32Array(0) };
const EMPTY_FIGURES = new Float32Array(0);
const ROAD_STEPS = 96;
const PREVIEW_WIND = 0.72;
const RETRY_FRAMES = 15;
const LIVE_FLAG_MAX_MPP = 2.6;

interface ProjectedPack {
  readonly v: Float32Array<ArrayBuffer>;
  readonly i: Uint32Array<ArrayBuffer>;
  readonly cx: number;
  readonly cy: number;
  readonly baseZ: number;
  readonly height: number;
}

function projectModel(tf: Frame, m: Model, cx = 0, cy = 0, baseZ = 0): ProjectedPack {
  const [lng0, lat0] = tf.toLngLat(0, 0);
  const o = geodeticToEcef(lat0, lng0, 0);
  const { east, north, up } = enuAt(lat0, lng0);
  const p = m.positions;
  const n = p.length / 3;
  const v = new Float32Array(n * TOWN_VERTEX_FLOATS);
  let height = 0;
  for (let k = 0; k < n; k++) {
    const [lng, lat] = tf.toLngLat(p[k * 3], p[k * 3 + 1]);
    const e = geodeticToEcef(lat, lng, p[k * 3 + 2]);
    const dx = e[0] - o[0];
    const dy = e[1] - o[1];
    const dz = e[2] - o[2];
    const at = k * TOWN_VERTEX_FLOATS;
    v[at] = dx * east[0] + dy * east[1] + dz * east[2];
    v[at + 1] = dx * north[0] + dy * north[1] + dz * north[2];
    v[at + 2] = dx * up[0] + dy * up[1] + dz * up[2];
    v[at + 3] = m.normals[k * 3];
    v[at + 4] = m.normals[k * 3 + 1];
    v[at + 5] = m.normals[k * 3 + 2];
    v[at + 6] = m.colors[k * 3];
    v[at + 7] = m.colors[k * 3 + 1];
    v[at + 8] = m.colors[k * 3 + 2];
    v[at + 9] = m.facade[k * 4];
    v[at + 10] = m.facade[k * 4 + 1];
    v[at + 11] = m.facade[k * 4 + 2];
    v[at + 12] = m.facade[k * 4 + 3];
    v[at + 13] = p[k * 3 + 2] - (m.lift?.[k] ?? 0);
    height = Math.max(height, v[at + 13]);
    v[at + 14] = 0;
  }
  return { v, i: Uint32Array.from(m.indices), cx, cy, baseZ, height };
}

// Keep finished courses at full height as the roof rises. Compress only the
// portion above the construction plane, retaining a sliver to avoid z-fighting.
function animatePack(pack: ProjectedPack, { scaleXY, scaleZ, rise = 1 }: SlotAnimFrame): ProjectedPack {
  if (rise >= 1 && Math.abs(scaleXY - 1) < 1e-4 && Math.abs(scaleZ - 1) < 1e-4) return pack;
  const src = pack.v;
  const v = src.slice();
  const { cx, cy, baseZ } = pack;
  const plane = pack.height * rise;
  for (let at = 0; at < v.length; at += TOWN_VERTEX_FLOATS) {
    // The facade shader measures courses and windows in metres above the
    // seated model's floor, not the terrain elevation at the centre of its lot.
    const drop = Math.max(0, src[at + 13] - plane) * 0.99;
    v[at + 13] -= drop;
    v[at] = cx + (src[at] - cx) * scaleXY;
    v[at + 1] = cy + (src[at + 1] - cy) * scaleXY;
    v[at + 2] = baseZ + (src[at + 2] - baseZ - drop) * scaleZ;
  }
  return { ...pack, v };
}

function mergePacks(list: readonly ProjectedPack[]): TownMeshData {
  let nv = 0;
  let ni = 0;
  for (const p of list) {
    nv += p.v.length / TOWN_VERTEX_FLOATS;
    ni += p.i.length;
  }
  if (!ni) return EMPTY_MESH;
  const vertices = new Float32Array(nv * TOWN_VERTEX_FLOATS);
  const indices = new Uint32Array(ni);
  let v = 0;
  let k = 0;
  for (const p of list) {
    vertices.set(p.v, v * TOWN_VERTEX_FLOATS);
    for (let j = 0; j < p.i.length; j++) indices[k + j] = p.i[j] + v;
    v += p.v.length / TOWN_VERTEX_FLOATS;
    k += p.i.length;
  }
  return { vertices, indices };
}

function clearingItemsFor(plan: StarterPreviewPlan): ModelItem[] {
  const out: ModelItem[] = [
    {
      id: "starter-road",
      ring: [[STARTER_ROAD.a[0], STARTER_ROAD.a[1]], [STARTER_ROAD.b[0], STARTER_ROAD.b[1]]],
      height: 0,
      kind: STARTER_ROAD.kind,
      progress: 1,
      style: "road",
    },
    // Reserve a clean open clearing around the central plaza flagpole at (0, 0).
    {
      id: "starter-plaza",
      ring: [[-7, -5], [7, -5], [7, 7], [-7, 7]],
      height: 1,
      kind: "well",
      progress: 1,
      style: "town",
    },
  ];
  for (const entry of plan.buildings) {
    out.push({
      id: `starter-${entry.slotId}`,
      ring: entry.building.footprint,
      height: entry.building.height,
      kind: entry.building.template,
      progress: 1,
      style: "town",
      styleId: entry.building.styleId,
      front: facadeDirection(entry.building),
    });
  }
  return out;
}

function slotItem(entry: StarterPreviewPlan["buildings"][number]): ModelItem {
  const b = entry.building;
  return {
    id: `starter-${entry.slotId}`,
    ring: b.footprint,
    height: b.height,
    kind: b.template,
    progress: 1,
    style: "town",
    styleId: b.styleId,
    level: b.level,
    front: facadeDirection(b),
  };
}

function centroidOf(ring: readonly XY[]): XY {
  let x = 0;
  let y = 0;
  for (const p of ring) {
    x += p[0];
    y += p[1];
  }
  return [x / Math.max(1, ring.length), y / Math.max(1, ring.length)];
}

export function attachFoundingScene(engine: Engine, town: TownMesh): void {
  const stagingMesh = new TownMesh(engine.device, engine.target, engine.frameU.layout);
  const flagMesh = new TownMesh(engine.device, engine.target, engine.frameU.layout);
  engine.drawables.push(stagingMesh, flagMesh);

  const seat = new GroundSeat(engine);
  const packCache = new Map<string, ProjectedPack>();
  let tf: Frame | null = null;
  let originKey = "";
  let planKey = "";
  let prevPlanKey = "";
  let curPlan: StarterPreviewPlan | null = null;
  let prevPlan: StarterPreviewPlan | null = null;
  let wait = 0;
  let lastRoadStep = -1;
  let lastBuildingsSig = "";
  let stagingVisible = false;
  let flagOriginKey = "";
  let flagVisible = false;
  let lastFlagDraw = 0;
  let lastFlagKey = "";

  const clearStagingDraw = () => {
    if (!stagingVisible) return;
    stagingMesh.setRoads(EMPTY_MESH);
    stagingMesh.setBuildings(EMPTY_MESH);
    stagingMesh.setFigures(EMPTY_FIGURES, 0);
    stagingVisible = false;
    lastRoadStep = -1;
    lastBuildingsSig = "";
  };

  const clearFlagDraw = () => {
    if (!flagVisible) return;
    flagMesh.setBuildings(EMPTY_MESH);
    flagVisible = false;
    lastFlagKey = "";
  };

  // Sync forest clearing mask whenever staging site changes.
  effect(() => {
    const st = foundingStaging.value;
    if (!st) {
      foundingForestMask.value = null;
      return;
    }
    const f = makeFrame(st.lngLat[1], st.lngLat[0]);
    const p = buildStarterPlan(st.cultureId, st.lngLat, { biomeKey: st.biomeKey, elevationM: st.elevationM });
    foundingForestMask.value = { frame: f, plan: p };
  });

  const groundFn = (localFrame: Frame) => (x: number, y: number): number | null => {
    const [lng, lat] = localFrame.toLngLat(x, y);
    return engine.groundAt(lat, lng);
  };

  const ensurePlans = (st: FoundingStaging) => {
    const k = `${st.lngLat[0]},${st.lngLat[1]}|${st.cultureId}|${st.biomeKey ?? ""}|${st.elevationM ?? ""}`;
    if (k !== planKey) {
      planKey = k;
      curPlan = buildStarterPlan(st.cultureId, st.lngLat, { biomeKey: st.biomeKey, elevationM: st.elevationM });
      lastBuildingsSig = "";
    }
    const pk = st.prevCultureId
      ? `${st.lngLat[0]},${st.lngLat[1]}|${st.prevCultureId}|${st.biomeKey ?? ""}|${st.elevationM ?? ""}`
      : "";
    if (pk !== prevPlanKey) {
      prevPlanKey = pk;
      prevPlan = st.prevCultureId
        ? buildStarterPlan(st.prevCultureId, st.lngLat, { biomeKey: st.biomeKey, elevationM: st.elevationM })
        : null;
      lastBuildingsSig = "";
    }
  };

  const slotPack = (
    localFrame: Frame,
    entry: StarterPreviewPlan["buildings"][number],
    seatAt: (x: number, y: number) => number,
  ): ProjectedPack => {
    const k = `bldg|${entry.slotId}|${entry.building.styleId ?? ""}`;
    const hit = packCache.get(k);
    if (hit) return hit;
    const [cx, cy] = centroidOf(entry.building.footprint);
    const baseZ = seatAt(cx, cy);
    const model = seatedModelOf(slotItem(entry), seatAt);
    const pack = projectModel(localFrame, model, cx, cy, baseZ);
    packCache.set(k, pack);
    return pack;
  };

  engine.onBeforeFrame((now) => {
    stagingMesh.look = town.look;
    flagMesh.look = town.look;

    const st = foundingStaging.peek();
    const liveCity = city.peek();
    const liveFrame = frame.peek();

    // Seamless handoff: once the real town is loaded and attachModels has seated its first buildings,
    // drop the staging preview mesh on that exact frame so there is zero blank-frame flicker or double-draw.
    if (liveCity && liveFrame) {
      if (st && (!foundingHandoffPending.peek() || liveTownSeated.peek())) {
        foundingHandoffPending.value = false;
        clearFoundingStaging();
        clearStagingDraw();
      }
      // Keep the waving plaza flagpole permanently standing at (0, 0) in the live town whenever a flag is chosen.
      if (liveCity.flag && engine.metersPerPixel() <= LIVE_FLAG_MAX_MPP) {
        const [lng0, lat0] = liveFrame.toLngLat(0, 0);
        const fKey = `${lng0},${lat0}`;
        if (fKey !== flagOriginKey) {
          flagOriginKey = fKey;
          flagMesh.setOrigin(lat0, lng0);
          lastFlagKey = "";
        }
        const [flng, flat] = liveFrame.toLngLat(STARTER_FLAG_POS[0], STARTER_FLAG_POS[1]);
        const gz = engine.groundAt(flat, flng);
        if (gz !== null) {
          const reduced = prefersReducedMotion();
          const windRaw = state.peek()?.weather?.now.wind ?? 4;
          const wind = PREVIEW_WIND + (Math.min(1.15, Math.max(0.28, windRaw / 9)) - PREVIEW_WIND) * townBlend();
          const shouldStep = !flagVisible || (!reduced && now - lastFlagDraw >= 33) || lastFlagKey !== JSON.stringify(liveCity.flag);
          if (shouldStep) {
            lastFlagDraw = now;
            lastFlagKey = JSON.stringify(liveCity.flag);
            const flagModel = buildFoundingFlagModel(STARTER_FLAG_POS[0], STARTER_FLAG_POS[1], gz, liveCity.flag, {
              phase: reduced ? 0.6 : now * 0.001,
              wind,
              unfurl: 1,
            });
            const packed = projectModel(liveFrame, flagModel);
            flagMesh.setBuildings(mergePacks([packed]));
            flagVisible = true;
          }
        }
      } else {
        clearFlagDraw();
      }
      if (!foundingStaging.peek()) return;
    }

    const active = foundingStaging.peek();
    if (!active) {
      clearStagingDraw();
      if (!liveCity) clearFlagDraw();
      return;
    }

    // ---- Pre-founding staging scene ----
    const [lng0, lat0] = active.lngLat;
    const key = `${lng0},${lat0}`;
    if (key !== originKey) {
      originKey = key;
      tf = makeFrame(lat0, lng0);
      packCache.clear();
      stagingMesh.setOrigin(lat0, lng0);
      flagMesh.setOrigin(lat0, lng0);
      flagOriginKey = key;
      lastRoadStep = -1;
      lastBuildingsSig = "";
      wait = 0;
    }
    const localFrame = tf!;
    // The live mesh has no local axes before founding. Use the actual plaza
    // basis so the same walls face the sun on both sides of the mesh swap.
    const { light, strength, daylight } = townLight(stagingMesh.toLocal(engine.light(engine.state).sun));
    stagingMesh.look = flagMesh.look = { ...town.look, light, daylight, sunStrength: strength };
    ensurePlans(active);
    if (!curPlan) return;

    const g = groundFn(localFrame);
    const cover = coverOf(clearingItemsFor(curPlan));
    const flagGround = g(STARTER_FLAG_POS[0], STARTER_FLAG_POS[1]);
    if (flagGround === null || cover.some(([x, y]) => g(x, y) === null)) return;

    // Re-seat cached meshes if finer DEM pages streamed in beneath the site.
    if (wait-- <= 0) {
      wait = RETRY_FRAMES;
      seat.cover(
        cover.map(([x, y]) => {
          const [lng, lat] = localFrame.toLngLat(x, y);
          return [lat, lng];
        }),
      );
      if (seat.finer()) {
        packCache.clear();
        lastRoadStep = -1;
        lastBuildingsSig = "";
      }
      seat.seated();
    }

    const seatAt = (x: number, y: number) => g(x, y) ?? flagGround;
    const reduced = prefersReducedMotion();
    active.clock.ready(now);
    const elapsed = active.clock.elapsed(now);
    if (active.mode === "staging") {
      foundingCue.value = reduced || elapsed >= ARRIVAL_DURATION_MS ? "ready"
        : elapsed >= ARRIVAL_FLAG_IMPACT_AT_MS ? "impact" : "approach";
    }
    const sample = sampleFoundingAnim(
      {
        mode: active.mode,
        startedAt: now - elapsed,
        styleChangedAt: active.styleChangedAt,
        retractStartedAt: active.retractStartedAt,
        flagEditedAt: active.flagEditedAt,
        slotCount: curPlan.buildings.length,
        reducedMotion: reduced,
      },
      now,
    );

    if (sample.retractDone) {
      clearFoundingStaging();
      clearStagingDraw();
      clearFlagDraw();
      return;
    }

    // 1. Symmetrical road rollout
    const roadStep = sample.roadFrac <= 0.01 ? 0 : Math.max(1, Math.round(sample.roadFrac * ROAD_STEPS));
    if (roadStep !== lastRoadStep) {
      lastRoadStep = roadStep;
      if (roadStep === 0) {
        stagingMesh.setRoads(EMPTY_MESH);
      } else {
        const frac = roadStep / ROAD_STEPS;
        const midX = (STARTER_ROAD.a[0] + STARTER_ROAD.b[0]) / 2;
        const halfX = ((STARTER_ROAD.b[0] - STARTER_ROAD.a[0]) / 2) * frac;
        const y = STARTER_ROAD.a[1];
        const roadModel = drapeRoad(
          buildRoadModel([[midX - halfX, y], [midX + halfX, y]], STARTER_ROAD.kind),
          seatAt,
        );
        stagingMesh.setRoads(mergePacks([projectModel(localFrame, roadModel)]));
      }
      stagingVisible = true;
    }

    // 2. Starter buildings (erection + style-switch rebuild wave) + dust bursts
    const bursts: DustBurst[] = [];
    if (sample.flag.impactProgress > 0 && sample.flag.impactProgress < 1) {
      bursts.push({
        x: STARTER_FLAG_POS[0],
        y: STARTER_FLAG_POS[1],
        groundZ: flagGround,
        progress: sample.flag.impactProgress,
        radius: 8.5,
        ring: true,
      });
    }

    const bSigParts: string[] = [planKey, prevPlanKey];
    const renderSlots: { entry: StarterPreviewPlan["buildings"][number]; slot: SlotAnimFrame }[] = [];
    for (let i = 0; i < curPlan.buildings.length; i++) {
      const slot = sample.slots[i];
      if (!slot?.visible) {
        bSigParts.push("off");
        continue;
      }
      const entry = slot.usePreviousStyle && prevPlan?.buildings[i] ? prevPlan.buildings[i] : curPlan.buildings[i];
      renderSlots.push({ entry, slot });
      bSigParts.push(
        `${entry.building.styleId ?? ""}:${Math.floor((slot.rise ?? 1) * 512)}:${Math.round(slot.scaleZ * 200)}:${Math.round(slot.scaleXY * 200)}`,
      );
      if (slot.dustProgress > 0 && slot.dustProgress < 1) {
        const [cx, cy] = centroidOf(entry.building.footprint);
        bursts.push({
          x: cx,
          y: cy,
          groundZ: seatAt(cx, cy),
          progress: slot.dustProgress,
          radius: entry.building.zone === "res" ? 5.8 : 2.6,
          ring: false,
        });
      }
    }
    const bSig = bSigParts.join("|");
    if (bSig !== lastBuildingsSig) {
      lastBuildingsSig = bSig;
      const packs = renderSlots.map(({ entry, slot }) =>
        animatePack(slotPack(localFrame, entry, seatAt), slot),
      );
      stagingMesh.setBuildings(mergePacks(packs));
      stagingVisible = true;
    }

    // Dynamic 3D dust shockwave & building bursts
    if (bursts.length > 0) {
      const verts = buildDustFigureVerts(bursts);
      stagingMesh.setFigures(verts, verts.length / 9);
      stagingVisible = true;
    } else if (stagingVisible) {
      stagingMesh.setFigures(EMPTY_FIGURES, 0);
    }

    // 3. 3D Sky-dropping & billowing founding flagpole
    const flagAnim = sample.flag;
    if (!flagAnim.visible) {
      clearFlagDraw();
    } else {
      const flagInterval = sample.animating ? 0 : 33;
      const flagSig = JSON.stringify(active.flag);
      if (sample.animating || !flagVisible || flagSig !== lastFlagKey || (!reduced && now - lastFlagDraw >= flagInterval)) {
        lastFlagDraw = now;
        lastFlagKey = flagSig;
        const flagModel = buildFoundingFlagModel(STARTER_FLAG_POS[0], STARTER_FLAG_POS[1], flagGround, active.flag, {
          phase: reduced ? 0.6 : now * 0.001,
          wind: PREVIEW_WIND,
          unfurl: flagAnim.unfurl,
          zOffset: flagAnim.zOffset,
          tiltX: flagAnim.tiltX,
          tiltY: flagAnim.tiltY,
          scaleZ: flagAnim.scaleZ,
          ripple: flagAnim.ripple,
        });
        flagMesh.setBuildings(mergePacks([projectModel(localFrame, flagModel)]));
        flagVisible = true;
      }
    }
  });
}
