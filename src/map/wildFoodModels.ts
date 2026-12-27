import { rng, type Model } from "./modelGeometry";
import type { Ground } from "./groundSeat";
import type { WildFood } from "../sim/forage";
import {
  buildBakedModel,
  WILD_BERRIES_DATA,
  WILD_CLOUDBERRIES_DATA,
  WILD_FRUIT_DATA,
  WILD_MUSHROOMS_DATA,
  WILD_NUTS_DATA,
  WILD_SEEDS_DATA,
  type BakedModelData,
} from "./scultaAssets/props";

const DATA: Record<WildFood, BakedModelData> = {
  berries: WILD_BERRIES_DATA,
  mushrooms: WILD_MUSHROOMS_DATA,
  nuts: WILD_NUTS_DATA,
  fruit: WILD_FRUIT_DATA,
  cloudberries: WILD_CLOUDBERRIES_DATA,
  seeds: WILD_SEEDS_DATA,
};

// Each baked Sculta asset is already a lush multi-stem/multi-fruit cluster; scatter 2 terrain-seated tufts per patch.
const COUNT: Record<WildFood, number> = {
  berries: 2,
  mushrooms: 2,
  nuts: 2,
  fruit: 2,
  cloudberries: 2,
  seeds: 2,
};

function append(out: Model, m: Model): void {
  const k = out.positions.length / 3;
  for (const p of m.positions) out.positions.push(p);
  for (const n of m.normals) out.normals.push(n);
  for (const c of m.colors) out.colors.push(c);
  for (const f of m.facade) out.facade.push(f);
  for (const i of m.indices) out.indices.push(i + k);
}

export function buildWildFoodModel(cx: number, cy: number, kind: WildFood, seed: number, ground: Ground | null): Model {
  const out: Model = { positions: [], normals: [], colors: [], facade: [], indices: [] };
  const random = rng(seed);
  const data = DATA[kind];
  const count = COUNT[kind];
  const baseYaw = random() * Math.PI * 2;
  for (let i = 0; i < count; i++) {
    const a = baseYaw + i * 2.39996 + (random() - 0.5) * 0.45;
    const r = i === 0 ? 0 : (kind === "mushrooms" ? 0.30 : 0.32) + random() * 0.16;
    const x = Math.cos(a) * r;
    const y = Math.sin(a) * r;
    const z = (ground?.(cx + x, cy + y) ?? 0) - 0.015;
    const scale = i === 0 ? 0.94 + random() * 0.12 : 0.78 + random() * 0.22;
    const shade = 0.92 + random() * 0.14;
    append(
      out,
      buildBakedModel(data, {
        dx: cx + x,
        dy: cy + y,
        dz: z,
        yaw: random() * Math.PI * 2,
        scale,
        tint: [shade, shade, shade],
      }),
    );
  }
  return out;
}
