import type { Model } from "./modelGeometry";
import { isWildForest, type Wildland } from "../sim/wildland";
// A quarter in the unused fractional part of the road pattern. Interpolation gives a soft transition where a
// road leaves woodland. Its integer stays unchanged for lighting, snow, existing stone upgrades and wheel ruts.
export function markForestTrail(m: Model, survey: Wildland | undefined): void {
    if (!survey)
        return;
    for (let v = 0; v < m.positions.length / 3; v++) {
        const k = v * 4 + 3;
        if (m.facade[k] !== 30 && m.facade[k] !== 31)
            continue;
        if (isWildForest(survey, m.positions[v * 3], m.positions[v * 3 + 1]))
            m.facade[k] += .25;
    }
}
