import {navigationRoads} from "./navigationRoads";
import { ADULT_MAX, ADULT_MIN, ageOf, isFinishedHouse, lotFront } from "./people";
import { buildNet, snapToRoad, spotTree, walkMetres, type Spot } from "./walkNet";
import { BUILDINGS } from "./buildings";
import { residentWorkFactor } from "./needs";
import { CAMP, covers } from "./services";
import { workHours, type Levers } from "./levers";
import { calendar } from "./time";
import type { SimState } from "./types";

// Evenings: home crafts and gatherings between the end of work and the night.
export const EVENING = {
  from: 19, // hour: the normal workday is over (see workHours for the «Долгий день»)
  to: 22, // hour: the night begins and the day summary is made
  waresPerAdultHour: 0.01, // pieces an adult at home makes
  winter: 2, // multiplier of the winter evening
  gatherMood: 3, // added to the mood target of households covered by a tavern or a chapel
  tavernReach: 600, // m of road from a staffed tavern
};

// The evening starts when work ends (19:00, or 21:00 in the «Долгий день»).
export const isEvening = (hour: number, levers?: Levers): boolean => hour >= workHours(levers).end && hour < EVENING.to;

// Adults living in a finished house (tent dwellers have no hearth to sit at) — the evening's hands are counted in
// eveningRate below, each with their own working strength.

// Pieces of clothing an hour the adults at home make in the evening, at the season of `gameMinutes`.
// A hungry or unhappy household works slower; a content one (needs and mood full) gives the nominal rate.
export const eveningRate = (s: Pick<SimState, "residents" | "households" | "buildings" | "gameMinutes">): number => {
  let hands = 0;
  for (const r of Object.values(s.residents)) {
    const h = s.households[r.household];
    if (!h || h.home === null || !isFinishedHouse(s.buildings[h.home])) continue;
    const age = ageOf(r.born, s.gameMinutes);
    if (age < ADULT_MIN || age >= ADULT_MAX) continue;
    hands += residentWorkFactor(r, h.mood);
  }
  return hands * EVENING.waresPerAdultHour * (calendar(s.gameMinutes).season === 3 ? EVENING.winter : 1);
};

// One tick of `dt` hours of вечерние ремёсла. Call in evening hours only. The clothing counts toward the day's output under key 0.
export function eveningStep(s: SimState, dt: number,resourceWork?:(progressPieces:number)=>SimState): SimState {
  const q = eveningRate(s) * dt;
  if (!(q > 0)) return s;
  if(resourceWork)return resourceWork(q);
  return { ...s, stock: { ...s.stock, clothes: s.stock.clothes + q }, prod: { ...s.prod, today: { ...s.prod.today, 0: (s.prod.today[0] ?? 0) + q } } };
}

// Dwellings whose households gather in the evening: covered by a chapel, or within reach of a staffed tavern. A
// dwelling is a finished house's id, or CAMP for the tent families.
export function gatherHouses(s: Pick<SimState, "buildings" | "roads" | "residents" | "coverage" | "region">): Set<number> {
  const out = new Set<number>();
  for (const b of Object.values(s.buildings)) if (isFinishedHouse(b) && covers(s.coverage[b.id], "chapel")) out.add(b.id);
  if (covers(s.coverage[CAMP], "chapel")) out.add(CAMP);
  const workers = new Set<number>();
  for (const r of Object.values(s.residents)) if (r.job !== null) workers.add(r.job);
  const taverns = Object.values(s.buildings).filter((b) => BUILDINGS[b.template]?.evenings && b.state === "active" && workers.has(b.id));
  if (taverns.length === 0) return out;
  const net = buildNet(navigationRoads(s));
  if (net.edges.length === 0) return out;
  const spots: { id: number; spot: Spot }[] = [];
  const camp = snapToRoad(net, 0, 0);
  if (camp) spots.push({ id: CAMP, spot: camp });
  for (const b of Object.values(s.buildings)) {
    if (!isFinishedHouse(b)) continue;
    const [x, y] = lotFront(b);
    const p = snapToRoad(net, x, y);
    if (p) spots.push({ id: b.id, spot: p });
  }
  for (const t of taverns) {
    const [x, y] = lotFront(t);
    const from = snapToRoad(net, x, y);
    if (!from || from.off > EVENING.tavernReach) continue;
    const tree = spotTree(net, from, EVENING.tavernReach);
    for (const h of spots) if (walkMetres(tree, from, h.spot) <= EVENING.tavernReach) out.add(h.id);
  }
  return out;
}
