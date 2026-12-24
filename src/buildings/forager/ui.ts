import { L } from "../../i18n";
import { radiusText, type BuildingUi } from "../uiKit";
import { BUILDINGS } from "../../sim/buildings";

// The forager in the interface: its inspector icon and its build-bar tool.
export const foragerUi: BuildingUi = {
  icon: "forager",
  tool: {
    icon: "forager",
    color: "#5f7a52",
    purpose: L("Собирают спелые дикоросы своего биома. Если поблизости нет готовых к сбору растений, добыча останавливается.", "Workers gather ripe wild food native to the biome. No food is produced when local patches are absent, dormant or depleted."),
    site: L("У мест, где растут дикоросы", "Near surveyed wild plants"),
    reach: () => radiusText("forager"),
    hint: (h) => `${h.place}. ${L("Круг — радиус сбора", "Circle: gathering radius")}`,
    context: "forest",
  },
};
