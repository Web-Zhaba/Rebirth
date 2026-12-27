import { L } from "../../i18n";
import { radiusText, type BuildingUi } from "../uiKit";
import { BUILDINGS } from "../../sim/buildings";

// The forager in the interface: its inspector icon and its build-bar tool.
export const foragerUi: BuildingUi = {
  icon: "forager",
  tool: {
    icon: "forager",
    color: "#5f7a52",
    purpose: L("Собирают еду и волокно из местных дикоросов. Без спелых растений поблизости сбор останавливается.", "Workers gather food and fibre from local wild plants. Gathering stops when no ripe plants are nearby."),
    site: L("У мест, где растут дикоросы", "Near surveyed wild plants"),
    reach: () => radiusText("forager"),
    hint: (h) => `${h.place}. ${L("Круг — радиус сбора", "Circle: gathering radius")}`,
    context: "forest",
  },
};
