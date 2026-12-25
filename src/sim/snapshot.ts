import { evacuationOrders } from "./evacuation";
import { houseGoods, serviceStats } from "./coverage";
import { scarcity } from "./heritage";
import { museumStaff } from "./museum";
import { researchView } from "./research";
import { govView } from "./government";
import { callBlock } from "./leverCmds";
import { jobReport } from "./jobReport";
import { digInfos } from "./excavation";
import { regionView } from "./regionView";
import { freeHomes, peopleStats } from "./people";
import { inflowPerDay } from "./attraction";
import { temporaryShelters } from "./shelters";
import { economyStats } from "./production";
import { hunterViews } from "./hunting";
import { hpOf } from "./wildlifeFight";
import { fieldProgress } from "./fields";
import { fpViewOf } from "./firstPerson";
import { makeIdentityCache, memoLast } from "./memo";
import type { SimSnapshot, SimState } from "./types";

// The same household record also means the delta can skip serializing all three maps.
const houseStats = makeIdentityCache((households: SimState["households"]) => {
  const houseMood: Record<number, number> = {}; // the mean of the families of a house
  const houseResidents: Record<number, number> = {};
  const families: Record<number, number> = {};
  for (const h of Object.values(households)) {
    if (h.home === null) continue;
    const n = (families[h.home] ?? 0) + 1;
    families[h.home] = n;
    houseMood[h.home] = ((houseMood[h.home] ?? 0) * (n - 1) + h.mood) / n;
    houseResidents[h.home] = (houseResidents[h.home] ?? 0) + h.members.length;
  }
  for (const id in houseMood) houseMood[id] = Math.round(houseMood[id]);
  const houseGoodsShare = Object.fromEntries(houseGoods(households));
  return { houseMood, houseGoods: houseGoodsShare, houseResidents };
});

const freeCount = memoLast((...args: Parameters<typeof freeHomes>) => freeHomes(...args).length);
const homesUnderway = makeIdentityCache((buildings: SimState["buildings"]) => {
  let n = 0;
  for (const b of Object.values(buildings)) if (b.zone === "res" && b.state !== "active") n++;
  return n;
});

// What the main thread sees: aggregates instead of individual residents.
export function toSnapshot(sim: SimState, campaign?: SimSnapshot["research"]["campaign"]): SimSnapshot {
  const { inventory: _inv, zones: _z, chronicle: _c, residents: _r, households: _h, nextPersonId: _p, nextHouseholdId: _n, prod: _pr, finds: _f, articles: _a, fp: _fp, hunting: _hu, wildlifeTaken: _wt, wildlifeHealth: _wh, wildlifeDefense: _wd, wildlifePlayerStrike: _ws, ...rest } = sim;
  if (sim.region) rest.region = regionView(sim.region, sim.gameMinutes);
  const fire = sim.weather.fire;
  if (fire) {
    const evacuees = evacuationOrders(sim);
    if (evacuees.length) rest.weather = { ...sim.weather, fire: { ...fire, evacuees } };
  }
  const ps = peopleStats(sim);
  const free = freeCount(sim.buildings, sim.households, sim.incoming, fire);
  return {
    ...rest,
    shelters: temporaryShelters(sim.households),
    people: { ...ps, housing: { tents: ps.tents, free, underway: homesUnderway(sim.buildings) }, jobs: jobReport(sim) },
    economy: economyStats(sim),
    services: serviceStats(sim),
    ...houseStats(sim.households),
    digs: digInfos(sim),
    callBlock: callBlock(sim, free),
    inflow: { free, perDay: inflowPerDay(sim.attraction, free) },
    research: researchView(sim, campaign),
    heritageMul: scarcity(sim.finds),
    fieldProgress: fieldProgress(sim),
    museumStaff: museumStaff(sim),
    govView: govView(sim),
    fpView: import.meta.env.DEV ? fpViewOf(sim) : null,
    hunters: hunterViews(sim),
    ...(import.meta.env.DEV && sim.fp && { hp: hpOf(sim, sim.fp.residentId) }),
  };
}
