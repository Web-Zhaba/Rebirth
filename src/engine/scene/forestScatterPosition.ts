// Keep in step with forestScatter.wgsl. Use different amplitudes for the persistent
// LOD subsets, so a sparse stride-4 forest doesn't resolve back into straight rows.
const scatterWidth = (i: number, j: number): number =>
  ((i | j) & 3) === 0 ? 1.875 : ((i | j) & 1) === 0 ? 1.5 : 1.125;

function axis(cell: number, offset: number, grid: number): number {
  const pos = Math.fround(cell + 0.5 + Math.fround(offset));
  // Mirror the small spill across the tile edge, rather than pinning those trees to a seam.
  return Math.fround((grid - Math.abs(grid - Math.abs(pos))) / grid);
}

export const TREE_SCATTER_PAD = 3; // ceil(max displacement + half a cell)

export function treeScatterUv(i: number, j: number, grid: number, rx: number, ry: number): [number, number] {
  const width = scatterWidth(i, j);
  return [axis(i, (2 * rx - 1) * width, grid), axis(j, (2 * ry - 1) * width, grid)];
}
