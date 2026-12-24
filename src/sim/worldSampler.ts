import { promoteOrdinalInventory } from "./neighborInventory";
import { seedOf } from "./growth";
import { startWeather } from "./weather";
import { forestGrid, landAt } from "../world/landcover";
import { biomeAtLocation } from "../world/biomeMap";
import { terrainAt } from "../world/terrain";
import { blockedPlayerCorridor, playerBuildPolicy, playerLandMask } from "./neighborCollision";
import { finishedStreets, needsStreetSurvey, surveyStreets } from "./neighborDistrict";
import { BUILDINGS } from "./buildings";
import { buildNeighborLocal, neighborSite } from "./neighborLocal";
import { makeRegion, type RegionSurvey } from "./region";
import { fillRegionalGaps } from "./regionTerrainLinks";
import { selectPlaces, surveyMappedCandidates } from "./regionNetwork";
import { knownSettlementLand, surveyMapRegion } from "../world/regionalTiles";
import { makeFrame } from "../world/frame";
import { neighborMapAt } from "../world/neighborMap";
import type { ElevationSampler, TerrainSampler, WoodlandSampler } from "./handler";
import { makeWildland, WILD_SIDE, WILD_STEP } from "./wildland";

export const worldWoodland: WoodlandSampler = async (frame) => makeWildland(await forestGrid(frame, WILD_SIDE, WILD_STEP, true), true);

// Real terrain lookup for the worker: land type and slope at a local point.
export const worldSampler: TerrainSampler = async (frame, x, y) => {
  const [lng, lat] = frame.toLngLat(x, y);
  const [land, t] = await Promise.all([landAt(lng, lat), terrainAt(lng, lat)]);
  return { land, slope: t.slope };
};

export const worldElevation: ElevationSampler = async (lng, lat) => (await terrainAt(lng, lat)).elevation;
export const worldBiome = async (lng: number, lat: number) => (await biomeAtLocation(lng, lat)).key;

export const worldRegion: RegionSurvey = async (origin, existing, gameMinutes=0, home) => {
  let mask:ReturnType<typeof playerLandMask>|undefined;
  const roadDem=new Map<string,Promise<Float32Array>>();
  const land = async (lng: number, lat: number, fallback = false): Promise<boolean> => {
    const [valid, terrain] = await Promise.all([knownSettlementLand(lng, lat), terrainAt(lng, lat, roadDem)]);
    // A verified mapped community can be below sea level; an invented point must not fall offshore.
    return valid && !terrain.incomplete && (!fallback || terrain.elevation > 1) && terrain.slope <= 25;
  };
  let neighbors=existing?.neighbors.slice()??[],links=existing?.links,replace=false;
  // Renew only local frontier samples when existing regional geography is already complete.
  if(!(existing?.networkVersion===2 && links!==undefined && neighbors.every(n=>n.local||n.surveyedLocal))){
  const map = await surveyMapRegion(origin);
  neighbors = await selectPlaces(origin, map.places, existing?.neighbors ?? [], land);
  if (neighbors.length < 3) {
    const fallback = await makeRegion(origin, (lng, lat) => land(lng, lat, true)).catch(() => undefined);
    const frame = makeFrame(origin.lat, origin.lng);
    for (const n of fallback?.neighbors ?? []) {
      if (neighbors.length >= 3) break;
      const [x, y] = frame.toLocal(n.lng, n.lat);
      if (neighbors.some((p) => {
        const [px, py] = frame.toLocal(p.lng, p.lat);
        return p.id === n.id || Math.hypot(px - x, py - y) < 5_000;
      })) continue;
      neighbors.push(n);
    }
  }
  if (!neighbors.length && !map.complete) throw new Error("Regional tiles unavailable");
  const frame = makeFrame(origin.lat, origin.lng);
  const {mapped,retry,budgetMs}=await surveyMappedCandidates(origin,neighbors,map);
  // A loaded game keeps its road geometry; this is generation, not a save migration.
  const freshLinks=await fillRegionalGaps(origin,neighbors,mapped,map,p=>terrainAt(...frame.toLngLat(...p),roadDem),
    (a,b,kind)=>!!home&&blockedPlayerCorridor(mask??=playerLandMask(home),a,b,kind),
    existing?.networkVersion!==2,retry,existing?.links,budgetMs);
  // A partial map is not evidence that an established road disappeared.
  replace = map.complete && (freshLinks.length > 0 || !existing?.links?.length);
  links = replace || freshLinks.length ? freshLinks : existing?.links;
  }
  for (let i=0; i<neighbors.length; i++) {
    const n=neighbors[i];
    const policy=home?playerBuildPolicy([origin.lng,origin.lat],n,()=>mask??=playerLandMask(home)):undefined;
    if (n.local?.weather.site && n.local.wildland && !needsStreetSurvey(n,policy)) continue;
    if (!n.local && n.surveyedLocal && (n.population<14 || n.population>100)) continue;
    if (!n.local && (n.population<14 || n.population>100)) {
      neighbors[i]={...n,surveyedLocal:true}; continue;
    }
    const frame=makeFrame(n.lat,n.lng);
    const localDem=new Map<string,Promise<Float32Array>>();
    const sample=async(x:number,y:number)=>{
      const [lng,lat]=frame.toLngLat(x,y);
      const [land,t]=await Promise.all([landAt(lng,lat,true),terrainAt(lng,lat,localDem)]);
      if(t.incomplete || !Number.isFinite(t.elevation) || !Number.isFinite(t.slope)) throw new Error("Incomplete local terrain");
      return {land,slope:t.slope,elevation:t.elevation};
    };
    try {
      let local=n.local;
      const radius=local?Object.values(local.roads.nodes).reduce((r,p)=>Math.max(r,Math.hypot(p.x,p.y)),0):0;
      // Optional history and required climate/woodland tiles can load concurrently.
      const layout=neighborMapAt(n.lat,n.lng,n.population,radius);
      if (!local?.weather.site || !local.wildland) {
        const [elev,biome,wildland]=await Promise.all([worldElevation(n.lng,n.lat),worldBiome(n.lng,n.lat),local?.wildland??worldWoodland(frame)]);
        const weather={lat:n.lat,lng:n.lng,elev,biome,seed:seedOf(origin.foundedAt),phase:n.lat<0?.5:0};
        // A pre-climate save stored village-wide forest shares on individual workplaces.
        // Keep the standing buildings and staff; repair only their measured site values.
        if (local && !local.weather.site) {
          const buildings={...local.buildings};
          for (const b of Object.values(buildings)) {
            const rules=BUILDINGS[b.template];
            if (!rules?.needs) continue;
            const site=await neighborSite(b.lot.cx,b.lot.cy,rules.reach??150,async([x,y])=>({land:await landAt(...frame.toLngLat(x,y)),slope:0}));
            if (!site) throw new Error("Missing workplace survey");
            buildings[b.id]={...b,site};
          }
          local={...local,buildings};
        }
        local=local?{...local,weather:local.weather.site?local.weather:startWeather(weather,local.gameMinutes),wildland}
          :await buildNeighborLocal(n,sample,undefined,{weather,wildland,gameMinutes},policy,await layout);
      }
      if(local&&!n.local&&n.ordinalInventory)local=promoteOrdinalInventory(n,local)??undefined;
      if (!local) { neighbors[i]={...n,surveyedLocal:true}; continue; }
      const result=await surveyStreets(n,local,sample,policy,await layout);
      if(result?.complete && result.plan) local={...local,zones:{...local.zones,terrain:{...local.zones.terrain,...result.terrain}}};
      neighbors[i]={...n,ordinalInventory:undefined,local,surveyedLocal:true,...(result.complete ? {surveyedExpansion:true as const,surveyedStreets:finishedStreets(local),expansion:result.plan,frontierSearch:result.search} : {surveyedStreets:undefined,frontierSearch:undefined}),
        population:Object.keys(local.residents).length,economy:{specialty:n.economy!.specialty,stock:local.stock}};
    } catch { /* Preserve the live town and any earlier roads. Retry on the next load. */ }
  }
  return {neighbors,...(existing?.received&&{received:existing.received}),...(existing?.caravans && {caravans:existing.caravans}),...(existing?.caravanLog && {caravanLog:existing.caravanLog}),...(existing?.barter && {barter:existing.barter}),...(neighbors.length && {origin:[origin.lng,origin.lat]}),
    ...(links && {links}),...((replace||existing?.networkVersion===2) && {networkVersion:2})};
};
