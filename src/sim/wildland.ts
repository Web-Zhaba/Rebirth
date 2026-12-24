// A town's immutable woodland mask lives in the worker. Roads, clearings, depletion
// and other mutable exclusions are checked by the incident rules at use time.
export const WILD_STEP = 8; // metres between samples
export const WILD_RADIUS = 768;
export const WILD_SIDE = (2 * WILD_RADIUS) / WILD_STEP + 1;
const SIZE = WILD_SIDE * WILD_SIDE;
const DIGITS = Math.ceil(SIZE / 4);
const SECTOR = 16;
const ACROSS = Math.ceil(WILD_SIDE / SECTOR);

export interface Wildland {
  cover: string; // four samples per hex digit, west to east, then south to north
  open?: string; // surveyed meadow/wetland; absent in saves before biome foraging
  barren?: string; // surveyed sand, rock and ice (never open water)
  seeds: number[]; // one confirmed cell in each wooded 128 m sector
}

function hash(i: number): number {
  i = Math.imul(i ^ (i >>> 16), 0x7feb352d);
  i = Math.imul(i ^ (i >>> 15), 0x846ca68b);
  return (i ^ (i >>> 16)) >>> 0;
}

export function makeWildland(cells: Uint8Array, surveyedOpen = false): Wildland {
  if (cells.length !== SIZE) throw new RangeError("Wrong woodland grid size");
  const mask = (value: number) => {
    const digits = new Array<string>(DIGITS);
    for (let i = 0; i < SIZE; i += 4) {
      let bits = 0;
      for (let j = 0; j < 4; j++) if (cells[i + j] === value) bits |= 1 << j;
      digits[i >> 2] = bits.toString(16);
    }
    return digits.join("");
  };
  return { ...index(mask(1)), ...(surveyedOpen && { open: mask(2), barren: mask(3) }) };
}

function validMask(raw: unknown): raw is string {
  return typeof raw === "string" && raw.length === DIGITS && !/[^0-9a-f]/.test(raw);
}

export function restoreWildland(raw: unknown, open?: unknown, barren?: unknown): Wildland | undefined {
  if (!validMask(raw)) return;
  return { ...index(raw), ...(validMask(open) && { open }), ...(validMask(barren) && { barren }) };
}

// Only run at survey/load time. Rank within a sector so small islands of woodland
// are represented and strikes do not require a traversal of the map.
function index(cover: string): Wildland {
  const best = new Int32Array(ACROSS * ACROSS).fill(-1);
  for (let k = 0; k < DIGITS; k++) {
    const bits = parseInt(cover[k], 16);
    if (!bits) continue;
    for (let b = 0; b < 4; b++) {
      const i = k * 4 + b;
      if (!(bits & (1 << b)) || i >= SIZE) continue;
      const slot = Math.floor(i / (WILD_SIDE * SECTOR)) * ACROSS + Math.floor((i % WILD_SIDE) / SECTOR);
      if (best[slot] < 0 || hash(i + 1) < hash(best[slot] + 1)) best[slot] = i;
    }
  }
  return { cover, seeds: [...best].filter(i => i >= 0) };
}

export function isWildForest(map: Wildland | undefined, x: number, y: number): boolean {
  return isOnMask(map?.cover, x, y);
}

export function isWildOpen(map: Wildland | undefined, x: number, y: number): boolean {
  return isOnMask(map?.open, x, y);
}

export function isWildBarren(map: Wildland | undefined, x: number, y: number): boolean {
  return isOnMask(map?.barren, x, y);
}

function isOnMask(mask: string | undefined, x: number, y: number): boolean {
  if (!mask || !(Math.abs(x) <= WILD_RADIUS && Math.abs(y) <= WILD_RADIUS)) return false;
  const i = Math.round((y + WILD_RADIUS) / WILD_STEP) * WILD_SIDE + Math.round((x + WILD_RADIUS) / WILD_STEP);
  return (parseInt(mask[i >> 2], 16) & (1 << (i & 3))) !== 0;
}

export function wildCandidates(map: Wildland | undefined, seed: number): [number, number][] {
  if (!map?.seeds.length) return [];
  const n = map.seeds.length;
  const count = Math.min(24, n);
  const out: [number, number][] = [];
  for (let j = 0; j < count; j++) {
    const first = Math.floor(j * n / count);
    const span = Math.floor((j + 1) * n / count) - first;
    const i = map.seeds[first + (hash(seed + j) % span)];
    out.push([(i % WILD_SIDE) * WILD_STEP - WILD_RADIUS, Math.floor(i / WILD_SIDE) * WILD_STEP - WILD_RADIUS]);
  }
  return out;
}
