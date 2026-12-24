import { makeFrame } from "./frame";
import { pointInRings } from "./landcover";
import { locate } from "./mercator";
import { NATURE_MAXZOOM } from "./nature";
import { terrainAt, type TerrainSample } from "./terrain";
import { getLandTile, type LandTile, type Poly } from "./tiles";

export interface Soundscape extends TerrainSample {
  forest: number;
  coast: number;
  water: number;
}

function coverAt(tile: LandTile, u: number, v: number, near: boolean) {
  const x = u * tile.extent, y = v * tile.extent;
  const hit = (p: Poly) => x >= p.bbox[0] && x <= p.bbox[2] && y >= p.bbox[1] && y <= p.bbox[3]
    && pointInRings(x, y, p.rings);
  const water = tile.water.find(hit);
  if (water) return water.cls === "ocean" ? "sea" : "inland";
  return near && tile.land.find(hit)?.cls === "wood" ? "forest" : "land";
}

// Sample both sides of the shore. Polygon edges alone would include tile seams
// in the open ocean. Give the nearby canopy more weight than distant trees.
async function surroundings(lng: number, lat: number) {
  const frame = makeFrame(lat, lng);
  const step = 100;
  const groups = new Map<number, { tile: Promise<LandTile>; points: { u: number; v: number; distance: number }[] }>();
  for (let i = -6; i <= 6; i++) {
    for (let j = -6; j <= 6; j++) {
      const distance = Math.hypot(i, j) * step;
      if (distance > 600) continue;
      const [a, b] = frame.toLngLat(i * step, j * step);
      if (Math.abs(b) >= 85.051128) continue;
      const { x, y, u, v } = locate(a, b, NATURE_MAXZOOM);
      const key = y * 2 ** NATURE_MAXZOOM + x;
      let group = groups.get(key);
      if (!group) {
        group = { tile: getLandTile(x, y), points: [] };
        groups.set(key, group);
      }
      group.points.push({ u, v, distance });
    }
  }

  let land = Infinity, sea = Infinity, forest = 0, water = 0, total = 0;
  await Promise.all(Array.from(groups.values(), async group => {
    const tile = await group.tile;
    if (!tile.known) return;
    for (const { u, v, distance } of group.points) {
      const weight = Math.max(0, 1 - distance / 350) ** 2;
      const cover = coverAt(tile, u, v, weight > 0);
      total += weight;
      if (cover === "sea" || cover === "inland") {
        if (cover === "sea") sea = Math.min(sea, distance);
        water += weight;
      } else {
        land = Math.min(land, distance);
        if (cover === "forest") forest += weight;
      }
    }
  }));
  // Estimate the boundary halfway between the last two grid points.
  const shore = Math.max(land, sea) - step / 2;
  return {
    coast: Math.max(0, Math.min(1, (550 - shore) / 300)),
    forest: total ? forest / total : 0,
    water: total ? water / total : 0,
  };
}

export async function sampleSoundscape(lng: number, lat: number): Promise<Soundscape> {
  if (!Number.isFinite(lng) || !Number.isFinite(lat) || Math.abs(lat) >= 85.051128)
    return { elevation: 0, slope: 0, forest: 0, coast: 0, water: 0 };
  const [terrain, cover] = await Promise.all([terrainAt(lng, lat), surroundings(lng, lat)]);
  return { ...terrain, ...cover };
}
