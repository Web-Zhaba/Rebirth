import { type TownModel } from "../../map/townKit";
import { store } from "../../map/townForms";

// The barn's 3D model (map/townKit.ts has the shared parts).

export const barnModel: TownModel = { build: store, seat: "terrace" };
