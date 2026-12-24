// A single instanced draw covers every active tree. Keep the per-tree budget constant within
// a batch so the vertex shader can find a tree from its particle index without a lookup table.
export const MAX_EMITTERS = 96;
export function particleBudget(count: number, distance: number, low: boolean, smoke: boolean, sparks: boolean) {
  const far = distance > 600;
  // A continuous front shares the visual density of adjacent plumes. Keep the
  // corona on every cell even at map scale, thin sparks first, then smoke.
  if (count > 24) {
    const wide = count > 48;
    const curls = smoke ? far ? 1 : low ? 2 : wide ? 3 : 4 : 0;
    const flames = far ? 1 : low ? 2 : wide ? 4 : 7;
    const embers = sparks && !low && !far && !wide ? 3 : 0;
    return { curls, flames, stride: curls + 1 + flames + embers };
  }
  const dense = count > 3;
  const curls = smoke ? far ? 4 : low || dense ? 8 : 16 : 0;
  const flames = far ? 4 : low || dense ? 10 : 16;
  const embers = sparks && !low && !far ? count === 1 ? 32 : dense ? 8 : 16 : 0;
  return { curls, flames, stride: curls + 1 + flames + embers };
}
