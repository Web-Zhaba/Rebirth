import type { StyleIdentity } from "../sim/cultureCatalog";
import { rgb, type Model, type RGB, type XY } from "./modelGeometry";
import { buildSheltersModel, type SheltersModelId } from "./scultaAssets/shelters";

// Reference dimensions the offline Sculta shelter assets are authored at (metres; front door faces -Y).
const REF_W = 3.1;
const REF_D = 4.1;
const REF_H_TENT = 2.15;
const REF_H_LEAN_TO = 2.45;

interface Palette {
  readonly wall: RGB;
  readonly roof: RGB;
  readonly accent: RGB;
}

const CANONICAL_PALETTE: Partial<Record<SheltersModelId, Palette>> = {
  russian: { wall: rgb("#b07c4a"), roof: rgb("#485046"), accent: rgb("#efe4ca") },
  nordic: { wall: rgb("#9b4533"), roof: rgb("#343b3e"), accent: rgb("#e4d8be") },
  timberframe: { wall: rgb("#e3d5ba"), roof: rgb("#a44f38"), accent: rgb("#3f2d21") },
  pagoda: { wall: rgb("#ddd3bd"), roof: rgb("#323e49"), accent: rgb("#612e24") },
  stilt: { wall: rgb("#a07447"), roof: rgb("#a98a4a"), accent: rgb("#3f7b73") },
  courtyard: { wall: rgb("#e7d4ae"), roof: rgb("#c9a87a"), accent: rgb("#38838c") },
  sahel: { wall: rgb("#c1774b"), roof: rgb("#9e5635"), accent: rgb("#3a261b") },
  rondavel: { wall: rgb("#d5b88f"), roof: rgb("#9f8145"), accent: rgb("#6c392d") },
  terrace: { wall: rgb("#cbb293"), roof: rgb("#9c4b36"), accent: rgb("#c69440") },
  lean_to: { wall: rgb("#846446"), roof: rgb("#947c4d"), accent: rgb("#63503a") },
};

function selectShelterId(kind: string, style?: StyleIdentity | null): SheltersModelId {
  const arch = style?.token.arch;
  if (arch && style) {
    if (arch === "rondavel") return "rondavel";
    if (arch === "pagoda") return "pagoda";
    if (arch === "courtyard") return "courtyard";
    if (arch === "sahel") return "sahel";
    if (arch === "stilt") return "stilt";
    if (arch === "terrace") return "terrace";
    if (arch === "russian") return "russian";
    if (arch === "nordic") return "nordic";
    if (arch === "timberframe") return kind === "leanTo" ? "lean_to" : "timberframe";
  }
  if (style?.climate === "humid-hot" || style?.climate === "dry-hot" || (kind === "leanTo" && style?.climate !== "cold")) {
    return "lean_to";
  }
  return "tent";
}

function closeRgb(r: number, g: number, b: number, t: RGB): boolean {
  return Math.abs(r - t[0]) < 0.025 && Math.abs(g - t[1]) < 0.025 && Math.abs(b - t[2]) < 0.025;
}

// Re-skins baked canonical wall/roof/accent vertex colors when another faction shares the same arch style.
function applyCulturePalette(model: Model, id: SheltersModelId, style: StyleIdentity): void {
  const from = CANONICAL_PALETTE[id];
  if (!from) return;
  const toWall = rgb(style.token.wall);
  const toRoof = rgb(style.token.roof);
  const toAccent = rgb(style.token.accent);
  const sameWall = closeRgb(from.wall[0], from.wall[1], from.wall[2], toWall);
  const sameRoof = closeRgb(from.roof[0], from.roof[1], from.roof[2], toRoof);
  const sameAccent = closeRgb(from.accent[0], from.accent[1], from.accent[2], toAccent);
  if (sameWall && sameRoof && sameAccent) return;

  const colors = model.colors;
  for (let i = 0; i < colors.length; i += 3) {
    const r = colors[i], g = colors[i + 1], b = colors[i + 2];
    if (!sameWall && closeRgb(r, g, b, from.wall)) {
      colors[i] = toWall[0]; colors[i + 1] = toWall[1]; colors[i + 2] = toWall[2];
    } else if (!sameRoof && closeRgb(r, g, b, from.roof)) {
      colors[i] = toRoof[0]; colors[i + 1] = toRoof[1]; colors[i + 2] = toRoof[2];
    } else if (!sameAccent && closeRgb(r, g, b, from.accent)) {
      colors[i] = toAccent[0]; colors[i + 1] = toAccent[1]; colors[i + 2] = toAccent[2];
    }
  }
}

export function buildShelterModel(ring: readonly XY[], height: number, kind: string, style?: StyleIdentity | null): Model {
  const [a, b, d] = [ring[0], ring[1], ring[3]];
  const width = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const depth = Math.hypot(d[0] - a[0], d[1] - a[1]);
  const id = selectShelterId(kind, style);
  const refH = id === "lean_to" ? REF_H_LEAN_TO : REF_H_TENT;
  const scaleX = id === "rondavel" ? Math.min(width, depth) / REF_W : width / REF_W;
  const scaleY = id === "rondavel" ? scaleX : depth / REF_D;
  const scaleZ = height / refH;

  const model = buildSheltersModel(id, {
    scaleX,
    scaleY,
    scaleZ,
    yaw: Math.atan2(b[1] - a[1], b[0] - a[0]),
    dx: (b[0] + d[0]) / 2,
    dy: (b[1] + d[1]) / 2,
  });
  if (style) applyCulturePalette(model, id, style);
  return model;
}
