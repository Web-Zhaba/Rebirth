import { L } from "../i18n";

export type SettingsTab = "general" | "graphics" | "audio";
export const SETTINGS_TABS: readonly SettingsTab[] = ["general", "graphics", "audio"];

export function isSettingsTab(raw: string | null | undefined): raw is SettingsTab {
  return raw === "general" || raw === "graphics" || raw === "audio";
}

export function formatDistanceKm(meters: number): string {
  const km = meters / 1000;
  const text = Number.isInteger(km) ? String(km) : km.toFixed(1);
  return `${text} ${L("км", "km")}`;
}

export function formatDistanceM(meters: number): string {
  return `${Math.round(meters)} ${L("м", "m")}`;
}

export function formatCount(value: number): string {
  return Math.round(value).toLocaleString(L("ru-RU", "en-US"));
}

export function formatPercent(ratio: number): string {
  return `${Math.round(ratio * 100)}%`;
}

export function formatMultiplier(value: number): string {
  return `${Number.isInteger(value) ? value : value.toFixed(1).replace(/\.0$/, "")}×`;
}
