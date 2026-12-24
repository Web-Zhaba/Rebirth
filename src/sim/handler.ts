import { finishedStreets, needsStreetSurvey, needsWorldStreetSurvey } from "./neighborDistrict";
import { pollTimes, queueSurveyClock, recoverSurveyJournal, type SurveyInput } from "./surveyJournal";
import { evacuationOrders } from "./evacuation";
import { houseGoods, refreshServices, serviceStats } from "./coverage";
import { finishAll, grantStock, nextEra, reveal, unlockAll } from "./admin";
import { advanceTo, tickFraction, tickMs, type Pace, type Speed } from "./clock";
import { BUILDINGS } from "./buildings";
import { overTerrain } from "./clearing";
import { scarcity } from "./heritage";
import { applyStroke, planStroke, roadSpans } from "./stroke";
import { museumStaff } from "./museum";
import { researchView } from "./research";
import { govView, seatActive } from "./government";
import { callBlock, setFormCmd } from "./leverCmds";
import { jobReport } from "./jobReport";
import { digInfos } from "./excavation";
import { computeLife, lifeLayoutChanged } from "./life";
import { snapshotDelta, type Posted } from "./delta";
import { regionView } from "./regionView";

import type { RegionSurvey } from "./region";
import { emptyGrowth, reconcile, seedOf } from "./growth";
import { freeHomes, isWorkplace, peopleStats, queryBuilding, queryResident, rebalanceJobs, resettleShelterJobs, syncPeople } from "./people";
import { isFlagDesign } from "./heraldry";
import { inflowPerDay } from "./attraction";
import { shelterSitesChanged, temporaryShelters } from "./shelters";
import type { Cmd, FromWorker, ToWorker } from "./protocol";
import { economyStats, productionInfo } from "./production";
import { SERVICES, isService } from "./services";
import { emptyRoads, kindsChanged } from "./roads";
import { migrateLegacy, parseCity, parseSave } from "./save";
import { dayOf } from "./time";
import { hunterViews, wildlifeStep } from "./hunting";
import { hpOf } from "./wildlifeFight";
import type { Wildland } from "./wildland";
import { startWeather, type WeatherState } from "./weather";
import { fieldProgress } from "./fields";
import type { BuildingQuery, ChronicleEntry, ClientSave, Finds, RoadHouses, SaveV4, SimSnapshot, SimState, StoredArticle, TerrainInfo } from "./types";
import { emptyZones, pendingKeys, qpoint, regenerateCells } from "./zones";
import { fieldWorkSig, pendingFieldWorkKeys } from "./fieldWork";
import { applyCmd, finite, rezone } from "./commands";
import { buildDialogue } from "./dialogue";
import { fpViewOf } from "./firstPerson";
import { makeFrame, type Frame } from "../world/frame";
import type { BiomeKey } from "../world/biomeCatalog";
import { L } from "../i18n";

export interface Storage {
  get(): Promise<unknown>;
  put(save: SaveV4): Promise<void>;
  clear(): Promise<void>;
  // Stores a pre-migration save once per version, never overwriting an earlier copy.
  keepOld?(raw: unknown, version: number): Promise<void>;
}

const PERSIST_MS = 10_000; // wall ms between saves while ticking
const WEATHER_SITE_WAIT_MS = 3000;
const MAX_GAP_MS = 70_000; // a longer gap between ticks (a sleeping device) is dropped: time away is never played back
const HIDDEN_SLOW_MS = 5 * 60_000; // a tab hidden this long runs at the slower hidden-tab rate

// Errors go to the console of the main thread, which cannot see the worker's stack: send it along.
const errorText = (e: unknown): string => (e instanceof Error ? (e.stack ?? e.message) : String(e));

// What the main thread sees: aggregates instead of individual residents.
export function toSnapshot(sim: SimState): SimSnapshot {
  const { zones: _z, chronicle: _c, residents: _r, households: _h, nextPersonId: _p, nextHouseholdId: _n, prod: _pr, finds: _f, articles: _a, fp: _fp, hunting: _hu, wildlifeTaken: _wt, wildlifeHealth: _wh, wildlifeDefense: _wd, wildlifePlayerStrike: _ws, ...rest } = sim;
  if (sim.region) rest.region = regionView(sim.region,sim.gameMinutes);
  const fire = sim.weather.fire;
  if (fire) {
    const evacuees = evacuationOrders(sim);
    if (evacuees.length) rest.weather = { ...sim.weather, fire: { ...fire, evacuees } };
  }
  const houseMood: Record<number, number> = {}; // the mean of the families of a house
  const houseResidents: Record<number, number> = {};
  const families: Record<number, number> = {};
  for (const h of Object.values(sim.households)) {
    if (h.home === null) continue;
    const n = (families[h.home] ?? 0) + 1;
    families[h.home] = n;
    houseMood[h.home] = ((houseMood[h.home] ?? 0) * (n - 1) + h.mood) / n;
    houseResidents[h.home] = (houseResidents[h.home] ?? 0) + h.members.length;
  }
  for (const id in houseMood) houseMood[id] = Math.round(houseMood[id]);
  const houseGoodsShare = Object.fromEntries(houseGoods(sim.households));
  const ps = peopleStats(sim);
  const free = freeHomes(sim.buildings, sim.households, sim.incoming, sim.weather.fire).length;
  const underway = Object.values(sim.buildings).filter((b) => b.zone === "res" && b.state !== "active").length;
  return { ...rest, shelters: temporaryShelters(sim.households), people: { ...ps, housing: { tents: ps.tents, free, underway }, jobs: jobReport(sim) }, economy: economyStats(sim), services: serviceStats(sim), houseMood, houseGoods: houseGoodsShare, houseResidents, digs: digInfos(sim), callBlock: callBlock(sim), inflow: inflowNow(sim), research: researchView(sim), heritageMul: scarcity(sim.finds), fieldProgress: fieldProgress(sim), museumStaff: museumStaff(sim), govView: govView(sim), fpView: import.meta.env.DEV ? fpViewOf(sim) : null, hunters: hunterViews(sim), ...(import.meta.env.DEV && sim.fp && { hp: hpOf(sim, sim.fp.residentId) }) };
}

// The inflow the town draws right now: its free homes and the families a day they bring (attraction.ts).
function inflowNow(sim: SimState): SimSnapshot["inflow"] {
  const free = freeHomes(sim.buildings, sim.households, sim.incoming, sim.weather.fire).length;
  return { free, perDay: inflowPerDay(sim.attraction, free) };
}

// Who lives or works in a building, with production details for producers.
function inspect(sim: SimState, id: number): BuildingQuery | null {
  const q = queryBuilding(sim, id);
  if (q?.kind === "workplace") {
    const b = sim.buildings[id];
    const production = productionInfo(sim, b);
    if (production) q.production = production;
    if (isService(b.template)) {
      const stats = serviceStats(sim);
      const staffed = BUILDINGS[b.template].jobs === 0 || q.workers.length > 0;
      q.service = { id: b.template, reach: SERVICES[b.template].reach, covered: stats.covered[b.template], houses: stats.houses, pupils: stats.pupils, seats: stats.seats, working: b.state === "active" && staffed };
    }
  }
  return q;
}

const toClientSave = (save: SaveV4, snap: SimSnapshot): ClientSave => ({ version: 4, city: save.city, sim: { ...snap, zones: save.sim.zones, chronicle: save.sim.chronicle, finds: save.sim.finds, articles: save.sim.articles } });
const ENRICH_BATCH = 32;
const ENRICH_RETRY_MS = 30_000;

// Looks up land type and slope at a local point. Injected so tests need no network.
export type TerrainSampler = (frame: Frame, x: number, y: number) => Promise<TerrainInfo>;

// Ground elevation in meters at a point. Injected so tests need no network; none means 0 m.
export type ElevationSampler = (lng: number, lat: number) => Promise<number>;
export type BiomeSampler = (lng: number, lat: number) => Promise<BiomeKey>;
export type WoodlandSampler = (frame: Frame) => Promise<Wildland>;

// Either world asset can be unavailable. Keep the other result and let the town open on time.
async function sampleSiteValue<T>(sampler: ((lng: number, lat: number) => Promise<T>) | undefined, city: SaveV4["city"]): Promise<T | undefined> {
  if (!sampler) return;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    const limit = new Promise<undefined>((resolve) => { timeout = setTimeout(resolve, WEATHER_SITE_WAIT_MS); });
    return await Promise.race([sampler(city.lng, city.lat), limit]);
  } catch {
    return undefined;
  } finally {
    clearTimeout(timeout);
  }
}

export class Handler {
  private save: SaveV4 | null = null;
  private posted: Posted | null = null; // the snapshot the main thread already has; snapshot messages carry what differs
  private postedRev = -1; // zones rev the main thread already has
  private postedChronicle: ChronicleEntry[] | null = null; // the chronicle array the main thread already has
  private postedFinds: Finds | null = null;
  private postedArticles: StoredArticle[] | null = null;
  private busy = false; // loading, founding or resetting: other messages wait in `queue`
  private queue: ToWorker[] = [];
  private allowFound = true; // the worker only opens a session after acquiring the save lock
  private writes = Promise.resolve();
  private saveFailed = false;
  private enriching: Promise<void> | null = null;
  private survey: Promise<void> | null = null;
  private regionTask: Promise<void> | null = null;
  private regionInputs: SurveyInput[] | null = null;
  private replayFrom=0;
  private regionCheckpoint: SaveV4 | null = null;
  private skipSurvey: (()=>void) | null = null;
  private failed = new Set<string>(); // qkeys that could not be sampled; retried later
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  // What the main thread's visual life was drawn from: the game day, the families on their way, the residents (their
  // jobs, homes and classes) and the levers (work hours, toloka); a change in any of them draws it anew.
  private lifeFrom: ({ day: number; fieldWorkSig: string } & Pick<SimState, "incoming" | "residents" | "levers" | "households">) | null = null;
  private speed: Speed = 1; // session setting
  private pausedFraction = 0; // how much of the tick in progress had run when the game was paused
  private free = false; // admin: whatever is started finishes at once; session setting
  private firstPersonEnabled = false; // admin: experimental first-person access for this session
  private hiddenAt: number | null = null; // wall time the tab was hidden
  private persistedAt = 0; // wall time of the last save by tick()

  constructor(
    private storage: Storage,
    private post: (msg: FromWorker) => void,
    private sampler?: TerrainSampler,
    private elevation?: ElevationSampler,
    private biome?: BiomeSampler,
    private woodland?: WoodlandSampler,
    private regionSurvey?: RegionSurvey,
    private upgradeRegion = false,
  ) {}

  // The weather of a town: its site (elevation sampled once; 0 m when that fails) and the spin-up before `t`.
  private async weatherFor(city: SaveV4["city"], t: number, sampled?: number): Promise<WeatherState> {
    const [height, biome] = await Promise.all([
      finite(sampled) ? sampled : sampleSiteValue(this.elevation, city),
      sampleSiteValue(this.biome, city),
    ]);
    return startWeather({ lat: city.lat, lng: city.lng, elev: finite(height) ? height : 0, biome, seed: seedOf(city.foundedAt), phase: city.lat < 0 ? 0.5 : 0 }, t);
  }

  // These player orders can change a building/field footprint or a reserved road corridor.
  private corridorOrder(cmd:Cmd):boolean {
    return cmd.type==="addRoad"||cmd.type==="upgradeRoad"||cmd.type==="removeRoad"||
      cmd.type==="placeBuilding"||cmd.type==="demolish"||cmd.type==="addField"||cmd.type==="removeField";
  }

  private waitingFrontier(sim:SimState):boolean {
    const origin=sim.region?.origin;
    return !!origin && !!sim.region?.neighbors.some(n=>(n.frontierSearch || (n.expansion && n.surveyedStreets!==undefined))&&needsWorldStreetSurvey(n,origin,sim));
  }

  private surveyRegion(restored?:SurveyInput[]): void {
    const city = this.save?.city;
    const survey = this.regionSurvey;
    const existing = this.save?.sim.region;
    if (!city || !survey || this.regionTask) return;
    if (existing && (!this.upgradeRegion || (existing.networkVersion===2 && existing.links !== undefined &&
      existing.neighbors.every(n=>n.local ? n.local.weather.site && n.local.wildland && !needsWorldStreetSurvey(n,[city.lng,city.lat],this.save?.sim) : n.surveyedLocal)))) return;
    // Before geometry exists we cannot validate a road through a neighbour, or execute a market
    // order against that neighbour. Replay inputs (including tick timestamps) in their original
    // order after the survey, unless the player explicitly skips it. Rendering, queries, reload and reset remain available.
    const inputs:SurveyInput[]=restored??[];
    this.replayFrom=0; this.regionInputs=inputs;
    this.regionCheckpoint=this.save;
    this.post({t:"regionSurvey",pending:true});
    const minute=this.save!.sim.gameMinutes;
    const skip=new Promise<undefined>(resolve=>{this.skipSurvey=()=>resolve(undefined);});
    const result=Promise.resolve().then(()=>survey(city,existing,minute,this.regionCheckpoint?.sim)).catch(()=>undefined);
    let surveyed=false;
    const task=Promise.race([result,skip]).then(async region=>{
      surveyed=!!region;
      if(this.regionInputs!==inputs || !this.save) return;
      if(region){
        this.save={...this.save,sim:{...this.save.sim,region}};
        this.postSnapshot();
      }
      // Pushes arriving during asynchronous command persistence join the same queue.
      let yieldAfter=0;
      for(let i=0;i<inputs.length && this.regionInputs===inputs;i++){
        const event=inputs[i];this.replayFrom=i+1;yieldAfter+=event.t==="clocks"?event.count:1;
        if(event.t==="clock") this.tickNow(event.now);
        else if(event.t==="clocks"){for(const at of pollTimes(event))this.tickNow(at);}
        else await this.dispatch(event);
        if(yieldAfter>=128 && i+1<inputs.length){yieldAfter=0;await new Promise(r=>setTimeout(r,0));}
      }
      if(this.regionInputs===inputs){
        this.regionInputs=null; this.regionCheckpoint=null; this.skipSurvey=null;
        this.post({t:"regionSurvey",pending:false});
        if(this.save && (region || inputs.length))await this.persist(this.save);
      }
    }).finally(()=>{
      if(this.regionTask!==task)return;
      this.regionTask=null;
      // A street can finish while the input journal is replayed. Renew that new
      // frontier once (not a failed survey whose graph never changed).
      const changedDuringReplay=surveyed && this.save && (dayOf(minute)!==dayOf(this.save.sim.gameMinutes)||inputs.some(e=>e.t==="cmd"&&this.corridorOrder(e.cmd)));
      if((changedDuringReplay && this.save && this.waitingFrontier(this.save.sim)) || existing && this.save?.sim.region?.neighbors.some(n=>{
        const old=existing.neighbors.find(a=>a.id===n.id)?.local;
        return old && n.local && needsStreetSurvey(n) && finishedStreets(n.local)>finishedStreets(old);
      }))this.surveyRegion();
    });
    this.regionTask = task;
  }

  // Resolves when no terrain enrichment is running (for tests).
  async idle(): Promise<void> {
    while(this.regionTask)await this.regionTask;
    while (this.enriching || this.survey) await Promise.all([this.enriching, this.survey]);
  }

  async handle(msg: ToWorker): Promise<void> {
    if(this.regionInputs && !this.busy){
      if(msg.t==="skipRegionSurvey"){this.skipSurvey?.();return;}
      if(msg.t==="flush"){if(this.save)await this.persist(this.save);return;}
      if(msg.t==="cmd"||msg.t==="speed"||msg.t==="visibility"){
        if(msg.t==="cmd" && (msg.cmd.type==="admin" || msg.cmd.type.startsWith("fp"))){
          this.post({t:"cmdResult",id:msg.id,ok:false,reason:L("Дождитесь обследования соседних поселений","Wait for the regional survey")});return;
        }
        this.regionInputs.push(msg);
        if(msg.t==="cmd" && this.save)await this.persist(this.save);
        return;
      }
    }
    return this.dispatch(msg);
  }

  private async dispatch(msg: ToWorker): Promise<void> {
    if (this.busy) {
      this.queue.push(msg); // applied, in order, when the load ends
      return;
    }
    try {
      switch (msg.t) {
        case "load":
          this.busy = true;
          try {
            await this.load(msg.legacy, msg.now);
          } finally {
            await this.release();
          }
          return;
        case "found": {
          const city = parseCity(msg.city);
          if (this.save || !this.allowFound || !city || !finite(msg.now) || msg.now <= 0) {
            this.post({ t: "foundFailed" });
            return;
          }
          this.busy = true;
          const save: SaveV4 = {
            version: 4,
            city,
            sim: { realTime: msg.now, gameMinutes: 0, roads: emptyRoads(), zones: emptyZones(), ...emptyGrowth(seedOf(city.foundedAt)) },
          };
          try {
            save.sim.weather = await this.weatherFor(city, 0, msg.elevation);
            this.setSave(save);
            await this.persist(save);
            this.postLoaded(save, false);
            this.postLife();
            this.surveyRegion();
          } finally {
            await this.release();
          }
          return;
        }
        case "query": {
          const q = msg.q;
          const data = !this.save || !q
            ? null
            : q.type === "building"
              ? inspect(this.save.sim, q.id)
              : q.type === "dialogue"
                ? import.meta.env.DEV && this.firstPersonEnabled ? buildDialogue(this.save.sim, q.id) : null
                : queryResident(this.save.sim, q.id);
          this.post({ t: "queryResult", id: msg.id, data });
          return;
        }
        case "cmd":
          return await this.command(msg.id, msg.cmd);
        case "flush":
          if (this.save) await this.persist(this.save);
          return;
        case "speed":
          if (!validSpeed(msg.speed) || !finite(msg.now)) return;
          if (this.save?.sim.fp?.active && msg.speed !== 1) return;
          this.tickNow(msg.now); // up to now at the old speed; a pause then owes nothing, an unpause starts from now
          this.changeSpeed(msg.speed, msg.now);
          this.postSnapshot(); // carries the new wall-time anchor
          return;
        case "visibility":
          if (typeof msg.hidden !== "boolean" || !finite(msg.now)) return;
          if (msg.hidden) this.hiddenAt ??= msg.now;
          else this.hiddenAt = null;
          return;
        case "reset":
          this.busy = true;
          this.skipSurvey?.(); this.skipSurvey=null; this.regionCheckpoint=null;
          this.regionInputs = null;
          this.regionTask = null; // a survey that finishes while storage is clearing must not recreate the town
          try {
            await this.writes;
            await this.storage.clear();
            this.setSave(null);
            this.allowFound = false; // reset reloads the page before a new town is founded
            this.post({ t: "resetDone" });
          } finally {
            await this.release();
          }
          return;
      }
    } catch (e) {
      this.post({ t: "error", message: errorText(e) });
      if (msg.t === "load") this.post({ t: "loadFailed", reason: "unavailable" });
      if (msg.t === "found") this.post({ t: "foundFailed" });
      if (msg.t === "reset") this.post({ t: "resetFailed" });
    }
  }

  // Ends the busy state and applies what arrived meanwhile.
  private async release(): Promise<void> {
    this.busy = false;
    while (this.queue.length > 0 && !this.busy) await this.handle(this.queue.shift()!);
  }

  // Cells are derived data: rebuild them so saves without them (or with stale ones) are consistent.
  private settle(sim: SimState): SimState {
    const z = sim.zones;
    const cells = regenerateCells(sim.roads, z.fields, z.terrain);
    return refreshServices(rebalanceJobs(syncPeople({ ...sim, zones: { ...z, cells, rev: z.rev + 1 }, buildings: reconcile(sim.buildings, sim.roads) })));
  }

  private async load(legacy: string | null, now: number): Promise<void> {
    this.allowFound = false;
    this.skipSurvey?.(); this.skipSurvey=null; this.regionCheckpoint=null;
    this.regionInputs = null;
    this.regionTask = null;
    await this.writes;
    const raw = await this.storage.get();
    const outstanding=recoverSurveyJournal(raw,now);
    const version = typeof raw === "object" && raw !== null ? (raw as { version?: unknown }).version : undefined;
    const empty = raw === undefined || raw === null;
    const migrated = empty && legacy !== null;
    let save = migrated ? migrateLegacy(legacy, now) : parseSave(raw, now);
    if (!save) {
      if (!empty || migrated) {
        this.post({ t: "loadFailed", reason: "invalid", raw: migrated ? legacy : raw });
        return;
      }
      this.allowFound = true;
      this.post({ t: "loaded", save: null, migrated: false });
      return;
    }
    const needsWeather = !save.sim.weather.site;
    let enrichedWeather = needsWeather;
    if (needsWeather) save = { ...save, sim: { ...save.sim, weather: await this.weatherFor(save.city, save.sim.gameMinutes) } };
    else if (save.sim.weather.site && !save.sim.weather.site.biome && this.biome) {
      const biome = await sampleSiteValue(this.biome, save.city);
      if (biome) {
        save.sim.weather.site = { ...save.sim.weather.site, biome };
        enrichedWeather = true;
      }
    }
    // The town waits where it was left: the time since the last save is not played back.
    save = { ...save, sim: this.settle(save.sim.wildlife ? { ...save.sim, realTime: outstanding?.anchor??now } : wildlifeStep({ ...save.sim, realTime: outstanding?.anchor??now })) };
    // Keep the old format until the replacement has been written successfully.
    if (version === 3) await this.storage.keepOld?.(raw, 3);
    const writesMigration = version === 3 || migrated;
    if (writesMigration) await this.storage.put(save);
    this.setSave(save);
    this.layRoadHouses();
    const ready = this.save!;
    if (ready !== save || (enrichedWeather && !writesMigration)) await this.persist(ready);
    this.postLoaded(ready, migrated);
    this.postLife();
    this.surveyRegion(outstanding?.inputs);
    this.enrich();
  }

  // The whole town goes to the main thread; the snapshots after it carry what differs from it.
  private postLoaded(save: SaveV4, migrated: boolean): void {
    const snap = toSnapshot(save.sim);
    this.posted = { snap, text: {} };
    this.post({ t: "loaded", save: toClientSave(save, snap), migrated });
    // The survey now includes barren but traversable terrain, absent from old saves.
    if (this.woodland && !save.sim.wildland?.barren) {
      const session = this.posted;
      this.survey = this.surveyWoodland(save.city, session, this.woodland).finally(() => {
        if (this.posted === session) this.survey = null;
      });
    }
  }

  // Founding and loading never wait on vector tiles. Commit only to the same town,
  // preserving any construction and clock changes made while requests were in flight.
  private async surveyWoodland(city: SaveV4["city"], session: Posted, sample: WoodlandSampler): Promise<void> {
    let wildland: Wildland;
    try {
      wildland = await sample(makeFrame(city.lat, city.lng));
    } catch {
      return; // unavailable is not bare land. A later load will retry the missing survey.
    }
    while (this.busy && this.posted === session) await new Promise((r) => setTimeout(r, 20));
    if (!this.save || this.posted !== session) return;
    const prev = this.save.sim;
    this.save = { ...this.save, sim: rebalanceJobs(wildlifeStep({ ...prev, wildland, wildlife: undefined })) };
    this.postSnapshot();
    this.postLife();
    await this.persist(this.save);
  }

  private setSave(save: SaveV4 | null): void {
    this.save = save;
    this.posted = null;
    this.survey = null;
    this.skipSurvey?.(); this.skipSurvey=null; this.regionCheckpoint=null;
    this.regionInputs = null;
    this.regionTask = null;
    this.postedRev = save ? save.sim.zones.rev : -1;
    this.postedChronicle = save ? save.sim.chronicle : null;
    this.postedFinds = save ? save.sim.finds : null;
    this.postedArticles = save ? save.sim.articles : null;
    this.lifeFrom = null;
    this.pausedFraction = 0;
    this.free = false;
    this.firstPersonEnabled = false;
    this.persistedAt = save?.sim.realTime ?? 0;
    this.failed.clear();
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
  }

  // Carries what changed since the last message with the town in it: parts of the snapshot, the zones, the chronicle.
  private postSnapshot(): void {
    if (!this.save || !this.posted) return; // nothing to differ from before "loaded"
    const { zones, chronicle } = this.save.sim;
    const msg: Extract<FromWorker, { t: "snapshot" }> = { t: "snapshot", sim: snapshotDelta(this.posted, toSnapshot(this.save.sim)) };
    if (zones.rev !== this.postedRev) {
      this.postedRev = zones.rev;
      msg.zones = zones;
    }
    if (chronicle !== this.postedChronicle) {
      this.postedChronicle = chronicle;
      msg.chronicle = chronicle;
    }
    const { finds, articles } = this.save.sim;
    if (finds !== this.postedFinds) {
      this.postedFinds = finds;
      msg.finds = finds;
    }
    if (articles !== this.postedArticles) {
      this.postedArticles = articles;
      msg.articles = articles;
    }
    this.post(msg);
  }

  // Walkers, carts, traffic and lights for the current game day and the families on their way; cosmetic, so a failure only costs the visuals.
  private postLife(): void {
    if (!this.save) return;
    try {
      const { incoming, residents, levers, households } = this.save.sim;
      const day = dayOf(this.save.sim.gameMinutes);
      this.lifeFrom = { day, fieldWorkSig: fieldWorkSig(this.save.sim), incoming, residents, levers, households };
      const { trips, rests, traffic, lights } = computeLife(this.save.sim, day);
      this.post({ t: "life", day, trips, rests, traffic, lights });
    } catch (e) {
      this.post({ t: "error", message: errorText(e) });
    }
  }

  // Samples terrain for cells still pending; results are merged and cells regenerated per batch.
  private enrich(): void {
    if (this.enriching || !this.sampler) return;
    this.enriching = this.enrichLoop().finally(() => {
      this.enriching = null;
      if (this.failed.size > 0 && !this.retryTimer) {
        this.retryTimer = setTimeout(() => {
          this.retryTimer = null;
          this.failed.clear();
          this.enrich();
        }, ENRICH_RETRY_MS);
      }
    });
  }

  private async enrichLoop(): Promise<void> {
    const sampler = this.sampler!;
    try {
      for (;;) {
        const save = this.save;
        if (!save) return;
        const keys = [...new Set([...pendingKeys(save.sim.zones.cells), ...pendingFieldWorkKeys(save.sim)])].filter((k) => !this.failed.has(k));
        if (keys.length === 0) return;
        const session = this.posted;
        const city = save.city;
        const frame = makeFrame(city.lat, city.lng);
        const terrainBefore = save.sim.zones.terrain;
        for (let n = 0; n < keys.length; n += ENRICH_BATCH) {
          const got: Record<string, TerrainInfo> = {};
          const failed: string[] = [];
          await Promise.all(
            keys.slice(n, n + ENRICH_BATCH).map(async (k) => {
              const [x, y] = qpoint(k);
              try {
                got[k] = overTerrain(await sampler(frame, x, y), x, y, this.save?.sim.clearings ?? []); // cleared forest is meadow
              } catch {
                failed.push(k);
              }
            }),
          );
          while (this.busy) await new Promise((r) => setTimeout(r, 20)); // not while a load owns the state
          const cur = this.save;
          if (!cur || this.posted !== session) return; // reset or loaded another save meanwhile
          for (const k of failed) this.failed.add(k);
          if (Object.keys(got).length === 0) continue;
          const z = cur.sim.zones;
          const zones = rezone({ ...z, terrain: { ...z.terrain, ...got } }, cur.sim.roads, z.fields);
          const buildings = reconcile(cur.sim.buildings, cur.sim.roads);
          this.save = { ...cur, sim: syncPeople({ ...cur.sim, zones, buildings }) };
          this.layRoadHouses();
          this.save = { ...this.save, sim: resettleShelterJobs(this.save.sim) };
          this.postSnapshot();
          if (shelterSitesChanged(cur.sim.households, this.save.sim.households)) this.postLife();
          await this.persist(this.save);
        }
        // Terrain can make a new foot shortcut possible. Rebuild routes once per completed survey, not per cell.
        if (this.save && this.posted === session && this.save.sim.zones.terrain !== terrainBefore) {
          if (Object.values(this.save.sim.buildings).some(isWorkplace)) {
            this.save = { ...this.save, sim: rebalanceJobs(this.save.sim) };
            this.postSnapshot();
            await this.persist(this.save);
          }
          this.postLife();
        }
      }
    } catch (e) {
      this.post({ t: "error", message: errorText(e) });
    }
  }

  // Lays the houses of the roads drawn «с домами» whose ground is surveyed: a stroke along both sides of the new edges.
  // A request waits while a cell of its edges waits for terrain; it is dropped once laid, or when its town or edges went.
  private layRoadHouses(): void {
    const save = this.save;
    const queued = save?.roadHouses;
    if (!save || !queued?.length) return;
    let sim = save.sim;
    const keep: RoadHouses[] = [];
    for (const r of queued) {
      const edges = r.edges.filter((e) => Object.hasOwn(sim.roads.edges, e));
      if (edges.length === 0) continue;
      const on = new Set(edges);
      if (sim.zones.cells.some((c) => on.has(c.edge) && c.block === "pending")) {
        keep.push(edges.length === r.edges.length ? r : { ...r, edges });
        continue;
      }
      sim = applyStroke(sim, planStroke(sim, BUILDINGS[r.template], roadSpans(sim.roads, edges), r.only).items).sim;
    }
    if (sim !== save.sim) sim = refreshServices(syncPeople(sim));
    if (sim !== save.sim || keep.length !== queued.length || keep.some((r, i) => r !== queued[i])) {
      this.save = { ...save, sim, roadHouses: keep.length ? keep : undefined };
    }
  }

  private async command(id: number, cmd: Cmd): Promise<void> {
    const reject = (reason: string) => this.post({ t: "cmdResult", id, ok: false, reason });
    try {
      if (!this.save) return reject(L("Нет поселения", "No settlement"));
      const sim = this.save.sim;
      if (cmd.type === "setCityIdentity") {
        if (!seatActive(sim.buildings)) return reject(L("Сначала постройте ратушу", "Build a town hall first"));
        if (cmd.flag !== undefined && !isFlagDesign(cmd.flag)) return reject(L("Некорректный флаг", "Invalid flag"));
        const city = parseCity({ ...this.save.city, name: cmd.name, ...(cmd.flag !== undefined ? { flag: cmd.flag } : {}) });
        if (!city) return reject(L("Название должно содержать от 1 до 40 знаков", "Use 1 to 40 characters for the name"));
        this.save = { ...this.save, city };
        this.post({ t: "cityChanged", city });
        await this.persist(this.save);
        this.post({ t: "cmdResult", id, ok: true });
        return;
      }
      if (import.meta.env.DEV && cmd.type === "admin") {
        // Production builds ship no admin panel; there this branch is compiled out and the command falls through to
        // the unknown-command rejection in commands.ts, e.g. when sent from devtools.
        const op = cmd.op;
        if (typeof op !== "object" || op === null) return reject(L("Некорректная команда", "Invalid command"));
        if (op.k === "firstPerson") {
          if (typeof op.on !== "boolean") return reject(L("Некорректная команда", "Invalid command"));
          if (!op.on && sim.fp?.active) return reject(L("Сначала выйдите на карту", "Return to the map first"));
          this.firstPersonEnabled = op.on;
          this.post({ t: "cmdResult", id, ok: true });
          return; // nothing changed in the save
        }
        if (op.k === "free") {
          if (typeof op.on !== "boolean") return reject(L("Некорректная команда", "Invalid command"));
          this.free = op.on;
        } else if (op.k === "finish") this.save = { ...this.save, sim: finishAll(sim) };
        else if (op.k === "stock") this.save = { ...this.save, sim: grantStock(sim) };
        else if (op.k === "unlock") this.save = { ...this.save, sim: unlockAll(sim) };
        else if (op.k === "era") this.save = { ...this.save, sim: nextEra(sim) };
        else if (op.k === "form") {
          if (!sim.gov) return reject(L("Сначала постройте ратушу", "Build a town hall first"));
          const r = setFormCmd(sim, sim.gov.form === "monarchy" ? "republic" : "monarchy", true);
          if (!r.ok) return reject(r.reason);
          this.save = { ...this.save, sim: r.sim };
        }
        else if (op.k === "reveal") {
          const r = reveal(sim, op.x, op.y, op.r);
          if (!r.ok) return reject(r.reason);
          this.save = { ...this.save, sim: r.sim };
        } else return reject(L("Неизвестная команда", "Unknown command"));
        return await this.finishCommand(id, sim);
      }
      // Everything a player sends applies through the domain's own rules (commands.ts); this free-finish rule and the
      // session stay here.
      const wasFp = sim.fp?.active === true;
      const r = applyCmd(sim, cmd, this.save.roadHouses, this.firstPersonEnabled);
      if (!r.ok) return reject(r.reason);
      let nextSim = r.sim;
      if (import.meta.env.DEV && cmd.type === "fpEnter" && nextSim.fp?.active) {
        const now = Date.now();
        const was = this.speed;
        const fraction = was !== 0 ? tickFraction(nextSim.gameMinutes, nextSim.realTime, now, { speed: was, offline: false, firstPerson: wasFp, noNightBoost: wasFp }) : this.pausedFraction;
        this.speed = 1;
        this.pausedFraction = 0;
        const realTime = now - fraction * tickMs(nextSim.gameMinutes, { speed: 1, offline: false, firstPerson: true, noNightBoost: true });
        nextSim = { ...nextSim, realTime };
      } else if (import.meta.env.DEV && cmd.type === "fpExit" && wasFp && !nextSim.fp?.active) {
        const now = Date.now();
        const fraction = tickFraction(nextSim.gameMinutes, nextSim.realTime, now, { speed: 1, offline: false, firstPerson: true, noNightBoost: true });
        if (this.speed === 0) {
          this.pausedFraction = fraction;
          nextSim = { ...nextSim, realTime: now };
        } else {
          const realTime = now - fraction * tickMs(nextSim.gameMinutes, { speed: this.speed, offline: false });
          nextSim = { ...nextSim, realTime };
        }
      }
      this.save = { ...this.save, sim: nextSim, ...(r.roads ? { roadHouses: r.roadHouses } : {}) };
      if (r.roads) this.layRoadHouses(); // the houses of the roads drawn «с домами» wait for their ground's survey
      if (r.unchanged) this.post({ t: "cmdResult", id, ok: true }); // nothing new: no save
      else {
        await this.finishCommand(id, sim, r.ids, r.detail);
        if(this.upgradeRegion && this.regionSurvey && !this.regionTask && this.save && this.corridorOrder(cmd) && this.waitingFrontier(this.save.sim))this.surveyRegion();
      }
    } catch (e) {
      reject(e instanceof Error ? e.message : String(e));
    }
  }

  // Posts, persists and acknowledges a command that already changed this.save.
  private async finishCommand(id: number, before: SimState, ids?: number[], detail?: string): Promise<void> {
    if (this.free) this.save = { ...this.save!, sim: finishAll(this.save!.sim) };
    const sim = this.save?.sim;
    if (sim && (sim.roads !== before.roads || sim.buildings !== before.buildings || sim.zones !== before.zones || sim.households !== before.households)) {
      this.save = { ...this.save!, sim: resettleShelterJobs(sim) };
    }
    this.postSnapshot();
    const from = this.lifeFrom;
    const after = this.save?.sim;
    if (after && (!from || lifeLayoutChanged(before, after) || fieldWorkSig(after) !== from.fieldWorkSig ||
        after.incoming !== from.incoming || after.levers !== from.levers || lifeResidentsChanged(from.residents, after.residents, after.fp) ||
        shelterSitesChanged(from.households, after.households))) this.postLife();
    await this.persist(this.save!);
    this.post({ t: "cmdResult", id, ok: true, ...(ids ? { ids } : {}), ...(detail ? { detail } : {}) });
    this.enrich();
  }

  private persist(save: SaveV4): Promise<void> {
    if(this.regionCheckpoint && this.regionInputs) save=Object.assign({},this.regionCheckpoint,{regionJournal:{anchor:this.regionCheckpoint.sim.realTime,inputs:this.regionInputs.slice()}});
    // Opening separate IndexedDB transactions can reorder writes. Commit snapshots in the order they were taken.
    this.writes = this.writes.then(async () => {
      let failed = false;
      try {
        await this.storage.put(save);
      } catch (e) {
        failed = true;
        console.error("save:", e);
      }
      if (failed !== this.saveFailed) {
        this.saveFailed = failed;
        this.post({ t: "saveStatus", failed });
      }
    });
    return this.writes;
  }

  private pace(now: number): Pace {
    if (this.save?.sim.fp?.active) {
      return { speed: 1, offline: this.hiddenAt !== null && now - this.hiddenAt > HIDDEN_SLOW_MS, firstPerson: true, noNightBoost: true };
    }
    return { speed: this.speed, offline: this.hiddenAt !== null && now - this.hiddenAt > HIDDEN_SLOW_MS };
  }

  // A change of pace preserves how far the current tick had already run.
  private changeSpeed(speed: Speed, now: number): void {
    const was = this.speed;
    if (was === speed) return;
    const save = this.save;
    const fraction = save && was !== 0 ? tickFraction(save.sim.gameMinutes, save.sim.realTime, now, this.pace(now)) : this.pausedFraction;
    this.speed = speed;
    if (speed === 0) this.pausedFraction = fraction;
    else if (save) {
      const realTime = now - fraction * tickMs(save.sim.gameMinutes, this.pace(now));
      this.save = { ...save, sim: { ...save.sim, realTime } };
      this.pausedFraction = 0;
    }
  }

  // Called by the worker timer every 250 ms.
  tick(now: number): void {
    if (this.regionInputs && !this.busy) {
      if(this.replayFrom===this.regionInputs.length && this.replayFrom>0)this.regionInputs.push({t:"clock",now});
      else queueSurveyClock(this.regionInputs,now);
      if(this.save && now-this.persistedAt>=PERSIST_MS){this.persistedAt=now;void this.persist(this.save);}
      return;
    }
    this.tickNow(now);
  }

  private tickNow(now: number): void {
    if (!this.save || this.busy) return;
    const pace = this.pace(now);
    // a device that slept owes nothing: the wall time of the gap is dropped
    const cur = now - this.save.sim.realTime > MAX_GAP_MS ? { ...this.save.sim, realTime: now } : this.save.sim;
    const prev = cur.gameMinutes;
    const advanced = advanceTo(cur, now, pace);
    let sim = this.free ? finishAll(advanced) : advanced;
    // a road rebuilt as a wider kind moves the lots beside it
    if (kindsChanged(cur.roads, sim.roads)) sim = this.settle(sim);
    if (sim.gameMinutes === prev) {
      if (sim.realTime !== this.save.sim.realTime) this.save = { ...this.save, sim }; // paused: the wall time just follows
      return;
    }
    this.save = { ...this.save, sim };
    this.postSnapshot();
    const from = this.lifeFrom;
    if (!from || dayOf(sim.gameMinutes) !== from.day || fieldWorkSig(sim) !== from.fieldWorkSig || sim.incoming !== from.incoming ||
        sim.levers !== from.levers || shelterSitesChanged(from.households, sim.households) || lifeResidentsChanged(from.residents, sim.residents, sim.fp) ||
        lifeLayoutChanged(cur, sim)) this.postLife();
    // A built street opens a new physical frontier. Do not fetch every poll, or repeatedly
    // retry failed tiles in a loop. Outstanding surveys use the same ordered input journal.
    if(this.upgradeRegion && this.regionSurvey && !this.regionTask && ((dayOf(prev)!==dayOf(sim.gameMinutes)&&this.waitingFrontier(sim)) || sim.region?.neighbors.some(n=>{
      const before=cur.region?.neighbors.find(p=>p.id===n.id)?.local;
      return n.local && before && n.local.roads!==before.roads && finishedStreets(n.local)>finishedStreets(before) && needsStreetSurvey(n);
    })))this.surveyRegion();
    // Persist every few wall seconds, not every tick (commands and flush save as well).
    if (now - this.persistedAt >= PERSIST_MS) {
      this.persistedAt = now;
      void this.persist(this.save);
    }
  }
}

const validSpeed = (v: unknown): v is Speed => v === 0 || v === 1 || v === 2 || v === 4;

// Ignore pure needs updates on the first-person avatar so continuous living doesn't resend the whole town's life data every tick.
function lifeResidentsChanged(prev: SimState["residents"], next: SimState["residents"], fp: SimState["fp"]): boolean {
  if (prev === next) return false;
  if (!fp?.active) return true;
  const prevKeys = Object.keys(prev);
  const nextKeys = Object.keys(next);
  if (prevKeys.length !== nextKeys.length) return true;
  for (const k of nextKeys) {
    const id = Number(k);
    if (id === fp.residentId) {
      const a = prev[id];
      const b = next[id];
      if (!a || !b || a.job !== b.job || a.household !== b.household || a.inClass !== b.inClass) return true;
    } else if (prev[id] !== next[id]) return true;
  }
  return false;
}
