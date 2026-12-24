import {readCaravans,readCaravanLog} from "./caravanTypes";
import { parseSave } from "./save";
import { emptyGrowth, seedOf } from "./growth";
import { MIN_DURABILITY } from "./buildings";
import { FIRE_DEPOT_RADIUS, validFireDepotRadius } from "./fireDepotRadius";
import { SERVICE } from "./services";
import { dayOf, DAY_MIN, YEAR_MIN, YEAR_SCALE } from "./time";
import { emptyRoads } from "./roads";
import { emptyZones } from "./zones";
import { isNum, isPoint, isRecord, nonNegInt, parseCity } from "./saveChecks";
import { FORMS } from "./government";
import { MAX_BARTERS, REGION_LAT_LIMIT, REGION_LIMIT, type Neighbor, type Region, type RegionalLink, type RegionOrigin } from "./region";
import { SPECIALTIES, startNeighborEconomy } from "./neighborEconomy";
import { byGood, STOCK_KEYS } from "./goods";
import type { Building, FieldPatch, SaveV4, SimState, TemporaryShelter } from "./types";
import { HUNT_PHASES, type HuntingPost, type HuntOuting } from "./hunting";
import { animalHealth, type CombatEncounters } from "./wildlifeCombat";
import type { WildAnimal } from "./wildlife";
import type { WildlifeLoot } from "./wildlifeFight";
import { ANIMALS, type AnimalKind } from "../world/wildlifeCatalog";
import { BIOMES, type BiomeKey } from "../world/biomeCatalog";
import { FRONTS, frontIntensity, type FrontKind, type WeatherFront } from "./phenomena";
import { restoreWildland, WILD_SIDE, type Wildland } from "./wildland";

// Legacy v4 households have no site: the worker finds a shelter spot on load or after surveying.
export function savedShelter(raw: unknown): TemporaryShelter | undefined {
  if (!isRecord(raw) || !isNum(raw.x) || !isNum(raw.y) || !isNum(raw.angle)) return;
  if (Math.max(Math.abs(raw.x), Math.abs(raw.y)) > 1e6 || Math.abs(raw.angle) > Math.PI * 2) return;
  if (raw.kind !== "tent" && raw.kind !== "leanTo") return;
  return { x: raw.x, y: raw.y, angle: raw.angle, kind: raw.kind };
}

// v4 additive migration: depots without a valid saved radius use the default.
export function savedFireDepotRadius(raw: unknown): number {
  return validFireDepotRadius(raw) ? raw : FIRE_DEPOT_RADIUS.default;
}

// Legacy buildings have full durability. Reject values inconsistent with the
// saved construction state so malformed damage cannot disable a working site.
export function savedDurability(raw: unknown, b: Building): number | undefined {
  if (!isNum(raw) || raw < 0 || raw >= 100) return;
  if (b.state === "active" && raw >= MIN_DURABILITY) return raw;
  if (b.state === "building" && b.done > 0 && raw < MIN_DURABILITY) return raw;
}

// Old towns and malformed surveys are sampled in the background. Derive the seed index
// from the checked coverage so a corrupted candidate can never point outside the woods.
export function savedWildland(raw: unknown): Wildland | undefined {
  return isRecord(raw) ? restoreWildland(raw.cover, raw.open, raw.barren) : undefined;
}

// A legacy town starts without active incidents. Never replay a front for earlier game time.
export function savedFront(v: unknown, minute: number): WeatherFront | undefined {
  if (!isRecord(v) || typeof v.kind !== "string" || !Object.hasOwn(FRONTS, v.kind)) return;
  const { duration } = FRONTS[v.kind as FrontKind];
  const { start, peakStart, peakEnd, end, direction, strength, dry } = v;
  if (!isNum(start) || !isNum(peakStart) || !isNum(peakEnd) || !isNum(end) || !isNum(direction) || !isNum(strength)) return;
  if (!(0 <= start && start <= minute && minute < end && start < peakStart && peakStart < peakEnd && peakEnd < end && end - start <= Math.max(DAY_MIN, duration.approach + duration.peak[1] + duration.clearing))) return;
  if (strength <= 0 || strength > 1 || direction < 0 || direction > Math.PI * 2 || typeof dry !== "boolean") return;
  const front = { kind: v.kind as FrontKind, start, peakStart, peakEnd, end, direction, strength, dry, intensity: 0 };
  front.intensity = frontIntensity(front, minute);
  return front;
}

// Pre-biome v4 weather sites have no key. The handler resolves it on load without replaying past weather.
export function savedBiome(value: unknown): BiomeKey | undefined {
  return BIOMES.find((biome) => biome.key === value)?.key;
}

// v4 additive migration: pre-inventory towns have empty pockets; no communal stock is minted or redistributed.
export { restoreInventory as savedPersonalInventory } from "./residentInventory";
import { restoreInventory } from "./residentInventory";
// Before the region survey, saves have no neighbors. The worker surveys once after loading such a town.
export function savedRegion(raw: unknown, city?: RegionOrigin, onBadInventory?:()=>void): Region | undefined {
  if (!isRecord(raw) || !Array.isArray(raw.neighbors) || raw.neighbors.length > REGION_LIMIT) return;
  const ids = new Set<string>();
  const coords = new Set<string>();
  const neighbors: Neighbor[] = [];
  for (const n of raw.neighbors) {
    if (!isRecord(n)) continue;
    const { id, name, lng, lat, population, form } = n;
    if (typeof id !== "string" || !/^[a-z0-9][a-z0-9-]{0,47}$/.test(id) || ids.has(id)) continue;
    if (!Array.isArray(name) || name.length !== 2 || ![name[0], name[1]].every((v) => typeof v === "string" && v.trim().length > 0 && v.length <= 64)) continue;
    if (!isNum(lng) || lng < -180 || lng >= 180 || !isNum(lat) || Math.abs(lat) >= REGION_LAT_LIMIT) continue;
    if (!isNum(population) || !nonNegInt(population) || population > 1e6 || !FORMS.some((v) => v === form)) continue;
    const point = `${lng},${lat}`;
    if (coords.has(point)) continue;
    ids.add(id);
    coords.add(point);
    const neighbor: Neighbor = { id, name: [name[0], name[1]], lng, lat, population, form: form as Neighbor["form"], ...(n.mapped === true && { mapped: true }) };
    const e = isRecord(n.economy) ? n.economy : null;
    const order = SPECIALTIES[neighbors.length % SPECIALTIES.length];
    const specialty = SPECIALTIES.find((sp) => sp === e?.specialty) ?? order;
    const stock = isRecord(e?.stock) ? e.stock : null;
    neighbor.economy = { specialty, stock: stock ? byGood((_, g) => {
      const units = stock[g];
      return isNum(units) && units >= 0 && units <= 1e9 ? units : 0;
    }) : startNeighborEconomy(neighbor, specialty).stock };
    if(n.surveyedExpansion===true)neighbor.surveyedExpansion=true;
    if(n.surveyedLocal===true)neighbor.surveyedLocal=true;
    if(isRecord(n.local)){
      const local={...n.local};delete local.region;
      const parsed=parseSave({version:4,city:{name:name[0].trim().slice(0,40),lat,lng,foundedAt:1},sim:local},Math.max(1,Number(local.realTime)||1));
      if(parsed){neighbor.local=parsed.sim;neighbor.population=Object.keys(parsed.sim.residents).length;neighbor.economy.stock=parsed.sim.stock;} else {if(local.inventory!==undefined)onBadInventory?.();delete neighbor.surveyedLocal;}
    }
    if(!neighbor.local && n.ordinalInventory!==undefined){
      const inv=restoreInventory(n.ordinalInventory,id=>id<=neighbor.population);
      if(inv===null)onBadInventory?.();else if(inv)neighbor.ordinalInventory=inv;
    }
    if(neighbor.local && nonNegInt(n.surveyedStreets) && Number(n.surveyedStreets)<=1000)neighbor.surveyedStreets=Number(n.surveyedStreets);
    const search=n.frontierSearch;
    if(neighbor.local && isRecord(search) && nonNegInt(search.next) && Number(search.next)<=8192 && nonNegInt(search.day) && Array.isArray(search.gates) && search.gates.length<=24576 && search.gates.every(v=>Number.isSafeInteger(v)&&v>=0))
      neighbor.frontierSearch={next:Number(search.next),day:Number(search.day),gates:[...new Set<number>(search.gates)]};
    if(neighbor.local && isRecord(n.expansion)){
      const readStreet=(raw:unknown)=>{
        if(!isRecord(raw))return;
        const {from,to,labor}=raw;
        if(isPoint(from)&&isPoint(to)&&[...from,...to].every(v=>Math.abs(v)<2000)&&Math.abs(Math.hypot(from[0]-to[0],from[1]-to[1])-96)<.01&&isNum(labor)&&labor>0&&labor<=10000)
          return {from,to,labor};
      };
      const main=readStreet(n.expansion);
      if(main){
        const alternatives=Array.isArray(n.expansion.alternatives)?n.expansion.alternatives.slice(0,6).flatMap(a=>readStreet(a)??[]):[];
        neighbor.expansion={...main,...(alternatives.length&&{alternatives})};
      }
    }
    neighbors.push(neighbor);
  }
  if (!neighbors.length && raw.neighbors.length) return;
  const origin: Region["origin"] = city ? [city.lng, city.lat] : isPoint(raw.origin) && Math.abs(raw.origin[0]) <= 180 && Math.abs(raw.origin[1]) <= 90 ? raw.origin : undefined;
  const links = savedRegionalLinks(raw.links, ids);
  const barter = savedBarter(raw.barter,ids);
  const caravans=readCaravans(raw.caravans),caravanLog=readCaravanLog(raw.caravanLog);
  const received=Array.isArray(raw.received) ? raw.received.slice(0,128).flatMap(v=>{
    if(!isRecord(v)||typeof v.partnerId!=='string'||!ids.has(v.partnerId))return [];
    const give=STOCK_KEYS.find(k=>k===v.give),get=STOCK_KEYS.find(k=>k===v.get);
    return give&&get&&give!==get&&isNum(v.gave)&&v.gave>0&&v.gave<=1e9&&isNum(v.got)&&v.got>0&&v.got<=1e9?[{partnerId:v.partnerId,give,get,gave:v.gave,got:v.got}]:[];
  }):undefined;
  return { neighbors, ...(received?.length&&{received}), ...(caravans&&{caravans}), ...(caravanLog&&{caravanLog}), ...(barter && {barter}), ...(raw.networkVersion===2 && {networkVersion:2}), ...(neighbors.length && origin && { origin }), ...(links && { links }) };
}

// Receipts describe an already completed swap. Loading validates the display record but never reapplies it.
function savedBarter(raw:unknown,ids:Set<string>):Region["barter"] {
  if (!isRecord(raw) || !isNum(raw.day) || !nonNegInt(raw.day) || !Array.isArray(raw.receipts) || raw.receipts.length>MAX_BARTERS) return;
  const receipts:NonNullable<Region["barter"]>["receipts"]=[];
  for(const r of raw.receipts){
    if (!isRecord(r) || typeof r.from!=="string" || typeof r.to!=="string" || !ids.has(r.from) || !ids.has(r.to) || r.from===r.to) continue;
    const give=STOCK_KEYS.find(k=>k===r.give), get=STOCK_KEYS.find(k=>k===r.get);
    if (!give || !get || give===get || !isNum(r.gave) || !isNum(r.got) || !isNum(r.metres) ||
        r.gave<=0 || r.got<=0 || r.metres<=0 || r.gave>1e9 || r.got>1e9 || r.metres>1e8) continue;
    receipts.push({from:r.from,to:r.to,give,get,gave:r.gave,got:r.got,metres:r.metres});
  }
  return {day:raw.day,receipts};
}

function savedRegionalLinks(raw: unknown, sites: Set<string>): RegionalLink[] | undefined {
  if (!Array.isArray(raw)) return;
  const links: RegionalLink[] = [];
  const pairs = new Set<string>();
  for (const link of raw.slice(0, REGION_LIMIT)) {
    if (!isRecord(link) || typeof link.from !== "string" || typeof link.to !== "string" || link.from === link.to || !sites.has(link.from) || !sites.has(link.to)) continue;
    if ((link.level !== "path" && link.level !== "dirt" && link.level !== "stone") || !Array.isArray(link.sections) || !link.sections.length || link.sections.length > 512) continue;
    const pair = [link.from, link.to].sort().join(":");
    if (pairs.has(pair)) continue;
    const sections: RegionalLink["sections"] = [];
    for (const s of link.sections) {
      if (!isRecord(s) || typeof s.bridge !== "boolean" || !Array.isArray(s.points) || s.points.length < 2 || s.points.length > 1024) break;
      const points: [number, number][] = [];
      for (const p of s.points) {
        if (!isPoint(p) || Math.abs(p[0]) > 180 || Math.abs(p[1]) >= REGION_LAT_LIMIT) break;
        points.push([p[0], p[1]]);
      }
      if (points.length !== s.points.length) break;
      sections.push({ bridge: s.bridge, points });
    }
    if (link.sections.length !== sections.length) continue;
    const generated = link.source === "generated";
    // Never resurrect disconnected generated pieces as an operational route. Legacy reads are unchanged.
    if (generated && sections.some((s, i) => {
      if (!i) return false;
      const p = sections[i-1].points.at(-1)!, q = s.points[0];
      return Math.abs(p[1]-q[1]) > 1e-8 || Math.abs((p[0]-q[0])-360*Math.round((p[0]-q[0])/360)) > 1e-8;
    })) continue;
    pairs.add(pair);
    links.push({ from: link.from, to: link.to, level: link.level, sections, ...(generated && {source: "generated" as const}) });
  }
  return links;
}

// The save format's history, one migration per change. A save must load in any later version, not only the next one
// (a portal under moderation lags behind the others): the version dispatch is in parseSave (save.ts).
//
// - v1, v2 — old localStorage saves: the city is kept, the village starts fresh (`migrateLegacy`).
// - v3 — a 360-day year: `born` is rescaled so every resident keeps their age in years, school days scale with the
//   year (`fromV3`).
// - v4 — the current format. Older shapes inside it ("saves from before goods groups", "before house levels", ...)
//   are read with their fallbacks by the parsers of save.ts, never rejected: a broken entry is dropped, not the save.
//   The article parser treats photo lookups from before photoCatalogVersion as pending while preserving the gallery.

// v3 had a 360-day year. Game time and every timestamp stay as they are (the date is re-read in the
// new calendar); `born` is rescaled so each resident keeps their age in years, school days scale with the year.
const YEAR_MIN_V3 = 360 * 1440;
export function fromV3(v: Record<string, unknown>): Record<string, unknown> {
  const sim = v.sim;
  if (!isRecord(sim) || !isNum(sim.gameMinutes) || !isRecord(sim.residents)) return { ...v, version: 4 };
  const now = sim.gameMinutes;
  const residents: Record<string, unknown> = {};
  for (const [k, r] of Object.entries(sim.residents)) {
    if (!isRecord(r) || !isNum(r.born)) {
      residents[k] = r;
      continue;
    }
    // v3 kept school days (of a 360-day year); the literacy progress is a share of the child's school time now.
    const school = isNum(r.school) ? Math.min(100, (r.school * YEAR_SCALE * 100) / SERVICE.childLiteracyDays) : r.school;
    residents[k] = { ...r, born: now - (now - r.born) * (YEAR_MIN / YEAR_MIN_V3), school };
  }
  return { ...v, version: 4, sim: { ...sim, residents } };
}

// Old localStorage saves (v1, v2): keep the city, start a fresh village.
export function migrateLegacy(raw: string, now: number): SaveV4 | null {
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof v !== "object" || v === null) return null;
  const o = v as Record<string, unknown>;
  if (o.version !== 1 && o.version !== 2) return null;
  const city = parseCity(o.city);
  if (!city) return null;
  return { version: 4, city, sim: { realTime: now, gameMinutes: 0, roads: emptyRoads(), zones: emptyZones(), ...emptyGrowth(seedOf(city.foundedAt)) } };
}

// Saves from before goods groups trade "wares": they trade clothing now.
export function oldTrade(v: unknown): unknown {
  if (!isRecord(v)) return v;
  const fix = (g: unknown) => (g === "wares" ? "clothes" : g);
  return { ...v, give: fix(v.give), get: fix(v.get) };
}

// Saves from before universal fieldWork kept `sim.forestry` as ForestryPatch[] (`phase: "felled" | "growing"`, `growth`).
export function migrateLegacyForestry(v: unknown): FieldPatch[] {
  if (!Array.isArray(v)) return [];
  const out: FieldPatch[] = [];
  const seen = new Set<number>();
  for (const p of v) {
    if (!isRecord(p) || !Number.isInteger(p.id) || (p.id as number) < 1 || seen.has(p.id as number)) continue;
    if (!Number.isInteger(p.buildingId) || (p.buildingId as number) < 1) continue;
    if (!isNum(p.x) || !isNum(p.y) || Math.abs(p.x) >= 1e6 || Math.abs(p.y) >= 1e6) continue;
    if (!isNum(p.r) || p.r <= 0 || p.r > 50) continue;
    if (p.phase !== "felled" && p.phase !== "growing") continue;
    if (!isNum(p.growth) || p.growth < 0 || p.growth >= 1) continue;
    if (!isNum(p.at)) continue;
    seen.add(p.id as number);
    out.push({
      id: p.id as number,
      kind: "forestry",
      buildingId: p.buildingId as number,
      x: p.x,
      y: p.y,
      r: p.r,
      phase: p.phase === "felled" ? "depleted" : "recovering",
      progress: p.phase === "felled" ? 0 : Math.max(0.05, p.growth),
      at: p.at,
    });
  }
  return out;
}

// Saves from before universal fieldWork kept `prod.forestry[id] = { fell, plant }`.
export function migrateLegacyForestryAcc(v: unknown): Record<number, { extract: number; tend: number }> {
  if (!isRecord(v)) return {};
  const out: Record<number, { extract: number; tend: number }> = {};
  for (const [k, raw] of Object.entries(v)) {
    const id = Number(k);
    if (!Number.isInteger(id) || id < 1 || !isRecord(raw)) continue;
    if (!isNum(raw.fell) || !isNum(raw.plant) || raw.fell < 0 || raw.plant < 0) continue;
    out[id] = { extract: raw.fell, tend: raw.plant };
  }
  return out;
}

export function migrateFavorKind(kind: unknown): unknown {
  return kind === "replant" ? "tend" : kind;
}

export function migrateFavors(rawFp: Record<string, unknown>): unknown[] {
  if (Array.isArray(rawFp.favors)) return rawFp.favors;
  if (isRecord(rawFp.activeFavor)) return [rawFp.activeFavor];
  return [];
}


// Older saves simply have no harvested plants.
export function savedForageUntil(raw: unknown, minutes: number): Record<number, number> | undefined {
  if (!isRecord(raw)) return;
  const today = dayOf(minutes);
  const out: Record<number, number> = {};
  for (const [k, until] of Object.entries(raw)) {
    const id = Number(k);
    if (String(id) === k && Number.isInteger(id) && id >= 0 && id < WILD_SIDE ** 2 && isNum(until) && Number.isInteger(until) && until > today && until <= today + 4) out[id] = until;
  }
  return Object.keys(out).length ? out : undefined;
}

export function savedWildlifeTaken(raw: unknown, now: number): SimState["wildlifeTaken"] {
  if (!isRecord(raw)) return;
  const out: NonNullable<SimState["wildlifeTaken"]> = {};
  for (let id = 1; id <= 64; id++) {
    const until = raw[id];
    if (isNum(until) && until > now && until <= now + 4 * DAY_MIN) out[id] = until;
  }
  return Object.keys(out).length ? out : undefined;
}

export function savedHunting(raw: unknown, s: Pick<SimState, "buildings" | "residents">, now: number): SimState["hunting"] {
  if (!isRecord(raw)) return;
  const out: Record<number, HuntingPost> = {};
  for (const [k, post] of Object.entries(raw)) {
    const id = Number(k);
    if (!nonNegInt(id) || !s.buildings[id] || !isRecord(post) || !isNum(post.effort)) continue;
    const o = post.outing;
    const retry = isNum(post.retry) && post.retry > now && post.retry <= now + DAY_MIN ? post.retry : undefined;
    out[id] = { effort: Math.max(-100, Math.min(38, post.effort)), ...(retry !== undefined && { retry }) };
    if (!isRecord(o) || !nonNegInt(o.hunter) || s.residents[o.hunter]?.job !== id || !nonNegInt(o.prey) || o.prey < 1 || o.prey > 64
      || typeof o.kind !== "string" || !Object.hasOwn(ANIMALS, o.kind) || !HUNT_PHASES.includes(o.phase as HuntOuting["phase"])
      || !isNum(o.x) || !isNum(o.y) || Math.max(Math.abs(o.x), Math.abs(o.y)) > 2000 || !isNum(o.heading)
      || !isNum(o.until) || o.until < now - DAY_MIN || o.until > now + DAY_MIN) continue;
    const kind = o.kind as AnimalKind;
    const carry = o.phase === "carry";
    if (carry && (!isNum(o.cargo) || o.cargo <= 0 || o.cargo > ANIMALS[kind].kg || !isPoint(o.drop) || o.drop.some(v => Math.abs(v) > 2000))) continue;
    out[id].outing = { hunter: o.hunter, prey: o.prey, phase: o.phase as HuntOuting["phase"], kind, x: o.x, y: o.y,
      heading: o.heading, until: o.until, ...(carry && { cargo: o.cargo as number, drop: o.drop as [number, number] }) };
  }
  return Object.keys(out).length ? out : undefined;
}

export function savedWildlifeCombat(
  raw: Record<string, unknown>, s: Pick<SimState, "residents">, live: readonly WildAnimal[] | undefined, now: number,
): Pick<SimState, "wildlifeLoot" | "wildlifeHealth" | "combatAnimals" | "wildlifePlayerStrike"> {
  const combatAnimals: CombatEncounters = {};
  const wildlifeHealth: Record<number, number> = {};
  const wildlifeLoot: Record<number, WildlifeLoot> = {};
  const alive = new Set(live?.map(a => a.id));
  const encounter = raw.combatAnimals;
  if (isRecord(encounter)) for (const a of live ?? []) {
    const row = encounter[a.id];
    if (!isRecord(row) || !isNum(row.hp) || row.hp <= 0 || !isNum(row.cooldown) || row.cooldown < 0 || row.cooldown > 100) continue;
    const phase = row.phase;
    if (phase !== "charge" && phase !== "attack" && phase !== "flee" && phase !== "cooldown") continue;
    const target = nonNegInt(row.target) && s.residents[row.target] ? row.target : undefined;
    combatAnimals[a.id] = { hp: Math.min(animalHealth(a.kind), row.hp), phase, cooldown: row.cooldown, ...(target !== undefined && { target }) };
  }
  const health = raw.wildlifeHealth;
  if (isRecord(health)) for (const [k,v] of Object.entries(health)) {
    const id = Number(k);
    if (nonNegInt(id) && s.residents[id] && isNum(v) && v > 0 && v < 100) wildlifeHealth[id] = v;
  }
  const loot = raw.wildlifeLoot;
  if (isRecord(loot)) for (let id = 1; id <= 64; id++) {
    const a = loot[id];
    if (alive.has(id) || !isRecord(a) || typeof a.kind !== "string" || !Object.hasOwn(ANIMALS,a.kind)
      || !isNum(a.x) || !isNum(a.y) || Math.max(Math.abs(a.x),Math.abs(a.y)) > 768 || !isNum(a.heading)
      || !isNum(a.kg) || a.kg <= 0 || !isNum(a.until) || a.until <= now || a.until > now + DAY_MIN) continue;
    const kind = a.kind as AnimalKind;
    wildlifeLoot[id] = { id, kind, x: a.x, y: a.y, heading: a.heading, kg: Math.min(a.kg, ANIMALS[kind].kg), until: a.until };
  }
  const hit = raw.wildlifePlayerStrike;
  return {
    ...(Object.keys(combatAnimals).length > 0 && { combatAnimals }),
    ...(Object.keys(wildlifeHealth).length > 0 && { wildlifeHealth }),
    ...(Object.keys(wildlifeLoot).length > 0 && { wildlifeLoot }),
    ...(isRecord(hit) && nonNegInt(hit.id) && s.residents[hit.id] && isNum(hit.ready) && hit.ready > now && hit.ready <= now + 10
      && { wildlifePlayerStrike: { id: hit.id, ready: hit.ready } }),
  };
}
