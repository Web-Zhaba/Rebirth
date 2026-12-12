import { batch, computed, effect, signal } from "@preact/signals";
import { city, state } from "../simClient";
import {
  evaluateOnboarding,
  parseOnboardingStatus,
  shouldAutoCompleteOnLoad,
  type OnboardingStatus,
} from "./onboardingModel";

const STATUS_KEY = "rebirth.onboarding.status";
const COLLAPSED_KEY = "rebirth.onboarding.collapsed";

function readStatus(): OnboardingStatus {
  try {
    return parseOnboardingStatus(localStorage.getItem(STATUS_KEY));
  } catch {
    return "active";
  }
}

function writeStatus(status: OnboardingStatus): void {
  try {
    localStorage.setItem(STATUS_KEY, status);
  } catch {
    /* ignore */
  }
}

function readCollapsed(): boolean {
  try {
    const v = localStorage.getItem(COLLAPSED_KEY);
    if (v === "1") return true;
    if (v === "0") return false;
  } catch {
    /* ignore */
  }
  return typeof window !== "undefined" && window.innerHeight <= 500;
}

function writeCollapsed(collapsed: boolean): void {
  try {
    localStorage.setItem(COLLAPSED_KEY, collapsed ? "1" : "0");
  } catch {
    /* ignore */
  }
}

export const onboardingStatus = signal<OnboardingStatus>(readStatus());
export const onboardingCollapsed = signal<boolean>(readCollapsed());
export const onboardingReopened = signal(false);
export const onboardingSawIncomplete = signal(false);
export const onboardingEnabled = computed(() => onboardingStatus.value === "active");

export function skipOnboarding(): void {
  batch(() => {
    onboardingStatus.value = "skipped";
    onboardingReopened.value = false;
  });
  writeStatus("skipped");
}

export function completeOnboarding(): void {
  batch(() => {
    onboardingStatus.value = "done";
    onboardingReopened.value = false;
  });
  writeStatus("done");
}

export function openOnboarding(): void {
  batch(() => {
    onboardingStatus.value = "active";
    onboardingCollapsed.value = false;
    onboardingReopened.value = true;
  });
  writeStatus("active");
  writeCollapsed(false);
}

export function toggleOnboardingCollapsed(): void {
  const next = !onboardingCollapsed.peek();
  onboardingCollapsed.value = next;
  writeCollapsed(next);
}

export function setOnboardingEnabled(on: boolean): void {
  if (on) openOnboarding();
  else skipOnboarding();
}

let initializedCity: number | null = null;

effect(() => {
  const c = city.value;
  const s = state.value;
  if (!c) {
    initializedCity = null;
    onboardingSawIncomplete.value = false;
    return;
  }
  if (!s) return;
  const progress = evaluateOnboarding(s);
  if (initializedCity !== c.foundedAt) {
    initializedCity = c.foundedAt;
    onboardingSawIncomplete.value = !progress.allDone;
    if (shouldAutoCompleteOnLoad(onboardingStatus.peek(), progress.allDone, onboardingReopened.peek())) {
      completeOnboarding();
    }
  } else if (!progress.allDone && !onboardingSawIncomplete.peek()) {
    onboardingSawIncomplete.value = true;
  }
});
