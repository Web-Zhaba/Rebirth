import { inspectNeighborInventory } from "./neighborInventory";
import { SaveQueue } from "./saveQueue";
import { lifeResidentsChanged } from "./lifeResidents";
import { toSnapshot } from "./snapshot";
import { finishedStreets, needsStreetSurvey, needsWorldStreetSurvey } from "./neighborDistrict";
import { pollTimes, queueSurveyClock, recoverSurveyJournal, type SurveyInput } from "./surveyJournal";
import { refreshServices, serviceStats } from "./coverage";
import { finishAll, grantStock, nextEra, reveal, unlockAll } from "./admin";
import { advanceTo, tickFraction, tickMs, type Pace, type Speed } from "./clock";
import { BUILDINGS } from "./buildings";
import { overTerrain } from "./clearing";
import { applyStroke, planStroke, roadSpans } from "./stroke";
import { seatActive } from "./government";
import { setFormCmd } from "./leverCmds";
import { computeLife, lifeLayoutChanged } from "./life";
import { snapshotDelta, type Posted } from "./delta";

import type { RegionSurvey } from "./region";
import { emptyGrowth, reconcile, seedOf } from "./growth";
import { isWorkplace, queryBuilding, queryResident, rebalanceJobs, resettleShelterJobs, syncPeople } from "./people";
import { isFlagDesign } from "./heraldry";
import { seedStarterSettlement } from "./starterSettlement";
import { shelterSitesChanged } from "./shelters";
import type { Cmd, FromWorker, ToWorker } from "./protocol";
import { productionInfo } from "./production";
import { SERVICES, isService } from "./services";
import { emptyRoads, kindsChanged } from "./roads";
import { dispatchBuckets } from "./bucketCrew";
import { migrateLegacy, parseCity, parseSave } from "./save";
import { dayOf } from "./time";
import { wildlifeStep } from "./hunting";
import type { Wildland } from "./wildland";
import { startWeather, type WeatherState } from "./weather";
import type { BuildingQuery, ChronicleEntry, ClientSave, Finds, RoadHouses, SaveV4, SimSnapshot, SimState, StoredArticle, TerrainInfo } from "./types";
import { emptyZones, pendingKeys, qpoint, regenerateCells, surveyedZones } from "./zones";
import { fieldWorkSig, pendingFieldWorkKeys } from "./fieldWork";
import { applyCmd, finite } from "./commands";
import { buildDialogue } from "./dialogue";
import { makeFrame, type Frame } from "../world/frame";
import type { BiomeKey } from "../world/biomeCatalog";
import { L } from "../i18n";
import type { ResourceController } from "./resourceController";
import { needsCanonicalRoadSurvey } from "./canonRegionSurvey";
import { playerLandMask } from "./neighborCollision";
import type { ResourceRequest } from "./resourceProtocol";

export { toSnapshot };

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
const ENRICH_PUBLISH = 128;
const ENRICH_PROGRESS_MS = 50;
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
  private readonly writes = new SaveQueue(
    (save) => this.storage.put(save),
    (failed) => this.post({ t: "saveStatus", failed }),
  );
  private journalWrite?: { inputs: SurveyInput[]; size: number; last?: SurveyInput; done: Promise<void> };
  private enriching: Promise<void> | null = null;
  private survey: Promise<void> | null = null;
  private regionTask: Promise<void> | null = null;
  private corridorTask:Promise<void>|null=null;
  private lastResourceRegionDay=-1;
  private resourceSurveyRetryAt=Infinity;
  private resourceSurveyRetries=0;
  private resourceSurveySkipped=false;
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
  private graphicsLostAt: number | null = null; // no unseen simulation after the renderer is lost
  private pausedFraction = 0; // how much of the tick in progress had run when the game was paused
  private free = false; // admin: whatever is started finishes at once; session setting
  private firstPersonEnabled = false; // admin: experimental first-person access for this session
  private hiddenAt: number | null = null; // wall time the tab was hidden
  private persistedAt = 0; // wall anchor of the most recently scheduled save

  constructor(
    private storage: Storage,
    private post: (msg: FromWorker) => void,
    private sampler?: TerrainSampler,
    private elevation?: ElevationSampler,
    private biome?: BiomeSampler,
    private woodland?: WoodlandSampler,
    private regionSurvey?: RegionSurvey,
    private upgradeRegion = false,
    private resourceController?:ResourceController,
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
    if(this.resourceController){this.surveyResourceRegion();this.surveyResourceCorridor();return;}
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
        this.journalWrite = undefined;
        if(this.save && (region || inputs.length))await this.persist(this.save, true);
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
  private publishResourceRevision():void{
    if(this.resourceController)this.post({t:"resourceRevision",...this.resourceController.revisions()});
  }

  private surveyResourceRegion():void{
    const c=this.resourceController,view=this.save;
    if(!c||!view||this.regionTask||this.resourceSurveySkipped)return;
    this.resourceSurveyRetryAt=Infinity;
    const session=this.posted;this.lastResourceRegionDay=dayOf(view.sim.gameMinutes);let skipped=false;
    const original=view.sim;
    this.post({t:"regionSurvey",pending:true});
    const skip=new Promise<undefined>(resolve=>{this.skipSurvey=()=>{skipped=true;this.resourceSurveySkipped=true;resolve(undefined);};});
    const task=Promise.race([c.survey(view).catch(()=>undefined),skip]).then(async result=>{
      if(!result||skipped)return;
      while(this.busy&&this.posted===session)await new Promise(r=>setTimeout(r,20));
      const current=this.save;if(!current||this.posted!==session)return;
      // Do not install a corridor surveyed through geometry which the player
      // changed in the meantime. Retry on reload or a later completed road.
      // Population, durability and construction progress can change each tick;
      // only a changed physical footprint invalidates the survey.
      if((current.sim.roads!==original.roads||current.sim.buildings!==original.buildings||current.sim.zones.fields!==original.zones.fields)&&
        JSON.stringify(playerLandMask(current.sim))!==JSON.stringify(playerLandMask(original)))return;
      this.busy=true;
      try{
        this.save=await c.acceptSurvey(current,result);
        this.postSnapshot();this.postLife();this.publishResourceRevision();
      }catch{this.post({t:"saveStatus",failed:true});}
      finally{await this.release();}
    }).finally(()=>{if(this.regionTask===task){this.regionTask=null;this.skipSurvey=null;this.post({t:"regionSurvey",pending:false});
        if(!skipped&&this.posted===session&&needsCanonicalRoadSurvey(this.save?.sim.region)&&this.resourceSurveyRetries<3){
          this.resourceSurveyRetryAt=Date.now()+[15000,60000,180000][this.resourceSurveyRetries++];
        }
      }});
    this.regionTask=task;
  }

  private surveyResourceCorridor():void{
    const c=this.resourceController,view=this.save,session=this.posted;
    if(!c||!view||this.corridorTask||!c.corridorDue(view))return;
    const task=c.probeCorridor(view).then(async result=>{
      while(this.busy&&this.posted===session)await new Promise(r=>setTimeout(r,20));
      if(!this.save||this.posted!==session)return;
      this.busy=true;
      try{this.save=await c.acceptCorridor(this.save,result);this.publishResourceRevision();}
      catch{this.post({t:"saveStatus",failed:true});}
      finally{await this.release();}
    }).catch(()=>{}).finally(()=>{if(this.corridorTask===task)this.corridorTask=null;});
    this.corridorTask=task;
  }

  private async resourceRequest(id:number,request:ResourceRequest):Promise<void>{
    const c=this.resourceController;
    if(!c){this.post({t:"resourceResult",id,ok:false,reason:"V5 unavailable"});return;}
    this.busy=true;
    try{
      if(request?.kind==="found"||request?.kind==="continueArchive"){
        if(this.save||!this.allowFound){this.post({t:"resourceResult",id,ok:true,data:{ok:false,reason:"already-founded"}});return;}
        const r=request.kind==="found"?await c.found(request,city=>this.weatherFor(city,0)):await c.continueArchive(request);
        if(r.view){this.setSave(r.view);this.allowFound=false;this.postLoaded(r.view,false);this.postLife();this.publishResourceRevision();this.surveyRegion();}
        this.post({t:"resourceResult",id,ok:true,data:r.reply});return;
      }
      const before=this.save?.sim,result=await c.request(request,this.save);
      if(result.view){this.save=result.view;this.postSnapshot();if(before)this.refreshLife(before,result.view.sim);this.publishResourceRevision();}
      this.post({t:"resourceResult",id,ok:true,data:result.data});
    }catch(e){this.post({t:"resourceResult",id,ok:false,reason:errorText(e)});}
    finally{await this.release();}
  }

  async idle(): Promise<void> {
    while(this.regionTask)await this.regionTask;
    while (this.enriching || this.survey) await Promise.all([this.enriching, this.survey]);
  }

  async handle(msg: ToWorker): Promise<void> {
    if (msg.t === "graphicsLoss") {
      if (!finite(msg.now) || this.graphicsLostAt !== null) return;
      this.graphicsLostAt = msg.now;
      // Stop subsequent ticks before waiting for a busy load/command, then
      // flush through the existing ordered, authoritative save path.
      return this.handle({ t: "flush" });
    }
    if(this.regionInputs && !this.busy){
      if(msg.t==="skipRegionSurvey"){this.skipSurvey?.();return;}
      if(msg.t==="flush"){if(this.save)await this.persist(this.save, true);return;}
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
        case "resource":return await this.resourceRequest(msg.id,msg.request);
        case "skipRegionSurvey":this.skipSurvey?.();return;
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
          if (this.resourceController || this.save || !this.allowFound || !city || !finite(msg.now) || msg.now <= 0) {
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
            if (msg.starter) save.sim = seedStarterSettlement(save.sim, msg.cultureId ?? "", [city.lng, city.lat]);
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
            : q.type === "regionalInventory"
              ? inspectNeighborInventory(this.save.sim.region?.neighbors.find(n => n.id === q.settlement), q.id)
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
          if (this.save) await this.persist(this.save, true);
          return;
        case "speed":
          if (!validSpeed(msg.speed) || !finite(msg.now) || (this.graphicsLostAt !== null && msg.now >= this.graphicsLostAt)) return;
          if (this.save?.sim.fp?.active && msg.speed !== 1) return;
          this.tickNow(msg.now); // up to now at the old speed; a pause then owes nothing, an unpause starts from now
          this.changeSpeed(msg.speed, msg.now);
          this.postSnapshot(); // carries the new wall-time anchor
          if(this.resourceController&&msg.speed===0&&this.save)await this.persist(this.save,true);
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
          this.journalWrite = undefined;
          this.regionTask = null; this.corridorTask=null; // a survey that finishes while storage is clearing must not recreate the town
          try {
            await this.writes.idle();
            if(this.resourceController)await this.resourceController.reset(msg.confirmed===true);
            else await this.storage.clear();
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
    if(this.resourceController){
      this.allowFound=false;
      const loaded=await this.resourceController.load(now);
      switch(loaded.kind){
        case "missing":case "legacy":
          this.allowFound=true;this.post({t:"resourceLegacy",present:loaded.legacy});this.post({t:"loaded",save:null,migrated:false});return;
        case "invalid":case "future":this.post({t:"loadFailed",reason:"invalid",raw:loaded.raw});return;
        case "loaded":{
          let save={...loaded.view,sim:this.settle(loaded.view.sim)};
          if(save.sim.weather.fire?.depotCalls?.length)save={...save,sim:dispatchBuckets(save.sim)};
          this.setSave(save);this.layRoadHouses();this.postLoaded(this.save!,false);this.postLife();this.publishResourceRevision();
          this.surveyRegion();this.enrich();return;
        }
      }
    }
    this.allowFound = false;
    this.skipSurvey?.(); this.skipSurvey=null; this.regionCheckpoint=null;
    this.regionInputs = null;
    this.journalWrite = undefined;
    this.regionTask = null;
    await this.writes.idle();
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
    // Rebuild only accepted station alarms before the first frame; ordinary legacy orders remain transient.
    if (save.sim.weather.fire?.depotCalls?.length) save = { ...save, sim: dispatchBuckets(save.sim) };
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
    const snap = toSnapshot(save.sim, this.resourceController?.researchContext());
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
    if(this.resourceController)this.save=this.resourceController.geometry(this.save);
    this.postSnapshot();
    this.postLife();
    await this.persist(this.save);
  }

  private setSave(save: SaveV4 | null): void {
    this.save = save;
    this.posted = null;
    this.enriching = null;
    this.survey = null;
    this.skipSurvey?.(); this.skipSurvey=null; this.regionCheckpoint=null;
    this.regionInputs = null;
    this.journalWrite = undefined;
    this.regionTask = null;this.corridorTask=null;this.lastResourceRegionDay=-1;this.resourceSurveyRetryAt=Infinity;this.resourceSurveyRetries=0;this.resourceSurveySkipped=false;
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
    const msg: Extract<FromWorker, { t: "snapshot" }> = { t: "snapshot", sim: snapshotDelta(this.posted, toSnapshot(this.save.sim, this.resourceController?.researchContext())) };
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
  private refreshLife(before: SimState, after: SimState): void {
    const from = this.lifeFrom;
    // Job priorities and trade settings alone don't change the timetable.
    // A reassignment changes the roster and still refreshes the routes.
    if (!from || dayOf(after.gameMinutes) !== from.day || after.incoming !== from.incoming ||
        after.levers.strada !== from.levers.strada || after.levers.toloka !== from.levers.toloka ||
        fieldWorkSig(after) !== from.fieldWorkSig || lifeResidentsChanged(from.residents, after.residents, after.fp) ||
        shelterSitesChanged(from.households, after.households) || lifeLayoutChanged(before, after)) this.postLife();
  }

  private postLife(): void {
    if (!this.save) return;
    try {
      const { incoming, residents, levers, households } = this.save.sim;
      const day = dayOf(this.save.sim.gameMinutes);
      const { trips, rests, traffic, lights } = computeLife(this.save.sim, day);
      this.post({ t: "life", day, trips, rests, traffic, lights });
      this.lifeFrom = { day, fieldWorkSig: fieldWorkSig(this.save.sim), incoming, residents, levers, households };
    } catch (e) {
      this.post({ t: "error", message: errorText(e) });
    }
  }

  // Samples terrain for cells still pending; results are merged and cells regenerated per batch.
  private enrich(): void {
    if (this.enriching || !this.sampler) return;
    const task = this.enrichLoop().finally(() => {
      if (this.enriching !== task) return;
      this.enriching = null;
      if (this.failed.size > 0 && !this.retryTimer) {
        this.retryTimer = setTimeout(() => {
          this.retryTimer = null;
          this.failed.clear();
          this.enrich();
        }, ENRICH_RETRY_MS);
      }
    });
    this.enriching = task;
  }

  private async enrichLoop(): Promise<void> {
    const sampler = this.sampler!;
    try {
      for (;;) {
        const save = this.save;
        if (!save) return;
        // A surveyed dry cell behind a failed front cell can still be shaded
        // "pending". Request only missing samples, or this loop never goes idle.
        const keys = [...new Set([...pendingKeys(save.sim.zones.cells), ...pendingFieldWorkKeys(save.sim)])]
          .filter((k) => !this.failed.has(k) && !save.sim.zones.terrain[k]);
        if (keys.length === 0) return;
        const session = this.posted;
        const city = save.city;
        const frame = makeFrame(city.lat, city.lng);
        let changed = false;
        let pending = 0;
        let started = performance.now();
        for (let n = 0; n < keys.length; n += ENRICH_BATCH) {
          if (this.posted !== session) return;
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
          const count = Object.keys(got).length;
          if (count) {
            // Road edits and load reconcile their own geometry. Sampling only
            // changes ground. Keep the original order of house and shelter claims.
            const zones = surveyedZones(cur.sim.zones, cur.sim.roads, got);
            this.save = { ...cur, sim: { ...cur.sim, zones } };
            this.layRoadHouses();
            this.save = { ...this.save, sim: resettleShelterJobs(this.save.sim) };
            if(this.resourceController)this.save=this.resourceController.geometry(this.save);
            changed = true;
            pending += count;
          }
          const last = n + ENRICH_BATCH >= keys.length;
          const updated = this.save!.sim;
          const moved = shelterSitesChanged(cur.sim.households, updated.households);
          // Rebuild foot shortcuts once and include any new jobs in the final write.
          if (last && changed && Object.values(updated.buildings).some(isWorkplace)) {
            const sim = rebalanceJobs(updated);
            if (sim !== updated) this.save = { ...this.save!, sim };
          }
          const progress = moved || cur.sim.buildings !== updated.buildings ||
            pending >= ENRICH_PUBLISH || performance.now() - started >= ENRICH_PROGRESS_MS;
          if ((last && changed) || (pending && progress)) {
            this.postSnapshot();
            if (moved || last) this.postLife();
            await this.persist(this.save!);
            if (this.posted !== session) return;
            pending = 0;
            started = performance.now();
          }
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
    const pending = new Set<number>();
    for (const c of sim.zones.cells) if (c.block === "pending") pending.add(c.edge);
    for (const r of queued) {
      const edges = r.edges.filter((e) => Object.hasOwn(sim.roads.edges, e));
      if (edges.length === 0) continue;
      if (edges.some((id) => pending.has(id))) {
        keep.push(edges.length === r.edges.length ? r : { ...r, edges });
        continue;
      }
      sim = applyStroke(sim, planStroke(sim, BUILDINGS[r.template], roadSpans(sim.roads, edges), r.only).items).sim;
    }
    if (sim !== save.sim) sim = refreshServices(syncPeople(sim));
    if (sim !== save.sim || keep.length !== queued.length || keep.some((r, i) => r !== queued[i])) {
      this.save = { ...save, sim, roadHouses: keep.length ? keep : undefined };
      if(import.meta.env.DEV&&this.free&&sim!==save.sim&&this.resourceController)this.save=this.resourceController.geometry(this.save,true);
    }
  }

  private async command(id: number, cmd: Cmd): Promise<void> {
    const reject = (reason: string) => this.post({ t: "cmdResult", id, ok: false, reason });
    try {
      if (!this.save) return reject(L("Нет поселения", "No settlement"));
      const sim = this.save.sim;
      if(this.resourceController){
        if(import.meta.env.DEV&&cmd.type==="admin"&&cmd.op?.k==="firstPerson"){
          if(typeof cmd.op.on!=="boolean"||!cmd.op.on&&sim.fp?.active)return reject("Invalid first person setting");
          this.firstPersonEnabled=cmd.op.on;this.post({t:"cmdResult",id,ok:true});return;
        }
        this.busy=true;
        try{
          const previous=this.save,stage=await this.resourceController.legacyCommand(previous,cmd,this.firstPersonEnabled,
            import.meta.env.DEV&&cmd.type==="admin"&&cmd.op?.k==="free"?cmd.op.on:this.free);
          if(!stage.ok)return reject(stage.reason);
          if(import.meta.env.DEV&&cmd.type==="admin"&&cmd.op?.k==="free")this.free=cmd.op.on;
          this.save=stage.view;
          if(import.meta.env.DEV&&(cmd.type==="fpEnter"||cmd.type==="fpExit")&&sim.fp?.active!==this.save.sim.fp?.active){
            const now=Date.now();if(this.save.sim.fp?.active)this.speed=1;
            this.pausedFraction=0;this.save={...this.save,sim:{...this.save.sim,realTime:now}};
          }
          if(stage.view.city!==previous.city)this.post({t:"cityChanged",city:stage.view.city});
          if(stage.result.roads)this.layRoadHouses();
          this.postSnapshot();this.refreshLife(sim,this.save.sim);this.publishResourceRevision();
          if(this.save!==stage.view)await this.persist(this.save,true);
          this.post({t:"cmdResult",id,ok:true,...(stage.result.ids&&{ids:stage.result.ids}),...(stage.result.detail&&{detail:stage.result.detail})});
          this.enrich();return;
        }finally{await this.release();}
      }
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
        await this.finishCommand(id, sim, r.ids, r.detail, cmd.type === "fpMove");
        if(this.upgradeRegion && this.regionSurvey && !this.regionTask && this.save && this.corridorOrder(cmd) && this.waitingFrontier(this.save.sim))this.surveyRegion();
      }
    } catch (e) {
      reject(e instanceof Error ? e.message : String(e));
    }
  }

  // Posts, persists and acknowledges a command that already changed this.save.
  private async finishCommand(id: number, before: SimState, ids?: number[], detail?: string, move = false): Promise<void> {
    if (this.free) this.save = { ...this.save!, sim: finishAll(this.save!.sim) };
    const sim = this.save?.sim;
    if (sim && (sim.roads !== before.roads || sim.buildings !== before.buildings || sim.zones !== before.zones || sim.households !== before.households)) {
      this.save = { ...this.save!, sim: resettleShelterJobs(sim) };
    }
    this.postSnapshot();
    const save = this.save!;
    this.refreshLife(before, save.sim);
    await this.persist(save);
    this.post({ t: "cmdResult", id, ok: true, ...(ids ? { ids } : {}), ...(detail ? { detail } : {}) });
    // Camera motion never adds lots or field-work sites.
    if (!move || save.sim.zones !== before.zones || save.sim.buildings !== before.buildings) this.enrich();
  }

  private persist(save: SaveV4, barrier = false): Promise<void> {
    if(this.resourceController){
      this.persistedAt=Math.max(this.persistedAt,save.sim.realTime);
      return this.resourceController.persist(save).then(()=>this.post({t:"saveStatus",failed:false}),()=>this.post({t:"saveStatus",failed:true}));
    }
    const inputs = this.regionInputs;
    const checkpoint = this.regionCheckpoint;
    if (checkpoint && inputs) {
      // Replay doesn't consume the journal. Only appends and clock-run replacements
      // change it, so replay can await the exact checkpoint already written.
      const last = inputs.at(-1);
      const previous = this.journalWrite;
      if (!barrier && previous?.inputs === inputs && previous.size === inputs.length &&
          previous.last === last && !this.writes.hasFailed) return previous.done;
      const size = inputs.length;
      const done = this.writes.write(() => {
        // The journal only appends or replaces its last clock block. Pin that
        // block as well as the length so a delayed flush sees the exact prefix.
        const prefix = inputs.slice(0, size);
        if (last !== undefined) prefix[size - 1] = last;
        return { ...checkpoint, regionJournal: { anchor: checkpoint.sim.realTime, inputs: prefix } };
      }, barrier);
      this.journalWrite = { inputs, size, last, done };
      return done;
    }
    this.persistedAt = Math.max(this.persistedAt, save.sim.realTime);
    return this.writes.write(save, barrier);
  }

  private pace(now: number): Pace {
    if (this.graphicsLostAt !== null && now >= this.graphicsLostAt) return { speed: 0, offline: false };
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
    if (this.graphicsLostAt !== null && now >= this.graphicsLostAt) return;
    if (this.regionInputs && !this.busy) {
      if(this.replayFrom===this.regionInputs.length && this.replayFrom>0)this.regionInputs.push({t:"clock",now});
      else queueSurveyClock(this.regionInputs,now);
      if(this.save && now-this.persistedAt>=PERSIST_MS){this.persistedAt=now;void this.persist(this.save, true);}
      return;
    }
    this.tickNow(now);
  }

  private tickNow(now: number): void {
    if (!this.save || this.busy || (this.graphicsLostAt !== null && now >= this.graphicsLostAt)) return;
    const pace = this.pace(now);
    // a device that slept owes nothing: the wall time of the gap is dropped
    const cur = now - this.save.sim.realTime > MAX_GAP_MS ? { ...this.save.sim, realTime: now } : this.save.sim;
    const prev = cur.gameMinutes;
    const resource=this.resourceController;
    if(resource){
      // Incomplete data (not land or water) is retried even when paused. Three
      // bounded wall-clock retries per load; after this the usual weekly survey.
      if(!this.regionTask&&Date.now()>=this.resourceSurveyRetryAt)this.surveyResourceRegion();
      // A paused or not-yet-due poll changes only the wall anchor, not every
      // authoritative resource body and its political/warehouse projections.
      if(pace.speed===0||cur.realTime+tickMs(cur.gameMinutes,pace)>now){
        const anchor=pace.speed===0?Math.max(now,cur.realTime):cur.realTime;
        if(anchor!==this.save.sim.realTime)this.save={...this.save,sim:{...cur,realTime:anchor}};
        return;
      }
      try{
        const view=resource.advance({...this.save,sim:cur},now,pace,this.free);
        const sim=kindsChanged(cur.roads,view.sim.roads)?this.settle(view.sim):view.sim;
        this.save={...view,sim};
        if(sim.gameMinutes===prev)return;
        this.postSnapshot();this.refreshLife(cur,sim);this.publishResourceRevision();
        if(dayOf(prev)!==dayOf(sim.gameMinutes)){
          this.surveyResourceCorridor();
          if(dayOf(sim.gameMinutes)-this.lastResourceRegionDay>=7||resource.needsDetailFrontier()){this.resourceSurveyRetries=0;this.surveyResourceRegion();}
        }
        if(resource.consumeCheckpoint()||now-this.persistedAt>=PERSIST_MS){this.persistedAt=now;void this.persist(this.save,true);}
      }catch(e){this.post({t:"error",message:errorText(e)});this.post({t:"saveStatus",failed:true});this.speed=0;}
      return;
    }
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
    this.refreshLife(cur, sim);
    // A built street opens a new physical frontier. Do not fetch every poll, or repeatedly
    // retry failed tiles in a loop. Outstanding surveys use the same ordered input journal.
    if(this.upgradeRegion && this.regionSurvey && !this.regionTask && ((dayOf(prev)!==dayOf(sim.gameMinutes)&&this.waitingFrontier(sim)) || sim.region?.neighbors.some(n=>{
      const before=cur.region?.neighbors.find(p=>p.id===n.id)?.local;
      return n.local && before && n.local.roads!==before.roads && finishedStreets(n.local)>finishedStreets(before) && needsStreetSurvey(n);
    })))this.surveyRegion();
    // Keep scheduled recovery points even during a backlog of commands.
    if (now - this.persistedAt >= PERSIST_MS) {
      this.persistedAt = now;
      void this.persist(this.save, true);
    }
  }
}

const validSpeed = (v: unknown): v is Speed => v === 0 || v === 1 || v === 2 || v === 4;
