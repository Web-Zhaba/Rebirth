import { clamp } from "./modelGeometry";

// Pure choreography and easing maths for the founding arrival, architectural style-switch
// rebuild wave, and cancel retraction. Tested without WebGPU so timing stays deterministic.

// The camera arrives low at the plaza, then cranes back as the hamlet takes shape.
export const ARRIVAL_FLAG_DELAY_MS = 1420;
export const ARRIVAL_FLAG_DROP_MS = 820;
export const ARRIVAL_FLAG_IMPACT_AT_MS = ARRIVAL_FLAG_DELAY_MS + ARRIVAL_FLAG_DROP_MS;
export const ARRIVAL_FLAG_SETTLE_MS = 660;
export const ARRIVAL_IMPACT_MS = 900;
export const ARRIVAL_ROAD_START_MS = ARRIVAL_FLAG_IMPACT_AT_MS;
export const ARRIVAL_ROAD_DUR_MS = 1240;
export const ARRIVAL_BUILD_DUR_MS = 850;
export const ARRIVAL_SLOT_DELAYS_MS: readonly number[] = [2550, 2860, 3210, 3560];
export const ARRIVAL_DURATION_MS = 4650;

export const REBUILD_DUR_MS = 420;
export const REBUILD_STAGGER_MS = 55;
export const RETRACT_DUR_MS = 320;
export const FLAG_RIPPLE_MS = 420;

export const FLAG_DROP_HEIGHT_M = 16;

export interface FlagAnimFrame {
  readonly visible: boolean;
  readonly zOffset: number; // m above ground
  readonly scaleZ: number; // impact compression / recovery
  readonly tiltX: number; // rad
  readonly tiltY: number; // rad
  readonly unfurl: number; // 0..1
  readonly impactProgress: number; // 0..1 (0 or 1 = inactive)
  readonly ripple: number; // 0..1 cloth edit impulse
}

export interface SlotAnimFrame {
  readonly visible: boolean;
  readonly usePreviousStyle: boolean;
  readonly rise?: number; // height fraction revealed during initial construction
  readonly scaleZ: number;
  readonly scaleXY: number;
  readonly dustProgress: number; // 0..1 (0 or 1 = none)
}

export interface FoundingAnimSample {
  readonly flag: FlagAnimFrame;
  readonly roadFrac: number; // 0..1 symmetrical rollout from centre
  readonly slots: readonly SlotAnimFrame[];
  readonly retractDone: boolean;
  readonly animating: boolean; // true while any non-wind motion is still changing
}

export interface FoundingAnimState {
  readonly mode: "staging" | "retracting";
  readonly startedAt: number; // ms when staging began
  readonly styleChangedAt: number | null; // ms of last style switch (null = initial arrival)
  readonly retractStartedAt: number | null;
  readonly flagEditedAt: number | null;
  readonly slotCount: number;
  readonly reducedMotion: boolean;
}

const smooth = (t: number): number => t * t * (3 - 2 * t);
const easeInQuad = (t: number): number => t * t;
const easeOutQuad = (t: number): number => 1 - (1 - t) ** 2;

// Confident architectural settle: brief 3.5% overshoot at landing, never rubbery.
function easeOutSettle(t: number): number {
  const c1 = 0.85;
  const c3 = c1 + 1;
  const u = clamp(t, 0, 1) - 1;
  return 1 + c3 * u * u * u + c1 * u * u;
}

export function sampleFoundingAnim(state: FoundingAnimState, now: number): FoundingAnimSample {
  const count = state.slotCount;
  const elapsed = Math.max(0, now - state.startedAt);
  const ripple = state.flagEditedAt !== null && !state.reducedMotion
    ? Math.max(0, 1 - Math.max(0, now - state.flagEditedAt) / FLAG_RIPPLE_MS)
    : 0;

  if (state.mode === "retracting") {
    // Retract only what was already on screen when the player cancelled.
    const from = sampleFoundingAnim({ ...state, mode: "staging" }, state.retractStartedAt ?? now);
    const rt = state.reducedMotion || state.retractStartedAt === null
      ? 1
      : clamp((now - state.retractStartedAt) / RETRACT_DUR_MS, 0, 1);
    const keep = 1 - easeInQuad(rt);
    const slots: SlotAnimFrame[] = from.slots.map((slot) => ({
      ...slot,
      visible: slot.visible && keep > 0.04,
      scaleZ: slot.scaleZ * Math.max(0.05, keep),
      scaleXY: slot.scaleXY * (0.92 + 0.08 * keep),
      dustProgress: 0,
    }));
    return {
      flag: {
        ...from.flag,
        visible: from.flag.visible && keep > 0.04,
        zOffset: from.flag.zOffset + easeInQuad(rt) * FLAG_DROP_HEIGHT_M,
        unfurl: from.flag.unfurl * Math.max(0.1, keep),
        impactProgress: 0,
        ripple: 0,
      },
      roadFrac: from.roadFrac * keep,
      slots,
      retractDone: rt >= 1,
      animating: rt < 1,
    };
  }

  if (state.reducedMotion) {
    return {
      flag: { visible: true, zOffset: 0, scaleZ: 1, tiltX: 0, tiltY: 0, unfurl: 1, impactProgress: 0, ripple: 0 },
      roadFrac: 1,
      slots: Array.from({ length: count }, () => ({
        visible: true,
        usePreviousStyle: false,
        scaleZ: 1,
        scaleXY: 1,
        dustProgress: 0,
      })),
      retractDone: false,
      animating: false,
    };
  }

  // ---- Flag sky-drop & impact ----
  let flagVisible = true;
  let zOffset = 0;
  let flagScaleZ = 1;
  let tiltX = 0;
  let tiltY = 0;
  let unfurl = 1;
  let impactProgress = 0;

  if (elapsed < ARRIVAL_FLAG_DELAY_MS) {
    flagVisible = false;
    zOffset = FLAG_DROP_HEIGHT_M;
    unfurl = 0.12;
  } else if (elapsed < ARRIVAL_FLAG_IMPACT_AT_MS) {
    const t = (elapsed - ARRIVAL_FLAG_DELAY_MS) / ARRIVAL_FLAG_DROP_MS;
    zOffset = FLAG_DROP_HEIGHT_M * (1 - easeInQuad(t));
    tiltX = (1 - t) * -0.1;
    tiltY = (1 - t) * 0.05;
    unfurl = 0.12 + 0.14 * t;
  } else {
    const after = elapsed - ARRIVAL_FLAG_IMPACT_AT_MS;
    if (after < ARRIVAL_FLAG_SETTLE_MS) {
      const s = after / ARRIVAL_FLAG_SETTLE_MS;
      const damp = Math.exp(-s * 5.2);
      flagScaleZ = 1 - 0.075 * Math.sin(s * Math.PI * 1.5) * damp;
      tiltX = Math.sin(s * Math.PI * 2.5) * 0.06 * damp;
      tiltY = -Math.sin(s * Math.PI * 2.0) * 0.032 * damp;
      unfurl = 0.26 + 0.74 * easeOutSettle(s);
    }
    if (after < ARRIVAL_IMPACT_MS) {
      impactProgress = after / ARRIVAL_IMPACT_MS;
    }
  }

  // ---- Symmetrical road rollout ----
  const roadT = clamp((elapsed - ARRIVAL_ROAD_START_MS) / ARRIVAL_ROAD_DUR_MS, 0, 1);
  const roadFrac = smooth(roadT);

  // ---- Staggered building erection / fast style-switch rebuild ----
  const rebuildElapsed = state.styleChangedAt !== null ? Math.max(0, now - state.styleChangedAt) : null;
  let anyActive = elapsed < ARRIVAL_FLAG_IMPACT_AT_MS + ARRIVAL_IMPACT_MS || roadT < 1 || ripple > 0.001;
  const slots: SlotAnimFrame[] = [];

  for (let i = 0; i < count; i++) {
    const arrivalDelay = ARRIVAL_SLOT_DELAYS_MS[i] ?? (ARRIVAL_SLOT_DELAYS_MS[ARRIVAL_SLOT_DELAYS_MS.length - 1] + (i - ARRIVAL_SLOT_DELAYS_MS.length + 1) * 110);
    const arrivalDone = elapsed >= arrivalDelay + ARRIVAL_BUILD_DUR_MS;

    // Style-switch rebuild wave takes precedence once the player switches styles.
    if (rebuildElapsed !== null && state.styleChangedAt! > state.startedAt + 50) {
      const start = i * REBUILD_STAGGER_MS;
      const rt = clamp((rebuildElapsed - start) / REBUILD_DUR_MS, 0, 1);
      if (rt < 1) anyActive = true;
      if (rt <= 0) {
        slots.push({ visible: true, usePreviousStyle: true, scaleZ: 1, scaleXY: 1, dustProgress: 0 });
      } else if (rt < 0.28) {
        const u = rt / 0.28;
        slots.push({
          visible: true,
          usePreviousStyle: true,
          scaleZ: 1 - 0.86 * easeInQuad(u),
          scaleXY: 1 + 0.03 * u,
          dustProgress: u * 0.55,
        });
      } else {
        const u = (rt - 0.28) / 0.72;
        const sc = 0.14 + 0.86 * easeOutSettle(u);
        slots.push({
          visible: true,
          usePreviousStyle: false,
          scaleZ: sc,
          scaleXY: 0.96 + 0.04 * easeOutQuad(u),
          dustProgress: u < 0.7 ? 0.55 + (u / 0.7) * 0.45 : 0,
        });
      }
      continue;
    }

    // Initial arrival sequence
    if (elapsed < arrivalDelay) {
      anyActive = true;
      slots.push({ visible: false, usePreviousStyle: false, scaleZ: 0.01, scaleXY: 0.9, dustProgress: 0 });
      continue;
    }
    const at = clamp((elapsed - arrivalDelay) / ARRIVAL_BUILD_DUR_MS, 0, 1);
    if (!arrivalDone) anyActive = true;
    slots.push({
      visible: true,
      usePreviousStyle: false,
      rise: at < .92 ? easeOutQuad(at / .92) : undefined,
      scaleZ: 1 + .014 * Math.sin(Math.PI * clamp((at - .8) / .2, 0, 1)),
      scaleXY: 1,
      dustProgress: at,
    });
  }

  return {
    flag: {
      visible: flagVisible,
      zOffset,
      scaleZ: flagScaleZ,
      tiltX,
      tiltY,
      unfurl,
      impactProgress,
      ripple,
    },
    roadFrac,
    slots,
    retractDone: false,
    animating: anyActive,
  };
}
