import { L } from "../../i18n";
import type { BuildingUi } from "../uiKit";

export const fireDepotUi: BuildingUi = {
  icon: "fireDepot",
  tool: {
    icon: "fireDepot",
    color: "#b75a36",
    purpose: L("Штатная пожарная команда: быстро тушит пожары в пределах заданного радиуса", "A trained brigade: puts out fires faster within its assigned radius"),
  },
};