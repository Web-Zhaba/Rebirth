import { type TownModel } from "../../map/townKit";
import { buildHeritageModel } from "../../map/heritageModels";
import { buildCulturalChapel } from "./cultural";

// The temple's 3D model: bespoke 9-style cultural sanctuary when styled, else a hall of worship as the old buildings
// have them (map/heritageModels.ts), a little lower than its template height.
export const chapelModel: TownModel = {
  whole: (ring, height, opts) =>
    opts.culture ? buildCulturalChapel(ring, height, opts, opts.culture) : buildHeritageModel(ring, height * 0.75, "place_of_worship", opts.seed),
};
