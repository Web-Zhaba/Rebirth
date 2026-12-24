import { clamp, PATTERN } from "./modelGeometry";

type WindowGrid = [storey: number, sill: number, height: number, width: number, spacing: number];

// Matches the opening sizes and spacing of townMesh.wgsl. The ink uses the same facade coordinates as the map mesh.
export function windowGrid(pattern: number, top: number): WindowGrid | undefined {
  switch (pattern) {
    case PATTERN.house: return [3, 0.9, 1.25, 1, 2.6];
    case PATTERN.hall: return [3.8, 1, 2, 1.3, 3];
    case PATTERN.worship: return [100, 2.2, clamp(top - 3.4, 1.4, 4), 0.9, 3.4];
    case PATTERN.wide: return [4.5, 2, 1.6, 2.4, 3.4];
    case PATTERN.tower: return [3.5, 1.2, 1.3, 0.55, 2.2];
    case PATTERN.cabin: return [3, 0.9, 1, 0.85, 2.4];
  }
}

const fract = (value: number) => value - Math.floor(value);
const unit = (value: number) => clamp(value, 0, 1);
const mix = (a: number, b: number, amount: number) => a + (b - a) * amount;

function seam(position: number, period: number, width: number, pixel: number): number {
  const step = fract(position / period);
  return unit((width - Math.min(step, 1 - step) * period) / pixel + 0.5) * unit(2 - pixel / width);
}

export function surfaceInk(
  pattern: number, door: number, grid: WindowGrid | undefined,
  s: number, length: number, z: number, top: number, alongRoof: number,
  pixelS: number, pixelZ: number, ink: number,
): number {
  if (pattern === PATTERN.logs || pattern === PATTERN.cabin) {
    ink += 0.19 * seam(z, pattern === PATTERN.logs ? 0.32 : 0.3, 0.049, pixelZ);
  } else if (pattern === PATTERN.roof) {
    const row = Math.floor(z / 0.42);
    ink += 0.13 * seam(z, 0.42, 0.044, pixelZ);
    ink += 0.10 * seam(alongRoof + row * 0.19, 0.38, 0.049, pixelS);
  } else if (pattern === PATTERN.boards) {
    ink += 0.18 * seam(s, 0.28, 0.045, pixelS);
  } else if (pattern === PATTERN.masonry) {
    const row = Math.floor(z / 0.26);
    const width = 0.52 * (0.9 + 0.2 * fract(row * 0.618));
    ink += 0.22 * Math.max(seam(z, 0.26, 0.044, pixelZ), seam(s + (row % 2) * width / 2, width, 0.044, pixelS));
  }

  const doorWidth = door === 2 ? 2.6 : 1;
  const doorHeight = door === 2 ? 2.5 : 2;
  if (grid) {
    const [storey, sill, height, width, spacing] = grid;
    const count = Math.floor((length - 1.4 - width) / spacing) + 1;
    const level = Math.floor(z / storey) * storey;
    const base = sill + level;
    if (count > 0 && base + height <= top - 0.25 && z > base - 0.24 && z < base + height + 0.2) {
      const start = (length - (count - 1) * spacing) / 2;
      const center = start + clamp(Math.round((s - start) / spacing), 0, count - 1) * spacing;
      if (!door || base >= doorHeight + 0.4 || Math.abs(center - length / 2) >= (doorWidth + width + 0.51) / 2) {
        const x = Math.abs(s - center), y = z - base;
        const pane = Math.min((width / 2 - x) / pixelS, y / pixelZ, (height - y) / pixelZ);
        const frame = Math.min((width / 2 + 0.10 - x) / pixelS, (y + 0.17) / pixelZ, (height + 0.10 - y) / pixelZ);
        const edge = unit(frame + 0.5) - unit(frame - 0.5);
        const bar = Math.max(unit((0.036 - x) / pixelS + 0.5), unit((0.036 - Math.abs(y - height * 0.6)) / pixelZ + 0.5));
        ink = mix(ink, 0.055, unit(frame + 0.5));
        ink = mix(ink, mix(0.54 + 0.25 * unit(y / height), 0.24, bar), unit(pane + 0.5));
        ink += 0.49 * edge;
      }
    }
  }
  if (door && z < doorHeight + 0.2) {
    const x = Math.abs(s - length / 2);
    const leaf = Math.min((doorWidth / 2 - x) / pixelS, (doorHeight - z) / pixelZ);
    const frame = Math.min((doorWidth / 2 + 0.12 - x) / pixelS, (doorHeight + 0.12 - z) / pixelZ);
    ink = mix(ink, 0.16, unit(frame + 0.5));
    ink = mix(ink, 0.52 + 0.24 * seam(s, 0.18, 0.034, pixelS), unit(leaf + 0.5));
    ink += 0.42 * (unit(frame + 0.5) - unit(frame - 0.5));
  }
  return ink;
}
