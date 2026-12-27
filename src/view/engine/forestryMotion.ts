import { pointAlongPath, tripLength, unit, whereAt, type Rest, type Trip } from "../../map/life";
import type { FieldPatch } from "../../sim/types";
import { WALK_SPEED } from "../../sim/walkNet";
import type { BiomeKey } from "../../world/biomeCatalog";
import { treeAt } from "./incidentMath";
import { visualSpeedMps, type MotionParams, type PlacedTrip } from "./lifeMotion";

type XY = [number, number];

export type ForestryRole = "felling" | "planting";

export type ForestryPhase =
  | "walkToTree"
  | "chop"
  | "fall"
  | "buck"
  | "carryLogs"
  | "dropLogs"
  | "fetchSaplings"
  | "walkToSpot"
  | "plant"
  | "walkToYard";

export interface ForestryPlacement extends PlacedTrip {
  role: ForestryRole;
  phase: ForestryPhase;
  progress: number;
  swingPhase: number;
  axeImpact: boolean;
  tree?: XY;
}

export interface AnimatedTree {
  id: number;
  x: number;
  y: number;
  kind: number;
  height: number;
  variation: number;
  tilt: number;
  tiltDir: number;
  pivotZ: number;
  stump: boolean;
}

export interface FreshStump {
  id: number;
  x: number;
  y: number;
  r: number;
  yaw: number;
}

export interface FreshSapling {
  id: number;
  x: number;
  y: number;
  yaw: number;
  coupeX: number;
  coupeY: number;
}

export interface ForestryEffect {
  kind: "chips" | "crash" | "soil";
  x: number;
  y: number;
  zOffset: number;
  dx: number;
  dy: number;
  progress: number;
  spread: number;
  seed: number;
}

const GOLDEN_ANGLE = 2.399963229728653;
const CHOP_SWINGS = 4;
const CHOP_DURATION = 5.6; // seconds at 1x
const FALL_DURATION = 2.2;
const BUCK_DURATION = 2.0;
const DROP_DURATION = 0.9;
const FETCH_DURATION = 0.9;
const PLANT_DURATION = 3.2;
const PLANTS_PER_BUNDLE = 3;
const STAND_BACK_DIST = 0.88; // m from trunk center while chopping
const STEP_BACK_DIST = 1.65;  // m from trunk center while tree falls
const STUMP_PIVOT_Z = 0.42;   // m cut height
const STUMP_MASK_R = 2.8;
const MAX_STUMPS = 48;
const MAX_SAPLINGS = 64;
const CHOP_HIT_FRAC = 0.70;
const TREE_SLOTS_PER_COUPE = 7;
const PLANT_SLOTS_PER_COUPE = 5;

const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));

const toward = (a: XY, b: XY): XY => {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const d = Math.hypot(dx, dy);
  return d > 1e-5 ? [dx / d, dy / d] : [0, 1];
};

const lerpPt = (a: XY, b: XY, t: number): XY => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

/** Deterministic standing-tree spot inside a forestry coupe around `(cx, cy)`. */
export function coupeTreeSpot(coupe: XY, index: number, yard: XY): XY {
  const slot = ((index % TREE_SLOTS_PER_COUPE) + TREE_SLOTS_PER_COUPE) % TREE_SLOTS_PER_COUPE;
  const seed = Math.round(coupe[0]) * 73856093 ^ Math.round(coupe[1]) * 19349663;
  const baseAngle = unit(seed, 31) * Math.PI * 2;
  const angle = baseAngle + slot * GOLDEN_ANGLE;
  const radius = 1.8 + 4.0 * Math.sqrt((slot + 0.5) / TREE_SLOTS_PER_COUPE);
  let tx = coupe[0] + Math.cos(angle) * radius;
  let ty = coupe[1] + Math.sin(angle) * radius;
  // Keep clear of the yard frontage if a coupe sits close to it.
  const dyx = tx - yard[0], dyy = ty - yard[1];
  const dYard = Math.hypot(dyx, dyy);
  if (dYard < 4.5 && dYard > 1e-4) {
    tx = yard[0] + (dyx / dYard) * 4.5;
    ty = yard[1] + (dyy / dYard) * 4.5;
  }
  return [tx, ty];
}

/** Deterministic planting spot inside a depleted coupe around `(cx, cy)`. */
export function coupePlantSpot(coupe: XY, index: number): XY {
  const slot = ((index % PLANT_SLOTS_PER_COUPE) + PLANT_SLOTS_PER_COUPE) % PLANT_SLOTS_PER_COUPE;
  const seed = Math.round(coupe[0]) * 19349663 ^ Math.round(coupe[1]) * 83492791;
  const baseAngle = unit(seed, 53) * Math.PI * 2;
  const angle = baseAngle + slot * GOLDEN_ANGLE;
  const radius = 1.4 + 4.4 * Math.sqrt((slot + 0.5) / PLANT_SLOTS_PER_COUPE);
  return [coupe[0] + Math.cos(angle) * radius, coupe[1] + Math.sin(angle) * radius];
}

/** Smooth physical tilt curve (radians) as a felled tree creaks, accelerates, and settles on the ground. */
export function fallTilt(progress: number, targetAngle = Math.PI / 2): number {
  const p = clamp(progress, 0, 1);
  if (p < 0.25) {
    const u = p / 0.25;
    return targetAngle * 0.055 * u * u;
  }
  if (p < 0.82) {
    const u = (p - 0.25) / 0.57;
    return targetAngle * (0.055 + 0.945 * Math.pow(u, 2.3));
  }
  const u = (p - 0.82) / 0.18;
  return targetAngle * (1 - 0.032 * Math.sin(u * Math.PI) * (1 - u));
}

/** Transient damped shudder (radians) right after an axe blow hits the trunk. */
export function chopShake(swingPhase: number): number {
  const frac = swingPhase - Math.floor(swingPhase);
  const age = (frac - CHOP_HIT_FRAC + 1) % 1;
  if (age >= 0.30) return 0;
  return 0.032 * Math.exp(-age * 11) * Math.sin(age * 46);
}

interface WorkerState {
  who: number;
  sex: "m" | "f";
  age: number;
  role: ForestryRole;
  yard: XY;
  coupe: XY;
  phase: ForestryPhase;
  progress: number;
  walked: number;
  path: XY[];
  pathLen: number;
  pathDist: number;
  spotIndex: number;
  bundleLeft: number;
  plantedHere: boolean;
  // Feller target tree metadata
  treeId: number;
  treeAt: XY;
  treeKind: number;
  treeHeight: number;
  treeVar: number;
  standAt: XY;
  stepBackAt: XY;
  buckAt: XY;
  fallDir: number;
  targetAngle: number;
  lastCrashEmitted: boolean;
}

interface OrphanFall {
  id: number;
  x: number;
  y: number;
  kind: number;
  height: number;
  variation: number;
  fallDir: number;
  targetAngle: number;
  progress: number;
}

export interface ForestryStepContext {
  biome?: BiomeKey;
  patches?: readonly FieldPatch[];
  groundAt?: (x: number, y: number) => number | null;
  skipWho?: (who: number) => boolean;
}

/**
 * Stateful real-time motion controller for forestry woodcutters (felling + automatic replanting).
 * Runs during a woodcutter's work shift, animating walking into the woods, chopping real pinned trees,
 * falling trunks with stumps, log hauling back to the yard, and replanting saplings on felled coupes.
 */
export class ForestryMotion {
  private workers = new Map<number, WorkerState>();
  private orphans: OrphanFall[] = [];
  private stumpList: FreshStump[] = [];
  private saplingList: FreshSapling[] = [];
  private treeList: AnimatedTree[] = [];
  private nextId = 1;
  private version = 0;

  readonly active = new Map<number, ForestryPlacement>();
  readonly effects: ForestryEffect[] = [];

  reset(): void {
    this.workers.clear();
    this.orphans.length = 0;
    this.stumpList.length = 0;
    this.saplingList.length = 0;
    this.treeList.length = 0;
    this.active.clear();
    this.effects.length = 0;
    this.version++;
  }

  get structureVersion(): number {
    return this.version;
  }

  get trees(): readonly AnimatedTree[] {
    return this.treeList;
  }

  get stumps(): readonly FreshStump[] {
    return this.stumpList;
  }

  get saplings(): readonly FreshSapling[] {
    return this.saplingList;
  }

  private bump(): void {
    this.version++;
  }

  private recordStump(x: number, y: number, yaw: number): void {
    // Avoid duplicating a stump right on top of an existing one.
    for (const s of this.stumpList) {
      if ((s.x - x) ** 2 + (s.y - y) ** 2 < 2.25) return;
    }
    this.stumpList.push({ id: this.nextId++, x, y, r: STUMP_MASK_R, yaw });
    if (this.stumpList.length > MAX_STUMPS) this.stumpList.shift();
    this.bump();
  }

  private recordSapling(x: number, y: number, coupe: XY, yaw: number): void {
    for (const s of this.saplingList) {
      if ((s.x - x) ** 2 + (s.y - y) ** 2 < 1.2) return;
    }
    this.saplingList.push({ id: this.nextId++, x, y, yaw, coupeX: coupe[0], coupeY: coupe[1] });
    if (this.saplingList.length > MAX_SAPLINGS) this.saplingList.shift();
  }

  private pruneAgainstPatches(patches: readonly FieldPatch[] | undefined): void {
    if (!patches?.length) return;
    if (this.stumpList.length) {
      let removed = false;
      for (let i = this.stumpList.length - 1; i >= 0; i--) {
        const s = this.stumpList[i];
        const covered = patches.some(
          (p) => p.kind === "forestry" && (p.x - s.x) ** 2 + (p.y - s.y) ** 2 <= (p.r + 1.5) ** 2,
        );
        if (covered) {
          this.stumpList.splice(i, 1);
          removed = true;
        }
      }
      if (removed) this.bump();
    }
    if (this.saplingList.length) {
      for (let i = this.saplingList.length - 1; i >= 0; i--) {
        const sp = this.saplingList[i];
        // Retire temporary saplings once the coupe is no longer depleted (now recovering/mature).
        const stillDepleted = patches.some(
          (p) => p.kind === "forestry" && p.phase === "depleted" && (p.x - sp.coupeX) ** 2 + (p.y - sp.coupeY) ** 2 <= (p.r + 3) ** 2,
        );
        if (!stillDepleted) this.saplingList.splice(i, 1);
      }
    }
  }

  private pickTreeFor(w: WorkerState, ctx: ForestryStepContext): void {
    const spot = coupeTreeSpot(w.coupe, w.spotIndex, w.yard);
    const info = treeAt(ctx.biome, spot[0], spot[1]);
    // Stand on the yard-facing side of the trunk so the woodcutter approaches naturally.
    const toYard = toward(spot, w.yard);
    const standAt: XY = [spot[0] + toYard[0] * STAND_BACK_DIST, spot[1] + toYard[1] * STAND_BACK_DIST];
    const stepBackAt: XY = [spot[0] + toYard[0] * STEP_BACK_DIST, spot[1] + toYard[1] * STEP_BACK_DIST];
    // Fall away/sideways from the woodcutter (+70° to +160° off toYard, alternating sides).
    const baseAz = Math.atan2(toYard[1], toYard[0]);
    const side = unit(w.who + w.spotIndex * 17, 61) < 0.5 ? 1 : -1;
    const fallDir = baseAz + side * (1.25 + unit(w.who + w.spotIndex * 31, 67) * 1.15);
    const fx = Math.cos(fallDir);
    const fy = Math.sin(fallDir);
    let targetAngle = Math.PI / 2;
    if (ctx.groundAt) {
      const g0 = ctx.groundAt(spot[0], spot[1]);
      const sampleDist = Math.max(3, info.height * 0.55);
      const g1 = ctx.groundAt(spot[0] + fx * sampleDist, spot[1] + fy * sampleDist);
      if (g0 !== null && g1 !== null) {
        targetAngle = clamp(Math.PI / 2 - Math.atan2(g1 - g0, sampleDist), 1.24, 1.76);
      }
    }
    // Stand slightly beside the fallen trunk (~1.8 m along the fall line, offset 0.75 m sideways) to buck logs.
    const buckAt: XY = [spot[0] + fx * 1.8 - fy * 0.75 * side, spot[1] + fy * 1.8 + fx * 0.75 * side];
    w.treeId = this.nextId++;
    w.treeAt = spot;
    w.treeKind = info.kind;
    w.treeHeight = info.height;
    w.treeVar = info.variation;
    w.standAt = standAt;
    w.stepBackAt = stepBackAt;
    w.buckAt = buckAt;
    w.fallDir = fallDir;
    w.targetAngle = targetAngle;
    w.lastCrashEmitted = false;
    this.bump();
  }

  private setWalk(w: WorkerState, from: XY, to: XY): void {
    w.path = [from, to];
    w.pathLen = tripLength(w.path);
    w.pathDist = 0;
    w.progress = 0;
  }

  private currentPos(w: WorkerState): XY {
    if (w.phase === "walkToTree" || w.phase === "carryLogs" || w.phase === "walkToSpot" || w.phase === "walkToYard") {
      const pt = pointAlongPath(w.path, w.pathDist, w.pathLen);
      return pt ? pt.at : w.path[w.path.length - 1];
    }
    if (w.phase === "chop") return w.standAt;
    if (w.phase === "fall") return lerpPt(w.standAt, w.stepBackAt, clamp(w.progress * 3.5, 0, 1));
    if (w.phase === "buck") return w.buckAt;
    if (w.phase === "plant") return w.path[w.path.length - 1] ?? w.coupe;
    return w.yard;
  }

  private createWorker(rest: Rest, role: ForestryRole, ctx: ForestryStepContext): WorkerState {
    const yard: XY = rest.workDoor ?? rest.work!.at!;
    const coupe: XY = rest.work!.at!;
    const stagger = unit(rest.who, 91);
    const w: WorkerState = {
      who: rest.who,
      sex: rest.sex,
      age: rest.age,
      role,
      yard,
      coupe,
      phase: role === "felling" ? "walkToTree" : "walkToSpot",
      progress: 0,
      walked: 0,
      path: [yard, coupe],
      pathLen: 0,
      pathDist: 0,
      spotIndex: Math.floor(unit(rest.who, 83) * TREE_SLOTS_PER_COUPE),
      bundleLeft: PLANTS_PER_BUNDLE,
      plantedHere: false,
      treeId: 0,
      treeAt: coupe,
      treeKind: 0,
      treeHeight: 11,
      treeVar: 0.5,
      standAt: coupe,
      stepBackAt: coupe,
      buckAt: coupe,
      fallDir: 0,
      targetAngle: Math.PI / 2,
      lastCrashEmitted: false,
    };

    if (role === "felling") {
      this.pickTreeFor(w, ctx);
      if (stagger < 0.35) {
        w.phase = "chop";
        w.progress = (stagger / 0.35) * 0.65;
        w.path = [yard, w.standAt];
        w.pathLen = tripLength(w.path);
        w.pathDist = w.pathLen;
      } else if (stagger < 0.65) {
        w.phase = "walkToTree";
        this.setWalk(w, yard, w.standAt);
        w.pathDist = w.pathLen * ((stagger - 0.35) / 0.30) * 0.75;
      } else {
        w.phase = "carryLogs";
        this.setWalk(w, w.buckAt, yard);
        w.pathDist = w.pathLen * ((stagger - 0.65) / 0.35) * 0.7;
      }
    } else {
      const spot = coupePlantSpot(coupe, w.spotIndex);
      const approach = toward(yard, spot);
      const stand: XY = [spot[0] - approach[0] * 0.45, spot[1] - approach[1] * 0.45];
      if (stagger < 0.4) {
        w.phase = "plant";
        w.progress = (stagger / 0.4) * 0.45;
        w.path = [yard, stand];
        w.pathLen = tripLength(w.path);
        w.pathDist = w.pathLen;
      } else {
        w.phase = "walkToSpot";
        this.setWalk(w, yard, stand);
        w.pathDist = w.pathLen * ((stagger - 0.4) / 0.6) * 0.75;
      }
    }
    return w;
  }

  private releaseTree(w: WorkerState): void {
    if (w.role !== "felling" || !w.treeId) return;
    if (w.phase === "fall" && w.progress < 0.99) {
      // Never cut off a tree mid-fall: hand it to orphans so it finishes hitting the ground.
      this.orphans.push({
        id: w.treeId,
        x: w.treeAt[0],
        y: w.treeAt[1],
        kind: w.treeKind,
        height: w.treeHeight,
        variation: w.treeVar,
        fallDir: w.fallDir,
        targetAngle: w.targetAngle,
        progress: w.progress,
      });
    } else {
      this.bump();
    }
    w.treeId = 0;
  }

  step(
    rests: readonly Rest[],
    walksByWho: ReadonlyMap<number, readonly Trip[]> | null,
    minuteOfDay: number,
    dtSec: number,
    params: MotionParams,
    ctx: ForestryStepContext = {},
  ): void {
    this.active.clear();
    this.effects.length = 0;
    this.pruneAgainstPatches(ctx.patches);

    const eligible = new Map<number, { rest: Rest; role: ForestryRole }>();
    for (const rest of rests) {
      const work = rest.work;
      if (!work || work.build || !work.at || !rest.workDoor) continue;
      if (work.task !== "felling" && work.task !== "planting") continue;
      if (ctx.skipWho?.(rest.who)) continue;
      const walks = walksByWho?.get(rest.who) ?? [];
      if (whereAt(rest, walks, minuteOfDay).where !== "work") continue;
      eligible.set(rest.who, { rest, role: work.task });
    }

    // Remove workers who left shift / changed jobs / were overridden by emergencies.
    for (const [who, w] of this.workers) {
      if (!eligible.has(who)) {
        this.releaseTree(w);
        this.workers.delete(who);
      }
    }

    // Create or smoothly retarget active forestry workers.
    for (const [who, { rest, role }] of eligible) {
      const existing = this.workers.get(who);
      const coupe = rest.work!.at!;
      const yard = rest.workDoor!;
      if (!existing) {
        this.workers.set(who, this.createWorker(rest, role, ctx));
      } else {
        existing.sex = rest.sex;
        existing.age = rest.age;
        existing.yard = yard;
        const coupeMoved = (existing.coupe[0] - coupe[0]) ** 2 + (existing.coupe[1] - coupe[1]) ** 2 > 1;
        if (existing.role !== role || coupeMoved) {
          const from = this.currentPos(existing);
          this.releaseTree(existing);
          existing.role = role;
          existing.coupe = coupe;
          existing.plantedHere = false;
          if (role === "felling") {
            this.pickTreeFor(existing, ctx);
            existing.phase = "walkToTree";
            this.setWalk(existing, from, existing.standAt);
          } else {
            existing.bundleLeft = PLANTS_PER_BUNDLE;
            const spot = coupePlantSpot(coupe, existing.spotIndex);
            const approach = toward(from, spot);
            const stand: XY = [spot[0] - approach[0] * 0.45, spot[1] - approach[1] * 0.45];
            existing.phase = "walkToSpot";
            this.setWalk(existing, from, stand);
          }
        }
      }
    }

    const dt = clamp(Number.isFinite(dtSec) ? dtSec : 0, 0, 0.25);
    const simRunning = params.gameMinPerSec > 0;
    const rate = !simRunning ? 0 : params.mode === "fp" ? 1 : clamp(params.gameMinPerSec / 4, 0.5, 2.6);

    // Advance orphaned falling trees so they always finish falling naturally.
    for (let i = this.orphans.length - 1; i >= 0; i--) {
      const o = this.orphans[i];
      const prev = o.progress;
      o.progress = Math.min(1, o.progress + (dt * rate) / FALL_DURATION);
      if (prev < 0.82 && o.progress >= 0.82) {
        this.effects.push({
          kind: "crash",
          x: o.x + Math.cos(o.fallDir) * (o.height * 0.55),
          y: o.y + Math.sin(o.fallDir) * (o.height * 0.55),
          zOffset: 0.4,
          dx: Math.cos(o.fallDir),
          dy: Math.sin(o.fallDir),
          progress: 0.05,
          spread: 3.4,
          seed: o.id * 17,
        });
      }
      if (o.progress >= 1) {
        this.recordStump(o.x, o.y, o.fallDir);
        this.orphans.splice(i, 1);
        this.bump();
      }
    }

    // Advance each active forestry worker.
    const nextTrees: AnimatedTree[] = [];
    for (const o of this.orphans) {
      nextTrees.push({
        id: o.id,
        x: o.x,
        y: o.y,
        kind: o.kind,
        height: o.height,
        variation: o.variation,
        tilt: fallTilt(o.progress, o.targetAngle),
        tiltDir: o.fallDir,
        pivotZ: STUMP_PIVOT_Z,
        stump: true,
      });
    }

    for (const w of this.workers.values()) {
      const paused = !simRunning || (params.pausedWho != null && params.pausedWho === w.who);
      const dummyTrip: Trip = {
        id: -100000 - w.who,
        kind: "walk",
        pts: w.path,
        depart: 0,
        speed: WALK_SPEED,
        who: w.who,
        sex: w.sex,
        age: w.age,
        purpose: "work",
        midday: true,
        ...(w.phase === "carryLogs" ? { carry: true as const, carryCargo: "logs" as const }
          : w.phase === "walkToSpot" ? { carry: true as const, carryCargo: "saplings" as const } : {}),
      };
      const walkSpeed = paused ? 0 : visualSpeedMps(dummyTrip, params.mode, params.mpp, params.gameMinPerSec);
      const wRate = paused ? 0 : rate;

      let left = dt;
      let axeImpact = false;
      for (let guard = 0; guard < 6 && left > 1e-6 && !paused; guard++) {
        if (w.phase === "walkToTree" || w.phase === "carryLogs" || w.phase === "walkToSpot" || w.phase === "walkToYard") {
          if (w.pathLen <= 0.05 || walkSpeed <= 0) {
            w.pathDist = w.pathLen;
            left = 0;
            this.finishPhase(w, ctx);
            break;
          }
          const remDist = Math.max(0, w.pathLen - w.pathDist);
          const stepDist = walkSpeed * left;
          if (stepDist < remDist) {
            w.pathDist += stepDist;
            w.walked += stepDist;
            w.progress = w.pathLen > 0 ? w.pathDist / w.pathLen : 1;
            left = 0;
          } else {
            w.walked += remDist;
            w.pathDist = w.pathLen;
            w.progress = 1;
            left -= remDist / walkSpeed;
            this.finishPhase(w, ctx);
          }
        } else {
          const dur =
            w.phase === "chop" ? CHOP_DURATION / wRate
              : w.phase === "fall" ? FALL_DURATION / wRate
                : w.phase === "buck" ? BUCK_DURATION / wRate
                  : w.phase === "dropLogs" ? DROP_DURATION / wRate
                    : w.phase === "fetchSaplings" ? FETCH_DURATION / wRate
                      : PLANT_DURATION / wRate;
          const prevProg = w.progress;
          const rem = (1 - w.progress) * dur;
          if (left < rem) {
            w.progress += left / dur;
            left = 0;
          } else {
            w.progress = 1;
            left -= rem;
          }
          if (w.phase === "chop") {
            const prevSwing = prevProg * CHOP_SWINGS;
            const curSwing = w.progress * CHOP_SWINGS;
            if (Math.floor(prevSwing - CHOP_HIT_FRAC) < Math.floor(curSwing - CHOP_HIT_FRAC)) axeImpact = true;
          }
          if (w.phase === "plant" && !w.plantedHere && w.progress >= 0.52) {
            w.plantedHere = true;
            const spot = coupePlantSpot(w.coupe, w.spotIndex);
            this.recordSapling(spot[0], spot[1], w.coupe, unit(w.who + w.spotIndex * 13, 79) * Math.PI * 2);
          }
          if (w.progress >= 1) this.finishPhase(w, ctx);
        }
      }

      // Compute final pose position, direction, effects, and pinned tree state.
      const moving = w.phase === "walkToTree" || w.phase === "carryLogs" || w.phase === "walkToSpot" || w.phase === "walkToYard";
      let at: XY;
      let dir: XY;
      if (moving) {
        const pt = pointAlongPath(w.path, Math.min(w.pathDist, w.pathLen), w.pathLen);
        at = pt ? pt.at : w.path[w.path.length - 1];
        dir = pt ? pt.dir : toward(w.path[0], w.path[w.path.length - 1]);
      } else if (w.phase === "chop") {
        at = w.standAt;
        dir = toward(w.standAt, w.treeAt);
      } else if (w.phase === "fall") {
        at = lerpPt(w.standAt, w.stepBackAt, clamp(w.progress * 3.5, 0, 1));
        dir = toward(at, w.treeAt);
      } else if (w.phase === "buck") {
        at = w.buckAt;
        const trunkMid: XY = [w.treeAt[0] + Math.cos(w.fallDir) * 1.8, w.treeAt[1] + Math.sin(w.fallDir) * 1.8];
        dir = toward(w.buckAt, trunkMid);
      } else if (w.phase === "plant") {
        const spot = coupePlantSpot(w.coupe, w.spotIndex);
        const approach = toward(w.yard, spot);
        at = [spot[0] - approach[0] * 0.45, spot[1] - approach[1] * 0.45];
        dir = approach;
      } else {
        at = w.yard;
        dir = toward(w.yard, w.coupe);
      }

      const swingPhase = w.phase === "chop" ? w.progress * CHOP_SWINGS : w.phase === "buck" ? w.progress * 2 : 0;

      // Emit GPU micro-effects (wood chips, falling canopy crash, planting soil flecks).
      if (w.phase === "chop") {
        const frac = swingPhase - Math.floor(swingPhase);
        const chipAge = (frac - CHOP_HIT_FRAC + 1) % 1;
        if (chipAge < 0.28) {
          this.effects.push({
            kind: "chips",
            x: w.treeAt[0] - dir[0] * 0.16,
            y: w.treeAt[1] - dir[1] * 0.16,
            zOffset: 0.62,
            dx: -dir[0],
            dy: -dir[1],
            progress: chipAge / 0.28,
            spread: 0.9,
            seed: w.who * 31 + Math.floor(swingPhase) * 7,
          });
        }
      } else if (w.phase === "fall" && w.progress >= 0.78) {
        this.effects.push({
          kind: "crash",
          x: w.treeAt[0] + Math.cos(w.fallDir) * (w.treeHeight * 0.55),
          y: w.treeAt[1] + Math.sin(w.fallDir) * (w.treeHeight * 0.55),
          zOffset: 0.45,
          dx: Math.cos(w.fallDir),
          dy: Math.sin(w.fallDir),
          progress: clamp((w.progress - 0.78) / 0.22, 0.02, 1),
          spread: 3.4,
          seed: w.treeId * 17,
        });
      } else if (w.phase === "buck") {
        const frac = swingPhase - Math.floor(swingPhase);
        const chipAge = (frac - CHOP_HIT_FRAC + 1) % 1;
        if (chipAge < 0.26) {
          this.effects.push({
            kind: "chips",
            x: w.treeAt[0] + Math.cos(w.fallDir) * 1.8,
            y: w.treeAt[1] + Math.sin(w.fallDir) * 1.8,
            zOffset: 0.28,
            dx: -dir[0],
            dy: -dir[1],
            progress: chipAge / 0.26,
            spread: 0.7,
            seed: w.who * 43 + Math.floor(swingPhase) * 11,
          });
        }
      } else if (w.phase === "plant") {
        const spot = coupePlantSpot(w.coupe, w.spotIndex);
        if (w.progress >= 0.22 && w.progress <= 0.46) {
          this.effects.push({
            kind: "soil",
            x: spot[0],
            y: spot[1],
            zOffset: 0.06,
            dx: -dir[0],
            dy: -dir[1],
            progress: (w.progress - 0.22) / 0.24,
            spread: 0.45,
            seed: w.who * 19 + w.spotIndex * 5,
          });
        } else if (w.progress >= 0.58 && w.progress <= 0.78) {
          this.effects.push({
            kind: "soil",
            x: spot[0],
            y: spot[1],
            zOffset: 0.05,
            dx: dir[0],
            dy: dir[1],
            progress: (w.progress - 0.58) / 0.20,
            spread: 0.35,
            seed: w.who * 23 + w.spotIndex * 7,
          });
        }
      }

      // Emit the worker's pinned tree during walkToTree, chop, fall, and buck.
      if (w.role === "felling" && w.treeId && (w.phase === "walkToTree" || w.phase === "chop" || w.phase === "fall" || w.phase === "buck")) {
        let tilt = 0;
        let tiltDir = w.fallDir;
        let pivotZ = 0;
        let stump = false;
        if (w.phase === "chop") {
          tilt = chopShake(swingPhase);
          tiltDir = Math.atan2(dir[1], dir[0]);
          pivotZ = 0;
        } else if (w.phase === "fall") {
          tilt = fallTilt(w.progress, w.targetAngle);
          pivotZ = STUMP_PIVOT_Z;
          stump = true;
        } else if (w.phase === "buck") {
          tilt = w.targetAngle;
          pivotZ = STUMP_PIVOT_Z;
          stump = true;
        }
        nextTrees.push({
          id: w.treeId,
          x: w.treeAt[0],
          y: w.treeAt[1],
          kind: w.treeKind,
          height: w.treeHeight,
          variation: w.treeVar,
          tilt,
          tiltDir,
          pivotZ,
          stump,
        });
      }

      this.active.set(w.who, {
        trip: dummyTrip,
        at,
        dir,
        walked: w.walked,
        speedMps: moving ? walkSpeed : 0,
        role: w.role,
        phase: w.phase,
        progress: w.progress,
        swingPhase,
        axeImpact,
        ...(w.role === "felling" && w.treeId ? { tree: w.treeAt } : {}),
      });
    }

    this.treeList = nextTrees;
  }

  private finishPhase(w: WorkerState, ctx: ForestryStepContext): void {
    w.progress = 0;
    if (w.role === "felling") {
      switch (w.phase) {
        case "walkToTree":
          w.phase = "chop";
          break;
        case "chop":
          w.phase = "fall";
          break;
        case "fall":
          w.phase = "buck";
          break;
        case "buck": {
          // Fallen tree is bucked into logs: leave a fresh stump, clear tree pin, carry logs to yard.
          this.recordStump(w.treeAt[0], w.treeAt[1], w.fallDir);
          w.treeId = 0;
          this.bump();
          w.phase = "carryLogs";
          this.setWalk(w, w.buckAt, w.yard);
          break;
        }
        case "carryLogs":
          w.phase = "dropLogs";
          break;
        case "dropLogs":
          w.spotIndex = (w.spotIndex + 1) % TREE_SLOTS_PER_COUPE;
          this.pickTreeFor(w, ctx);
          w.phase = "walkToTree";
          this.setWalk(w, w.yard, w.standAt);
          break;
      }
      return;
    }

    // Planting cycle
    switch (w.phase) {
      case "fetchSaplings": {
        w.bundleLeft = PLANTS_PER_BUNDLE;
        const spot = coupePlantSpot(w.coupe, w.spotIndex);
        const approach = toward(w.yard, spot);
        const stand: XY = [spot[0] - approach[0] * 0.45, spot[1] - approach[1] * 0.45];
        w.phase = "walkToSpot";
        this.setWalk(w, w.yard, stand);
        break;
      }
      case "walkToSpot":
        w.phase = "plant";
        w.plantedHere = false;
        break;
      case "plant": {
        if (!w.plantedHere) {
          const spot = coupePlantSpot(w.coupe, w.spotIndex);
          this.recordSapling(spot[0], spot[1], w.coupe, unit(w.who + w.spotIndex * 13, 79) * Math.PI * 2);
          w.plantedHere = true;
        }
        const curSpot = coupePlantSpot(w.coupe, w.spotIndex);
        w.spotIndex = (w.spotIndex + 1) % PLANT_SLOTS_PER_COUPE;
        w.bundleLeft--;
        if (w.bundleLeft > 0) {
          const nextSpot = coupePlantSpot(w.coupe, w.spotIndex);
          const approach = toward(curSpot, nextSpot);
          const stand: XY = [nextSpot[0] - approach[0] * 0.45, nextSpot[1] - approach[1] * 0.45];
          w.phase = "walkToSpot";
          this.setWalk(w, curSpot, stand);
        } else {
          w.phase = "walkToYard";
          this.setWalk(w, curSpot, w.yard);
        }
        break;
      }
      case "walkToYard":
        w.phase = "fetchSaplings";
        break;
    }
  }
}
