import { type TownModel } from "../../map/townKit";
import { cabin } from "../../map/townForms";
import { buildCulturalOffice } from "./cultural";

// The district office's 3D model (map/townKit.ts has the shared parts).

export const officeModel: TownModel = {
  build: (c) => (c.opts.culture ? buildCulturalOffice(c, c.opts.culture) : cabin(c)),
};
