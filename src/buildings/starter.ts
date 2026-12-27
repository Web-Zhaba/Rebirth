import type { TemplateId } from "./rules";

// The starter hamlet built around the founding flagpole at (0, 0).
// Keeping the template ids here lets both the simulation worker and the 3D founding
// staging scene share one deterministic layout without leaking template ids outside src/buildings/.

export interface StarterSlot {
  readonly id: string;
  readonly template: TemplateId;
  readonly side: 1 | -1;
  readonly i: number;
}

export const STARTER_FLAG_POS = [0, 0] as const;

export const STARTER_ROAD = {
  kind: "path" as const,
  a: [-24, -6] as const,
  b: [24, -6] as const,
} as const;

// Open plaza at (0, 0) in front of the south-east sightline; well right beside the flag,
// two houses framing the north side of the street, and a third house on the south-west corner.
export const STARTER_SLOTS: readonly StarterSlot[] = [
  { id: "well", template: "well", side: 1, i: 3 },
  { id: "house-nw", template: "izba", side: 1, i: 0 },
  { id: "house-ne", template: "izba", side: 1, i: 4 },
  { id: "house-sw", template: "izba", side: -1, i: 0 },
] as const;
