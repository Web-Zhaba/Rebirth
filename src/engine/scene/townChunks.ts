export interface MeshChunk {
  firstIndex: number;
  count: number;
  cx: number;
  cy: number;
  cz: number;
  radius: number;
}

export interface ChunkedMeshResult {
  vertices: Float32Array<ArrayBuffer>;
  indices: Uint32Array<ArrayBuffer>;
  chunks: MeshChunk[];
}

// Reorders only the index buffer into spatial cell chunks while preserving vertex buffer order
// verbatim so in-place byte-offset patches (`TownMesh.patchBuilding`) remain valid.
export function buildChunkedMesh(
  vertices: Float32Array<ArrayBuffer>,
  indices: Uint32Array,
  vertexFloats: number,
  cellSize: number,
): ChunkedMeshResult {
  if (!indices.length || !vertices.length || cellSize <= 0) {
    return {
      vertices,
      indices: new Uint32Array(0),
      chunks: [],
    };
  }

  const buckets = new Map<string, { cellX: number; cellY: number; tris: number[] }>();
  for (let t = 0; t + 2 < indices.length; t += 3) {
    const i0 = indices[t];
    const i1 = indices[t + 1];
    const i2 = indices[t + 2];
    const o0 = i0 * vertexFloats;
    const o1 = i1 * vertexFloats;
    const o2 = i2 * vertexFloats;
    if (o0 + 2 >= vertices.length || o1 + 2 >= vertices.length || o2 + 2 >= vertices.length) continue;
    const mx = (vertices[o0] + vertices[o1] + vertices[o2]) / 3;
    const my = (vertices[o0 + 1] + vertices[o1 + 1] + vertices[o2 + 1]) / 3;
    const cellX = Math.floor(mx / cellSize);
    const cellY = Math.floor(my / cellSize);
    const key = `${cellX},${cellY}`;
    let b = buckets.get(key);
    if (!b) {
      b = { cellX, cellY, tris: [] };
      buckets.set(key, b);
    }
    b.tris.push(i0, i1, i2);
  }

  const sorted = [...buckets.values()].sort((a, b) => a.cellY - b.cellY || a.cellX - b.cellX);
  const outIndices = new Uint32Array(indices.length);
  const chunks: MeshChunk[] = [];
  let cursor = 0;

  for (const bucket of sorted) {
    const tris = bucket.tris;
    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (let k = 0; k < tris.length; k++) {
      const idx = tris[k];
      outIndices[cursor + k] = idx;
      const o = idx * vertexFloats;
      const x = vertices[o];
      const y = vertices[o + 1];
      const z = vertices[o + 2];
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (z < minZ) minZ = z;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
      if (z > maxZ) maxZ = z;
    }
    const cx = (minX + maxX) * 0.5;
    const cy = (minY + maxY) * 0.5;
    const cz = (minZ + maxZ) * 0.5;
    let r2 = 0;
    for (let k = 0; k < tris.length; k++) {
      const o = tris[k] * vertexFloats;
      const dx = vertices[o] - cx;
      const dy = vertices[o + 1] - cy;
      const dz = vertices[o + 2] - cz;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 > r2) r2 = d2;
    }
    chunks.push({
      firstIndex: cursor,
      count: tris.length,
      cx,
      cy,
      cz,
      radius: Math.sqrt(r2),
    });
    cursor += tris.length;
  }

  return { vertices, indices: outIndices, chunks };
}
