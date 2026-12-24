import { forestGrid, landAt } from "../world/landcover";
import { biomeAtLocation } from "../world/biomeMap";
import { terrainAt } from "../world/terrain";
import { buildNeighborLocal } from "./neighborLocal";
import { makeRegion, type NeighborExpansion, type RegionSurvey } from "./region";
import { buildRegionLinks, selectPlaces } from "./regionNetwork";
import { knownSettlementLand, surveyMapRegion } from "../world/regionalTiles";
import { makeFrame } from "../world/frame";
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

export const worldRegion: RegionSurvey = async (origin, existing) => {
  const land = async (lng: number, lat: number, fallback = false): Promise<boolean> => {
    const [valid, terrain] = await Promise.all([knownSettlementLand(lng, lat), terrainAt(lng, lat)]);
    // A verified mapped community can be below sea level; an invented point must not fall offshore.
    return valid && (!fallback || terrain.elevation > 1) && terrain.slope <= 25;
  };
  const map = await surveyMapRegion(origin);
  const neighbors = await selectPlaces(origin, map.places, existing?.neighbors ?? [], land);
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
  const links = buildRegionLinks(origin, neighbors, map.ways, map.dry);
  // Limit concurrent terrain requests; the worker continues playing during survey.
  for(let i=0;i<neighbors.length;i++){
    const n=neighbors[i];
    if(n.local||n.surveyedLocal)continue;
    const frame=makeFrame(n.lat,n.lng);
    try {
      let expansion:NeighborExpansion|undefined;
      const local=await buildNeighborLocal(n,async(x,y)=>{
        const [lng,lat]=frame.toLngLat(x,y);
        const [land,t]=await Promise.all([landAt(lng,lat),terrainAt(lng,lat)]);
        return {land,slope:t.slope,elevation:t.elevation};
      },plan=>{expansion=plan;});
      neighbors[i]={...n,surveyedLocal:true,...(local&&{local,...(expansion&&{expansion}),population:Object.keys(local.residents).length,economy:{specialty:n.economy!.specialty,stock:local.stock}})};
    } catch { /* Transient survey failure: keep the old profile and retry on load. */ }
  }
  return { neighbors, ...(neighbors.length && { origin: [origin.lng, origin.lat] }), ...((map.complete || links.length > 0) && { links }) };
};
