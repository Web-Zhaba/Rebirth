import {advanceCaravans} from "./caravans";
import { neighborTick } from "./neighborEconomy";
import type { ResourceTown } from "./resourceTown";
import { displayStock, eveningResourceWork, siteAccess, townPhysicalPorts } from "./resourceLocal";
import { batchOf, creditAvailable } from "./resourceEvents";
import { cultureRole } from "../buildings/cultureRole";
import { planLocalStyle, stampPaidStyle } from "./cultureStamp";
import { freeQ } from "./resourceNeeds";
import { qkey } from "./zones";
import { isEraId } from "./epochDefs";
import type { WorldSettlement } from "./worldTypes";
import type { StyleVariant } from "./cultureCatalog";
import type { Building } from "./types";
import { tickResourceKnowledge } from "./resourceCampaign";
import { recordChronicle, withChronicle } from "./chronicle";
import { govStep, recordDay, seatActive } from "./government";
import { dailyServices, refreshServices } from "./coverage";
import { allocateClearings, clearingsFirst, CREW } from "./buildings";
import { digDone, keepRevealed } from "./excavation";
import { advanceBuildings, advanceClearings, releaseSites, reportBuilt } from "./growth";
import { builderCount, burningStructures, dailyStep, immigrationStep, isWorkplace, productionScales, rebalanceJobs, resettleShelterJobs, syncPeople } from "./people";
import { EVENING, eveningStep, isEvening } from "./evening";
import { eraStep, researchStep } from "./research";
import { completeRestorations } from "./restore";
import { advanceDustOffer, completeExcavations } from "./digging";
import { recognise } from "./recognition";
import { restoreStreets } from "./streets";
import { museumDaily } from "./museum";
import { buildSpeedMul } from "./tech";
import { settleLevers } from "./leverCmds";
import { daySummary } from "./summary";
import { dailyEconomy, fireCrewHoursByBuilding, payMaterials, produceStep, reportShortages, say } from "./production";
import { isWorkHour, tolokaActive, workHours, type Levers } from "./levers";
import { crewEfficiency } from "./needs";
import { finishedRoadsChanged, spendOnRoads } from "./roads";
import { Ledger, settleStores } from "./storage";
import { adminFactor } from "./governance";
import { calendar, dayOf, START_MINUTE_OF_DAY } from "./time";
import type { SimState } from "./types";
import { weatherStep } from "./weather";
import { wildlifeStep } from "./hunting";
import { wildlifeFightStep, wildlifeOutdoorTargets } from "./wildlifeFight";
import { planBuckets } from "./bucketCrew";
import { repairBuildings, weatherBuildings } from "./structureFire";
import { incidentStep } from "./incidents";
import { buildFactor } from "./weatherEffects";
import { stepFirstPerson, syncFirstPerson } from "./firstPerson";
import { L } from "../i18n";

export { START_MINUTE_OF_DAY };

export const BASE_TICK = 10; // game minutes
export const LIVE_MS_PER_GAME_MINUTE = 250; // live play at 1x: 1 real second = 4 game minutes
export const FP_MS_PER_GAME_MINUTE = 1000; // first-person play: 1 real second = 1 game minute
export const OFFLINE_MS_PER_GAME_MINUTE = 1000; // catch-up: 1 real second = 1 game minute
export const TICK_MS = BASE_TICK * OFFLINE_MS_PER_GAME_MINUTE; // one tick of a catch-up, real ms
export const OFFLINE_CAP = 24 * 3600 * 1000; // real ms
export const NIGHT_BOOST = 4; // live play runs this much faster at night
export const POLL_MS = 250; // the worker advances the sim this often, real ms
const NIGHT_START = 22;
const NIGHT_END = 5;
export { calendar, DAYS_PER_SEASON, type Calendar } from "./time";

export type Speed = 0 | 1 | 2 | 4;
// How wall time is spent: the chosen speed (0 = paused), or the fixed catch-up rate.
export interface Pace {
  speed: Speed;
  offline: boolean;
  noNightBoost?: boolean;
  firstPerson?: boolean;
}
export const OFFLINE: Pace = { speed: 1, offline: true };

export const isNight = (gameMinutes: number): boolean => {
  const h = calendar(gameMinutes).hour;
  return h >= NIGHT_START || h < NIGHT_END;
};

// Real ms that the tick starting at `gameMinutes` costs; Infinity while paused. Offline ignores speed and night.
export function tickMs(gameMinutes: number, pace: Pace): number {
  if (pace.speed === 0) return Infinity;
  if (pace.offline) return TICK_MS;
  if (pace.firstPerson) return BASE_TICK * FP_MS_PER_GAME_MINUTE;
  return (BASE_TICK * LIVE_MS_PER_GAME_MINUTE) / (pace.speed * (!pace.noNightBoost && isNight(gameMinutes) ? NIGHT_BOOST : 1));
}

export const tickFraction = (gameMinutes: number, realTime: number, now: number, pace: Pace): number =>
  Math.min(1, Math.max(0, (now - realTime) / tickMs(gameMinutes, pace)));

// The game clock interpolated between snapshots (live play). A snapshot's realTime is when its tick fell due, so the
// next one can come up to a tick plus a worker poll (and some message latency) later; the clock runs on through that
// gap and stops only if the worker falls behind further.
export function clockAt(gameMinutes: number, realTime: number, now: number, speed: Speed, firstPerson = false): number {
  if (speed === 0) return gameMinutes;
  const ms = tickMs(gameMinutes, { speed, offline: false, firstPerson, noNightBoost: firstPerson });
  return gameMinutes + (Math.min(Math.max(0, now - realTime), ms + 2 * POLL_MS) * BASE_TICK) / ms;
}

// «начнут в 07:00» while the artel is off work (evening, night, early morning), else null; for queued roads and sites.
export function queuedLabel(gameMinutes: number, levers?: Levers): string | null {
  const h = calendar(gameMinutes).hour;
  return isWorkHour(h, levers) ? null : L(`начнут в ${String(workHours(levers).start).padStart(2, "0")}:00`, `starts at ${String(workHours(levers).start).padStart(2, "0")}:00`);
}

// A dig site that has revealed everything it can goes away: its diggers return to the artel, its finds stay on the map.
function retireDigs(s: SimState): SimState {
  const done = Object.values(s.buildings).filter(digDone);
  if (done.length === 0) return s;
  const buildings = { ...s.buildings };
  let finds = s.finds;
  let events = s.events;
  for (const b of done) {
    delete buildings[b.id];
    finds = keepRevealed(finds, b);
    events = say(events, s.gameMinutes, "built", L("Раскоп завершён: открытое остаётся на карте и в тетради", "Dig finished: what was found stays on the map and in the notebook"), [b.lot.cx, b.lot.cy]);
  }
  return refreshServices(syncPeople({ ...s, buildings, finds, events }));
}

export function step(s: SimState, sleeping = false, resource?: ResourceTown, culture?: Pick<WorldSettlement,"cultureId"|"eraId"|"lngLat">): SimState {
  // V5 uses the common town rules but owns only integer batches. These scalar
  // values are transient read projections; no old ledger or store sync runs.
  const region = resource ? s.region : undefined;
  if(resource) s={...s,stock:displayStock(resource,s),stores:{},inventory:undefined};
  const hour = calendar(s.gameMinutes).hour;
  const working = isWorkHour(hour, s.levers);
  const buckets = s.weather.fire ? planBuckets(s) : [];
  // The roster is temporary. Keep households, jobs and the population intact
  // outside this tick's construction, production and evening craft budgets.
  const roster = s.residents;
  const unsafe = burningStructures(s.weather.fire);
  if (unsafe || buckets.length) {
    let residents = roster;
    if (unsafe) for (const key in s.households) {
      const h = s.households[key];
      if (!h.home || !unsafe.has(h.home)) continue;
      if (residents === roster) residents = { ...roster };
      for (const id of h.members) delete residents[id];
    }
    if (buckets.length && residents === roster) residents = { ...roster };
    for (const trip of buckets) delete residents[trip.residentId];
    if (residents !== roster) s = { ...s, residents };
  }
  let repairHours = 0;
  let roads = s.roads;
  let buildings = s.buildings;
  let stock = s.stock;
  let stores = s.stores;
  let events = s.events;
  let clearUse = new Map<number, number>();
  if (working) {
    // The artel (every adult without a regular job): roads first; the hands left go to buildings, which take their
    // materials from the stock when work on them starts, and to forest clearings, ahead of the buildings when logs run short.
    // On a толока every hand goes to its site, none to the roads.
    const toloka = tolokaActive(s.levers, s.gameMinutes);
    const bf = buildFactor(s.weather) * buildSpeedMul(s.progress) * adminFactor(s); // rain, cold and storms cut the hours and the crew; so does an overloaded administration
    const hand = (BASE_TICK * bf * crewEfficiency(s)) / 60; // person-hours of one builder in a tick
    const hours = builderCount(s) * hand;
    const physical=resource?townPhysicalPorts(resource,s):undefined;
    const r = toloka ? { roads: s.roads, left: hours, stock: s.stock } : spendOnRoads(s.roads, hours, resource?undefined:s.stock, hand,physical?.chargeStone);
    const roadStock = resource?displayStock(resource,s):r.stock ?? s.stock; // stone the roads took when work on them started
    roads = r.roads;
    buildings = releaseSites(buildings, roads); // a site whose road got built is worked on from now
    const lever = { priority: s.levers.priority, focus: toloka ? s.levers.toloka!.site : null };
    const crew = CREW * hand; // person-hours of one crew in a tick
    const first = clearingsFirst(roadStock);
    const ledger = resource?undefined:new Ledger({ ...s, stock: roadStock });
    const town={...s,roads,buildings};
    const plans=new Map<number,StyleVariant|null>();
    const planFor=(b:Building)=>{
      if(plans.has(b.id))return plans.get(b.id)!;
      const role=cultureRole(b.template),biomeKey=s.weather.site?.biome;
      if(!resource||!culture||!biomeKey||!role||!isEraId(s.progress.era)||b.styleId||b.foundationId){plans.set(b.id,null);return null;}
      const access=siteAccess(resource,town,[b.lot.cx,b.lot.cy]);
      const available=[...new Set(access.stores.flatMap(({owner})=>(resource.ledger.owners[owner]??[]).filter(x=>freeQ(resource.ledger,owner,x)>0).map(x=>x.itemId)))];
      // Only a measured earth-bearing site can substitute local earth.
      const cells=[[b.lot.cx,b.lot.cy],...b.footprint];
      const localEarth=cells.every(([x,y])=>{const t=s.zones.terrain[qkey(x,y)];return !!t&&Number.isFinite(t.slope)&&t.slope>=0&&t.slope<=10&&(t.land==="meadow"||t.land==="forest");});
      const plan=planLocalStyle({...culture,eraId:s.progress.era},role,{biomeKey,localEarth,available,elevationM:s.weather.site?.elev});
      plans.set(b.id,plan);return plan;
    };
    const physicalBill=resource?{resources:resource,town,...(culture&&s.weather.site?.biome?{
      materialFor:(b:Building)=>planFor(b)?.materials??null,
      stamp:(b:Building,paidItem:string|null)=>{const plan=planFor(b);return plan?{...b,...stampPaidStyle(plan,paidItem)}:b;}
    }:{})}:undefined;
    const paid = payMaterials(buildings, roadStock, r.left, crew, s.clearings, first, lever, ledger,physicalBill);
    const paidLever=resource?{...lever,canWork:(b:Building)=>b.state==="active"?!!b.upgrade?.paid:b.paid}:lever;
    clearUse = allocateClearings(paid.buildings, s.clearings, r.left, crew, first, paidLever);
    const budget = { left: r.left };
    buildings = advanceBuildings(paid.buildings, r.left, crew, s.clearings, first, paidLever, budget);
    for (const used of clearUse.values()) budget.left -= used;
    repairHours = budget.left;
    stock = paid.stock;
    stores = ledger?.stores??{};
    events = reportShortages(s.buildings, paid.buildings, roadStock, events, s.gameMinutes);
    events = reportBuilt(s.buildings, buildings, events, s.gameMinutes);
  }
  let cur: SimState = advanceClearings({ ...s, roads, buildings, stock, stores, events }, clearUse,resource?townPhysicalPorts(resource,{...s,roads,buildings}).creditWood:undefined);
  if(resource)cur={...cur,stock:displayStock(resource,cur),stores:{}};
  let response: number | ReadonlyMap<number, number> = 0;
  if (working) {
    const scales = productionScales(s);
    if (cur.weather.fire) response = fireCrewHoursByBuilding(cur, BASE_TICK / 60, scales);
    cur = produceStep(cur, BASE_TICK / 60, scales,resource);
  } else if (isEvening(hour, s.levers)) cur = eveningStep(cur, BASE_TICK / 60,resource?q=>eveningResourceWork(resource,cur,q):undefined);
  if (s.residents !== roster) {
    cur = { ...cur, residents: roster };
    s = { ...s, residents: roster };
  }
  if (repairHours > 1e-8) cur = repairBuildings(cur, repairHours,resource?townPhysicalPorts(resource,cur).repair:undefined);
  cur = completeRestorations(completeExcavations(retireDigs(cur),resource?(at,stone)=>{creditAvailable(siteAccess(resource,cur,at),batchOf("raw.stone",Math.round(stone*1000)));}:undefined));
  if(resource)cur={...cur,stock:displayStock(resource,cur),stores:{},region};
  const withWeather = weatherStep({ ...cur, gameMinutes: s.gameMinutes + BASE_TICK });
  const outdoors = withWeather.wildlife?.length ? wildlifeOutdoorTargets(withWeather) : [];
  const sampled = wildlifeStep(wildlifeFightStep(withWeather, BASE_TICK, outdoors), outdoors);
  let next = advanceDustOffer(cur.weather, incidentStep(sampled, response, buckets));
  if(resource){
    // Wildlife incidents can retire residents outside the midnight household
    // loop. Settle only those owners, without losing or duplicating gear.
    const physical=townPhysicalPorts(resource,next);
    for(const id of Object.keys(withWeather.residents).map(Number))if(!next.residents[id]){
      const old=withWeather.residents[id],heir=withWeather.households[old.household]?.members.find(p=>p!==id&&!!next.residents[p])??null;
      physical.estate(id,heir,"death");
    }
    next=tickResourceKnowledge(resource,next,BASE_TICK);
  }else next=researchStep(next,BASE_TICK);
  if (!resource && import.meta.env.DEV && next.fp?.active) next = stepFirstPerson(next, BASE_TICK, sleeping);
  // New roads and workplaces open jobs immediately, including existing workplaces reached for the first time.
  if (finishedRoadsChanged(s.roads, cur.roads) || (cur.buildings !== s.buildings && Object.values(cur.buildings).some((b) => b.state === "active" && s.buildings[b.id]?.state !== "active" && isWorkplace(b)))) {
    next = refreshServices(rebalanceJobs(next));
  }
  if (calendar(next.gameMinutes).hour === EVENING.to && hour !== EVENING.to) next = { ...next, summary: daySummary(next) }; // a tick crossed 22:00
  // Spread regional work over the same deterministic in-game ticks before trade.
  if(!resource&&next.region)next={...next,region:neighborTick(next.region,next)};
  if(!resource&&next.region?.caravans?.length)next=advanceCaravans(next,s.gameMinutes);
  const midnight = dayOf(next.gameMinutes) !== dayOf(s.gameMinutes);
  if (!midnight && next.households !== s.households) next = resettleShelterJobs(next);
  if (midnight) {
    next = weatherBuildings(next);
    if(resource){
      const econ=dailyEconomy(next,resource),physical=townPhysicalPorts(resource,econ);
      next=syncFirstPerson(museumDaily(restoreStreets(recognise(dailyServices(dailyStep(econ,{estate:physical.estate,suppliedCare:resource.economy.activity.care>0},physical.provisions))))));
    }else next = syncFirstPerson(eraStep(museumDaily(restoreStreets(recognise(dailyServices(dailyStep(dailyEconomy(next))))))));
  }
  if (midnight || (!next.gov && seatActive(next.buildings))) next = governStep(next); // the town hall opens the government at once
  // whatever moved on the stock alone this tick (roads, trade, arrivals, gifts) is taken into the stores
  if(resource){
    const physical=townPhysicalPorts(resource,next);
    const result=settleLevers(immigrationStep(next,BASE_TICK,physical.provisions));
    resource.gameMinutes=result.gameMinutes;
    return recordChronicle(s,{...result,stock:displayStock(resource,result),stores:{},inventory:undefined,region});
  }
  return recordChronicle(s, settleStores(settleLevers(immigrationStep(next, BASE_TICK))));
}

// The government's midnight (or its opening): what it says goes to the feed and the chronicle; the town's records
// gain the day (the opening day too, so the records start with it).
function governStep(s: SimState): SimState {
  const r = govStep(s);
  let next = r.sim;
  for (const m of r.said) next = withChronicle({ ...next, events: say(next.events, next.gameMinutes, m.kind, m.text) }, m.kind, m.text);
  return recordDay(next, dayOf(next.gameMinutes));
}

// Moves the simulated time up so that at most `cap` real ms are left to catch up on.
export const capGap = (s: SimState, now: number, cap = OFFLINE_CAP): SimState => (now - s.realTime > cap ? { ...s, realTime: now - cap } : s);

// Caps the gap to `cap` real ms, then spends wall time up to `now` on whole ticks at `pace`; paused, wall time is
// simply dropped. `onStep` sees every tick (prev, next).
export function advanceTo(s: SimState, now: number, pace: Pace = OFFLINE, cap = OFFLINE_CAP, onStep?: (prev: SimState, next: SimState) => void): SimState {
  let cur = capGap(s, now, cap);
  if (pace.speed === 0) return cur.realTime < now ? { ...cur, realTime: now } : cur;
  for (let ms = tickMs(cur.gameMinutes, pace); cur.realTime + ms <= now; ms = tickMs(cur.gameMinutes, pace)) {
    const next = { ...step(cur), realTime: cur.realTime + ms };
    onStep?.(cur, next);
    cur = next;
  }
  return cur;
}

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// 0 (night) .. 1 (day); dawn 5-7, dusk 19-21.
export function daylight(hour: number): number {
  const h = ((hour % 24) + 24) % 24;
  return smooth(5, 7, h) * (1 - smooth(19, 21, h));
}
