import { type TownModel } from "../../map/townKit";
import { store } from "../../map/townForms";

// The warehouse's 3D model (map/townKit.ts has the shared parts).

export const warehouseModel: TownModel = { build: store, seat: "terrace" };
