import { type TownModel } from "../../map/townKit";
import { store } from "../../map/townForms";
import { buildCulturalWarehouse } from "./cultural";

// The warehouse's 3D model (map/townKit.ts has the shared parts).

export const warehouseModel: TownModel = {
  build: (c) => (c.opts.culture ? buildCulturalWarehouse(c, c.opts.culture) : store(c)),
  seat: "terrace",
};
