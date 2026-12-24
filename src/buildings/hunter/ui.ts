import { L } from "../../i18n";
import { radiusText, type BuildingUi } from "../uiKit";

// The hunting post in the interface: its inspector icon and its build-bar tool.
export const hunterUi: BuildingUi = {
  icon: "hunter",
  tool: {
    icon: "hunter",
    color: "#7a5a3c",
    purpose: L("Выслеживает диких животных и приносит добычу на склад", "Tracks wild animals and brings the game to storage"),
    reach: () => radiusText("hunter"),
    hint: (h) => h.place,
  },
};
