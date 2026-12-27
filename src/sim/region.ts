import type {Caravan,CaravanEvent} from "./caravanTypes";
import type { Form } from "./government";
import { nextRandom } from "./rng";
import { SPECIALTIES, startNeighborEconomy, type NeighborEconomy } from "./neighborEconomy";
import type { City, SimState } from "./types";

export interface NeighborStreet {
  from: [number,number];
  to: [number,number];
  labor: number; // cost calculated from surveyed terrain and real road rules
}

export interface NeighborExpansion extends NeighborStreet {
  alternatives?: NeighborStreet[]; // verified alternatives from the same road-graph survey
}

export interface NeighborSceneLife {
  day: number;
  trips: import("../map/life").Trip[];
  rests: import("../map/life").Rest[];
  lights: import("../map/life").Light[];
}

export interface Neighbor {
  ordinalInventory?: import("./residentInventory").Inventory; // aggregate towns only; not a roster
  id: string;
  name: [ru: string, en: string];
  lng: number;
  lat: number;
  population: number;
  form: Form;
  cultureId?: string;
  eraId?: import("./epochDefs").EraId;
  economy?: NeighborEconomy;
  expansion?: NeighborExpansion; // optional pre-surveyed continuation, not a road yet
  surveyedTerrain?: SimState["zones"]["terrain"]; // transient worker survey delta for a localRef town's next street frontier
  local?: SimState; // authoritative local city; never contains its own region
  scene?: {
    marketApproach?: number|null;
    buildings: SimState["buildings"];
    roads: SimState["roads"];
    techs: string[];
    activeTech: string|null;
    shelters?: (import("./types").TemporaryShelter & { id: number })[];
    life?: NeighborSceneLife;
  };
  frontierSearch?: { next:number; day:number; gates:number[] }; // bounded negative search; node id x 3 + blocked heading
  surveyedStreets?: number; // count of completed local roads at last complete frontier survey
  surveyedExpansion?: true; // final terrain verdict; missing data is retried on load
  surveyedLocal?: true; // attempted verified placement, even when no valid site exists
  mapped?: true; // the real place's OpenStreetMap name and coordinates
}

export interface RegionalLink {
  source?: "generated"; // positively surveyed new alignment; absent on legacy/mapped ways
  from: string;
  to: string;
  level: "path" | "dirt" | "stone";
  sections: { bridge: boolean; points: [lng: number, lat: number][] }[];
}

export interface BarterReceipt {
  from: string;
  to: string;
  give: keyof SimState["stock"];
  get: keyof SimState["stock"];
  gave: number;
  got: number;
  metres: number;
}
export const MAX_BARTERS = 64;
export interface RegionalBarter {
  day: number;
  receipts: BarterReceipt[];
}

export type WorldSceneMarker=Pick<Neighbor,"id"|"name"|"lng"|"lat"|"population">&{cultureId:string;eraId:import("./epochDefs").EraId;mode:"aggregate"|"localRef"};
export interface Region {
  communities?: readonly string[]; // transient worker survey: newly verified independent candidate IDs
  worldScenes?: readonly WorldSceneMarker[]; // transient global visual projection, never local simulation
  resourceCaravans?:readonly import("./resourceMarketRuntime").ResourceCaravan[]; // V5 transient view only
  caravans?:Caravan[];
  caravanLog?:CaravanEvent[];
  received?:import('./trade').TradeSwap[]; // pending player delivery totals for the next daily market report
  barter?: RegionalBarter; // most recent daily clearing; older saves start without a report
  neighbors: Neighbor[];
  links?: RegionalLink[]; // existing intersettlement routes; finished local feeder roads can join them
  removedLinks?: string[]; // canonical keys of regional road chunks/bridges demolished by the player
  networkVersion?: 2; // surveyed junction-preserving geometry
  homeAccess?: [lng:number,lat:number]; // V5 surveyed mapped road entrance, not a free feeder
  homeTerminal?: string; // V5 only, actual charter ID. No equivalent second town in neighbors.
  origin?: [lng: number, lat: number]; // player city's geographic anchor for the local road graph
}

export type RegionOrigin = Pick<City, "lng" | "lat" | "foundedAt">;
export type RegionSurvey = (origin: RegionOrigin, existing?: Region, gameMinutes?: number, home?: SimState) => Promise<Region>;

export const REGION_LIMIT = 64;
export const REGION_LAT_LIMIT = 85;
const EARTH_KM = 6371;
const RAD = Math.PI / 180;
const NEIGHBORS = [
  { name: ["Берёзовый Лог", "Birch Hollow"], form: "monarchy", population: 28 },
  { name: ["Старый Перевоз", "Old Crossing"], form: "republic", population: 90 },
  { name: ["Вольные Холмы", "Free Hills"], form: "republic", population: 180 },
] satisfies Pick<Neighbor, "name" | "form" | "population">[];

function destination(lng: number, lat: number, heading: number, km: number): [lng: number, lat: number] {
  const phi = lat * RAD;
  const arc = km / EARTH_KM;
  const sin = Math.sin(phi) * Math.cos(arc) + Math.cos(phi) * Math.sin(arc) * Math.cos(heading);
  const outLat = Math.asin(Math.max(-1, Math.min(1, sin)));
  const outLng = lng + Math.atan2(Math.sin(heading) * Math.sin(arc) * Math.cos(phi), Math.cos(arc) - Math.sin(phi) * Math.sin(outLat)) / RAD;
  return [((outLng + 540) % 360) - 180, outLat / RAD];
}

// Regional identity uses its own seed and geographic coordinates, not the home city's frame or simulation RNG.
export async function makeRegion(origin: RegionOrigin, isLand: (lng: number, lat: number) => boolean | Promise<boolean>): Promise<Region> {
  const [offset] = nextRandom((Math.floor(origin.foundedAt) ^ 0x72656769) >>> 0);
  // Probe nearest first, with just enough concurrent samples to fill the remaining slots.
  // Data loss among these candidates is not water: reject rather than save an inaccurate region.
  const distances = [8, 10, 12, 14, 17, 20, 23, 26, 29];
  const neighbors: Neighbor[] = [];
  for (let first = 0; first < distances.length && neighbors.length < NEIGHBORS.length;) {
    const sites = distances.slice(first, first + NEIGHBORS.length - neighbors.length)
      .map((km, j) => destination(origin.lng, origin.lat, offset * Math.PI * 2 + (first + j) * 2.4, km));
    const usable = await Promise.all(sites.map(async ([lng, lat]) => Math.abs(lat) < REGION_LAT_LIMIT && isLand(lng, lat)));
    for (const [j, [lng, lat]] of sites.entries()) {
      if (!usable[j]) continue;
      const profile = NEIGHBORS[neighbors.length];
      const neighbor: Neighbor = { ...profile, name: [...profile.name], id: `neighbor-${first + j + 1}`, lng, lat };
      neighbor.economy = startNeighborEconomy(neighbor, SPECIALTIES[neighbors.length]);
      neighbors.push(neighbor);
    }
    first += sites.length;
  }
  return { neighbors, ...(neighbors.length > 0 && { origin: [origin.lng, origin.lat] }) };
}
