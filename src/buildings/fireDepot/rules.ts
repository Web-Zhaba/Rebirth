import { L } from "../../i18n";
import type { BuildingRules } from "../types";

export const fireDepot: BuildingRules = {
  id: "fireDepot",
  name: L("Пожарное депо", "Fire station"),
  zone: "placed",
  group: "services",
  lot: { w: 1, d: 2 },
  size: { along: 10, deep: 12, height: 7 },
  labor: 85,
  crew: 3,
  materials: { logs: 12, planks: 4, stone: 12 },
  job: L("пожарный", "firefighter"),
  firstBuilt: L("Построено первое пожарное депо", "The first fire station is built"),
  fireMaterial: "mixed",
  fireDepot: true,
  outdoors: true,
  openGround: true,
};