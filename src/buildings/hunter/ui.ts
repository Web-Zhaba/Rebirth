import { L } from "../../i18n";
import { radiusText, type BuildingUi } from "../uiKit";

// The hunting post in the interface: its inspector icon and its build-bar tool.
export const hunterUi: BuildingUi = {
  icon: "hunter",
  tool: {
    icon: "hunter",
    color: "#7a5a3c",
    purpose: L("Охотники выслеживают диких животных и приносят на склад мясо и шкуры", "Hunters track wild animals and bring meat and hides to storage"),
    reach: () => radiusText("hunter"),
    hint: (h) => h.place,
  },
};
