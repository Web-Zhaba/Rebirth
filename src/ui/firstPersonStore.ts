import { computed, signal } from "@preact/signals";
import { flash, tool } from "../map/tools";
import type { Speed } from "../sim/clock";
import type { DialogueQuery, FpWorkTarget } from "../sim/types";
import { fpView, sendCmd, setSpeed, speed, state } from "../simClient";
import type { View } from "../view/view";
import { stopFollowing } from "./follow";
import { closePanel } from "./panels";

// The worker owns this dev-only flag. The UI mirrors only acknowledged changes.
export const fpEnabled = signal(false);
export const fpTogglePending = signal(false);
export const fpActive = computed(() => import.meta.env.DEV && fpView.value?.active === true);

export async function setFirstPersonEnabled(on: boolean, view: View): Promise<void> {
  if (!import.meta.env.DEV || changingMode || fpTogglePending.peek() || on === fpEnabled.peek()) return;
  fpTogglePending.value = true;
  try {
    if (!on && fpActive.peek()) await exitFirstPersonMode(view);
    const r = await sendCmd({ type: "admin", op: { k: "firstPerson", on } });
    if (r.ok) fpEnabled.value = on;
    else if (r.reason) flash(r.reason);
  } finally {
    fpTogglePending.value = false;
  }
}

export interface FpDialogueSession {
  info: DialogueQuery;
  line: string;
  note?: string;
  noteTone?: "ok" | "warn" | "muted";
}

export interface FpWorkSession {
  target: FpWorkTarget;
  label: string;
  strokes: number;
  done: number;
  qualities: number[];
}

export interface FpFeedItem {
  id: number;
  text: string;
  tone: "ok" | "warn";
}

export const fpDialogue = signal<FpDialogueSession | null>(null);
export const fpWork = signal<FpWorkSession | null>(null);
export const fpFeed = signal<FpFeedItem[]>([]);

let nextFeedId = 1;
let speedBeforeFp: Speed | null = null;
let changingMode = false;
const FEED_TTL_MS = 6500;

export function pushFpFeed(text: string, tone: "ok" | "warn" = "ok"): void {
  const id = nextFeedId++;
  fpFeed.value = [{ id, text, tone }, ...fpFeed.value].slice(0, 4);
  setTimeout(() => {
    fpFeed.value = fpFeed.peek().filter((item) => item.id !== id);
  }, FEED_TTL_MS);
}

function restoreSpeed(): void {
  if (speedBeforeFp === null) return;
  const prev = speedBeforeFp;
  speedBeforeFp = null;
  setSpeed(prev);
}

export async function enterFirstPersonMode(residentId?: number, view?: View): Promise<void> {
  if (!import.meta.env.DEV || !fpEnabled.peek() || fpTogglePending.peek() || !view?.firstPerson || changingMode || fpView.peek()?.active) return;
  changingMode = true;
  try {
    const id = residentId ?? fpView.peek()?.residentId ?? state.peek()?.gov?.head ?? undefined;
    const here = id === undefined ? null : view?.firstPerson?.residentPosition(id);
    tool.value = null;
    stopFollowing();
    closePanel();
    fpDialogue.value = null;
    fpWork.value = null;
    if (speedBeforeFp === null) speedBeforeFp = speed.peek();
    setSpeed(1);
    const r = await sendCmd({
      type: "fpEnter", residentId: id,
      ...(here ? { pos: [here.x, here.y], heading: here.heading } : {}),
    });
    if (!r.ok) {
      restoreSpeed();
      if (r.reason) {
        flash(r.reason);
        pushFpFeed(r.reason, "warn");
      }
    }
  } finally {
    changingMode = false;
  }
}

export async function exitFirstPersonMode(view?: View): Promise<void> {
  if (changingMode || !fpView.peek()?.active) return;
  changingMode = true;
  try {
    const pose = view?.firstPerson?.pose();
    fpDialogue.value = null;
    fpWork.value = null;
    view?.firstPerson?.setWorking(false);
    view?.firstPerson?.setTalkingTo(null);
    view?.firstPerson?.exit(true);
    await sendCmd({
      type: "fpExit",
      ...(pose ? { pos: [pose.x, pose.y], heading: pose.heading } : {}),
    });
    restoreSpeed();
  } finally {
    changingMode = false;
  }
}
