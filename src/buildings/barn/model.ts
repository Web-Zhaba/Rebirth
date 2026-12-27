import { type TownModel } from "../../map/townKit";
import { store } from "../../map/townForms";
import { buildCulturalBarn } from "./cultural";

// The barn's 3D model (map/townKit.ts has the shared parts).

export const barnModel: TownModel = {
  build: (c) => (c.opts.culture ? buildCulturalBarn(c, c.opts.culture) : store(c)),
  seat: "terrace",
};
