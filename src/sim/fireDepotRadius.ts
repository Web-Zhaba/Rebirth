import type { Building } from "./types";

export const FIRE_DEPOT_RADIUS = { min: 50, max: 300, step: 25, default: 150 } as const;

export function validFireDepotRadius(radius: unknown): radius is number {
  return typeof radius === "number" && Number.isInteger(radius) &&
    radius >= FIRE_DEPOT_RADIUS.min && radius <= FIRE_DEPOT_RADIUS.max &&
    (radius - FIRE_DEPOT_RADIUS.min) % FIRE_DEPOT_RADIUS.step === 0;
}

export function fireDepotRadius(b: Pick<Building, "fireRadius">): number {
  return validFireDepotRadius(b.fireRadius) ? b.fireRadius : FIRE_DEPOT_RADIUS.default;
}
