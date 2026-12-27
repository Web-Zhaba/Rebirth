import { L } from "../../i18n";
import { foodYield, type BuildingUi } from "../uiKit";

// The vegetable garden in the interface: its inspector icon and its build-bar tool.
export const gardenUi: BuildingUi = {
  icon: "garden",
  tool: {
    icon: "garden",
    color: "#6f8a3a",
    purpose: L("На грядках растут овощи и волокно. Зимой урожая нет.", "Garden beds yield vegetables and fibre outside winter."),
    reach: () => foodYield("garden"),
    hint: (h) => h.place,
  },
};
