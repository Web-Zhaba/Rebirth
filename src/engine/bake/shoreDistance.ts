import { DRAPE_SIZE } from "./drape";

export const SHORE_PAD = 24; // texels of distance represented by a full-scale sample
export const SHORE_SIZE = DRAPE_SIZE + 2 * SHORE_PAD;

const STEP = 32; // fixed-point chamfer weights for axial and diagonal neighbours
const DIAGONAL = 45;
const FAR = SHORE_PAD * STEP;

// The centre of the padded mask stays the coverage used by the drape. This distance field is only used for shading.
export function buildShoreDistance(mask: Uint8ClampedArray, pageX: number, pageY: number, sourceScale: number): Uint8Array<ArrayBuffer> | undefined {
  const size = SHORE_SIZE;
  const pad = SHORE_PAD;
  const sourceLeft = pad - (pageX % sourceScale) * DRAPE_SIZE;
  const sourceTop = pad - (pageY % sourceScale) * DRAPE_SIZE;
  const sourceRight = sourceLeft + sourceScale * DRAPE_SIZE - 1;
  const sourceBottom = sourceTop + sourceScale * DRAPE_SIZE - 1;
  let hasLand = false;
  let hasWater = false;
  const field = new Int16Array(size * size);
  for (let y = 0, i = 0; y < size; y++) {
    const row = Math.max(sourceTop, Math.min(sourceBottom, y)) * size;
    for (let x = 0; x < size; x++, i++) {
      // Extend the edge beyond the source tile, where the vector polygons may have been clipped.
      const mx = Math.max(sourceLeft, Math.min(sourceRight, x));
      const alpha = mask[(row + mx) * 4];
      field[i] = alpha === 255 ? FAR : Math.round((alpha / 255 - 0.5) * STEP);
      if (alpha < 255) hasLand = true;
      if (alpha > 0 && x >= pad && x < size - pad && y >= pad && y < size - pad) hasWater = true;
    }
  }
  if (!hasLand || !hasWater) return undefined;

  // Two chamfer passes over real neighbours only. The padded canvas edge is never a land seed.
  for (let y = 0, i = 0; y < size; y++) {
    for (let x = 0; x < size; x++, i++) {
      let d = field[i];
      if (x > 0) d = Math.min(d, field[i - 1] + STEP);
      if (y > 0) {
        const above = i - size;
        d = Math.min(d, field[above] + STEP);
        if (x > 0) d = Math.min(d, field[above - 1] + DIAGONAL);
        if (x + 1 < size) d = Math.min(d, field[above + 1] + DIAGONAL);
      }
      field[i] = d;
    }
  }
  for (let y = size - 1, i = field.length - 1; y >= 0; y--) {
    for (let x = size - 1; x >= 0; x--, i--) {
      let d = field[i];
      if (x + 1 < size) d = Math.min(d, field[i + 1] + STEP);
      if (y + 1 < size) {
        const below = i + size;
        d = Math.min(d, field[below] + STEP);
        if (x > 0) d = Math.min(d, field[below - 1] + DIAGONAL);
        if (x + 1 < size) d = Math.min(d, field[below + 1] + DIAGONAL);
      }
      field[i] = d;
    }
  }
  const out = new Uint8Array(DRAPE_SIZE * DRAPE_SIZE);
  for (let y = 0; y < DRAPE_SIZE; y++) {
    const row = (y + pad) * size + pad;
    for (let x = 0; x < DRAPE_SIZE; x++) {
      out[y * DRAPE_SIZE + x] = Math.round(Math.max(0, field[row + x]) * (255 / FAR));
    }
  }
  return out;
}
