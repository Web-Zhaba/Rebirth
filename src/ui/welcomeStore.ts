import { batch, computed, signal } from "@preact/signals";
import { city, loaded, loadFailure } from "../simClient";
import { parseWelcomeSeen, shouldShowWelcome } from "./welcomeModel";

const SEEN_KEY = "rebirth.welcome.seen";

function readSeen(): boolean {
  try {
    return parseWelcomeSeen(localStorage.getItem(SEEN_KEY));
  } catch {
    return false;
  }
}

function writeSeen(seen: boolean): void {
  try {
    localStorage.setItem(SEEN_KEY, seen ? "1" : "0");
  } catch {
    /* ignore */
  }
}

export const welcomeSeen = signal<boolean>(readSeen());
export const welcomeManualOpen = signal<boolean>(false);

export const isWelcomeOpen = computed(() =>
  shouldShowWelcome({
    loaded: loaded.value,
    hasCity: city.value !== null,
    hasLoadFailure: loadFailure.value !== null,
    seen: welcomeSeen.value,
    manualOpen: welcomeManualOpen.value,
  }),
);

export function openWelcome(): void {
  welcomeManualOpen.value = true;
}

export function closeWelcome(): void {
  batch(() => {
    welcomeManualOpen.value = false;
    welcomeSeen.value = true;
  });
  writeSeen(true);
}
