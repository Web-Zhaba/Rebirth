import { TILE_TIMEOUT_MS } from "./nature";
import { decodePng } from "./pngDecoder";
import { BIOMES } from "./biomeCatalog";

export interface BiomeMap {
  width: number;
  height: number;
  ids: Uint8Array; // class id per pixel, row by row from 90 deg N, columns from 180 deg W
}

export async function decodeBiomeMap(png: ArrayBuffer | Uint8Array): Promise<BiomeMap> {
  const { width, height, rgba } = await decodePng(png);
  const ids = new Uint8Array(width * height);
  for (let i = 0; i < ids.length; i++) ids[i] = rgba[i * 4];
  return { width, height, ids };
}

let loading: Promise<BiomeMap> | null = null;
export function loadBiomeMap(): Promise<BiomeMap> {
  loading ??= fetch(new URL("./biomes.png", import.meta.url), { signal: AbortSignal.timeout(TILE_TIMEOUT_MS) })
    .then((r) => {
      if (!r.ok) throw new Error(`biome map: HTTP ${r.status}`);
      return r.arrayBuffer();
    })
    .then(decodeBiomeMap)
    .catch((error) => {
      loading = null;
      throw error;
    });
  return loading;
}

// The class at a point, nearest pixel, no warp.
export function biomeAt(map: BiomeMap, lng: number, lat: number): number {
  const { width: W, height: H } = map;
  const x = Math.floor((((lng + 180) / 360) * W) % W);
  const y = Math.min(H - 1, Math.max(0, Math.floor(((90 - lat) / 180) * H)));
  return map.ids[y * W + ((x + W) % W)];
}

export async function biomeAtLocation(lng: number, lat: number) {
  return BIOMES[biomeAt(await loadBiomeMap(), lng, lat) - 1];
}
