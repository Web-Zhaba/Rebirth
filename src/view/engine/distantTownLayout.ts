import {
  PROXY_CITADEL,
  PROXY_CLUSTER,
  PROXY_FLAT,
  PROXY_GABLED,
  PROXY_HIPPED,
  PROXY_LONG_HALL,
  PROXY_RONDAVEL,
  PROXY_SPIRE,
} from "../../engine/scene/distantTownProxies";
import type { DistantProxyInstance, DistantTownData } from "../../engine/scene/distantTowns";
import { rgb } from "../../map/modelGeometry";
import { cultureSummary, geoCultureFor, type ArchStyle } from "../../sim/cultureCatalog";
import type { Neighbor } from "../../sim/region";
import type { CultureId, LngLat } from "../../sim/worldTypes";

interface StyleProxySpec {
  primary: number;
  secondary: number;
  civic: number;
}

const ARCH_PROXIES: Record<ArchStyle, StyleProxySpec> = {
  russian: { primary: PROXY_GABLED, secondary: PROXY_LONG_HALL, civic: PROXY_CITADEL },
  nordic: { primary: PROXY_GABLED, secondary: PROXY_LONG_HALL, civic: PROXY_SPIRE },
  timberframe: { primary: PROXY_GABLED, secondary: PROXY_HIPPED, civic: PROXY_SPIRE },
  pagoda: { primary: PROXY_HIPPED, secondary: PROXY_LONG_HALL, civic: PROXY_SPIRE },
  stilt: { primary: PROXY_HIPPED, secondary: PROXY_LONG_HALL, civic: PROXY_SPIRE },
  courtyard: { primary: PROXY_FLAT, secondary: PROXY_HIPPED, civic: PROXY_CITADEL },
  sahel: { primary: PROXY_FLAT, secondary: PROXY_FLAT, civic: PROXY_SPIRE },
  rondavel: { primary: PROXY_RONDAVEL, secondary: PROXY_LONG_HALL, civic: PROXY_CITADEL },
  terrace: { primary: PROXY_FLAT, secondary: PROXY_GABLED, civic: PROXY_CITADEL },
};

export interface DistantTownInput {
  id: string;
  lat: number;
  lng: number;
  population: number;
  cultureId?: CultureId;
  scene?: Neighbor["scene"];
  maxDist: number;
  midTownFar: number;
  distanceM: number;
  fade?: number;
  sampleGround?: (x: number, y: number) => number | null;
}

function hashStr(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function makeRng(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
}

function clampColor(c: [number, number, number]): [number, number, number] {
  return [
    Math.max(0, Math.min(1, c[0])),
    Math.max(0, Math.min(1, c[1])),
    Math.max(0, Math.min(1, c[2])),
  ];
}

export function resolveDistantPalette(cultureId: CultureId | undefined, lngLat: LngLat): {
  arch: ArchStyle;
  wall: [number, number, number];
  roof: [number, number, number];
  accent: [number, number, number];
} {
  const summary =
    (cultureId ? cultureSummary(cultureId, lngLat) : null) ??
    cultureSummary(geoCultureFor(lngLat), lngLat);
  if (!summary) {
    return {
      arch: "nordic",
      wall: [0.55, 0.46, 0.35],
      roof: [0.28, 0.32, 0.36],
      accent: [0.75, 0.72, 0.65],
    };
  }
  const t = summary.token;
  return {
    arch: t.arch,
    wall: clampColor(rgb(t.wall) as [number, number, number]),
    roof: clampColor(rgb(t.roof) as [number, number, number]),
    accent: clampColor(rgb(t.accent) as [number, number, number]),
  };
}

export function archProxySpec(arch: ArchStyle): StyleProxySpec {
  return ARCH_PROXIES[arch];
}

function footprintMetrics(ring: readonly [number, number][]): { cx: number; cy: number; width: number; depth: number; yaw: number } {
  let cx = 0;
  let cy = 0;
  for (const [x, y] of ring) {
    cx += x;
    cy += y;
  }
  const n = Math.max(1, ring.length);
  cx /= n;
  cy /= n;
  let width = 8;
  let depth = 6;
  let yaw = 0;
  if (ring.length >= 2) {
    const dx = ring[1][0] - ring[0][0];
    const dy = ring[1][1] - ring[0][1];
    yaw = Math.atan2(dy, dx);
    const c = Math.cos(-yaw);
    const s = Math.sin(-yaw);
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const [x, y] of ring) {
      const rx = (x - cx) * c - (y - cy) * s;
      const ry = (x - cx) * s + (y - cy) * c;
      if (rx < minX) minX = rx;
      if (rx > maxX) maxX = rx;
      if (ry < minY) minY = ry;
      if (ry > maxY) maxY = ry;
    }
    width = Math.max(3, maxX - minX);
    depth = Math.max(3, maxY - minY);
  }
  return { cx, cy, width, depth, yaw };
}

export function buildDistantTownData(input: DistantTownInput): DistantTownData {
  const palette = resolveDistantPalette(input.cultureId, [input.lng, input.lat]);
  const spec = archProxySpec(palette.arch);
  const centerGround = input.sampleGround?.(0, 0) ?? 0;
  const instances: DistantProxyInstance[] = [];
  const litIds = new Set(input.scene?.life?.lights.map((l) => l.id) ?? []);

  if (input.scene) {
    for (const b of Object.values(input.scene.buildings)) {
      if (b.state === "planned" || !b.footprint.length) continue;
      const m = footprintMetrics(b.footprint);
      const sampled = input.sampleGround ? input.sampleGround(m.cx, m.cy) : centerGround;
      const z = sampled ?? centerGround;
      const aspect = Math.max(m.width, m.depth) / Math.max(1, Math.min(m.width, m.depth));
      let proxy = spec.primary;
      if (b.height >= 12) proxy = spec.civic;
      else if (aspect >= 1.85) proxy = spec.secondary;
      instances.push({
        x: m.cx,
        y: m.cy,
        z,
        height: Math.max(3, b.height),
        width: m.width,
        depth: m.depth,
        yaw: m.yaw,
        proxy,
        lit: litIds.has(b.id),
      });
    }
  } else {
    const rng = makeRng(hashStr(input.id));
    const pop = Math.max(4, input.population);
    const farHlod = input.distanceM > input.midTownFar;

    if (farHlod) {
      // Far HLOD: 1 central landmark + coarse multi-building urban district blocks.
      const civicH = Math.min(34, 13 + Math.sqrt(pop) * 0.35);
      instances.push({
        x: 0,
        y: 0,
        z: centerGround,
        height: civicH,
        width: 24 + Math.min(18, Math.sqrt(pop) * 0.25),
        depth: 22 + Math.min(16, Math.sqrt(pop) * 0.22),
        yaw: rng() * Math.PI * 2,
        proxy: spec.civic,
        lit: true,
      });
      const blocks = Math.max(12, Math.min(48, Math.round(8 + Math.sqrt(pop) * 1.15)));
      const townRadius = Math.max(160, Math.min(1400, 95 + Math.sqrt(pop) * 19));
      for (let i = 0; i < blocks; i++) {
        const t = (i + 0.5) / blocks;
        const angle = i * 2.39996 + rng() * 0.25;
        const r = townRadius * Math.sqrt(t);
        const x = Math.cos(angle) * r;
        const y = Math.sin(angle) * r;
        const sampled = input.sampleGround ? input.sampleGround(x, y) : centerGround;
        if (input.sampleGround && sampled === null) continue;
        const w = 35 + rng() * 30;
        const d = 32 + rng() * 28;
        const falloff = 1 - t * 0.42;
        instances.push({
          x,
          y,
          z: sampled ?? centerGround,
          height: (9 + rng() * 9) * falloff,
          width: w,
          depth: d,
          yaw: angle + (rng() - 0.5) * 0.5,
          proxy: PROXY_CLUSTER,
          lit: rng() < 0.75,
        });
      }
    } else {
      // Mid-range: 1-2 civic landmarks + concentric rings of individual culture proxies.
      const landmarks = pop >= 350 ? 2 : 1;
      for (let i = 0; i < landmarks; i++) {
        const lx = i === 0 ? 0 : (rng() - 0.5) * 60;
        const ly = i === 0 ? 0 : (rng() - 0.5) * 60;
        const lz = input.sampleGround ? input.sampleGround(lx, ly) : centerGround;
        instances.push({
          x: lx,
          y: ly,
          z: lz ?? centerGround,
          height: Math.min(30, 12 + Math.sqrt(pop) * 0.28 - i * 3),
          width: 16 + rng() * 8,
          depth: 14 + rng() * 8,
          yaw: rng() * Math.PI * 2,
          proxy: i === 0 ? spec.civic : PROXY_SPIRE,
          lit: true,
        });
      }
      const targetHouses = Math.max(24, Math.min(240, Math.round(pop * 0.32)));
      const townRadius = Math.max(110, Math.min(980, 65 + Math.sqrt(pop) * 16));
      for (let i = 0; i < targetHouses; i++) {
        const t = (i + 0.5) / targetHouses;
        const angle = i * 2.39996 + (rng() - 0.5) * 0.2;
        const r = 28 + townRadius * Math.sqrt(t);
        const x = Math.cos(angle) * r;
        const y = Math.sin(angle) * r;
        const sampled = input.sampleGround ? input.sampleGround(x, y) : centerGround;
        if (input.sampleGround && sampled === null) continue;
        const isLong = rng() < 0.22;
        const w = isLong ? 14 + rng() * 10 : 8 + rng() * 6;
        const d = isLong ? 7 + rng() * 4 : 7 + rng() * 5;
        const h = (5.5 + rng() * 6.5) * (1.15 - t * 0.35);
        instances.push({
          x,
          y,
          z: sampled ?? centerGround,
          height: h,
          width: w,
          depth: d,
          yaw: angle + Math.PI * 0.5 + (rng() - 0.5) * 0.35,
          proxy: isLong ? spec.secondary : spec.primary,
          lit: rng() < 0.55,
        });
      }
    }
  }

  return {
    id: input.id,
    lat: input.lat,
    lng: input.lng,
    wall: palette.wall,
    roof: palette.roof,
    accent: palette.accent,
    maxDist: input.maxDist,
    fade: input.fade ?? 1,
    instances,
  };
}
