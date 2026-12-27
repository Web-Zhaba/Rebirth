import { describe, expect, it } from "vitest";
import { buildChunkedMesh } from "./townChunks";

function makeTriVertices(tris: [number, number, number][][]): { vertices: Float32Array<ArrayBuffer>; indices: Uint32Array } {
  const floats = 4;
  const vertices = new Float32Array(tris.length * 3 * floats);
  const indices = new Uint32Array(tris.length * 3);
  tris.forEach((tri, ti) => {
    tri.forEach(([x, y, z], vi) => {
      const vIdx = ti * 3 + vi;
      vertices[vIdx * floats] = x;
      vertices[vIdx * floats + 1] = y;
      vertices[vIdx * floats + 2] = z;
      vertices[vIdx * floats + 3] = vIdx; // sentinel to verify vertex order
      indices[vIdx] = vIdx;
    });
  });
  return { vertices, indices };
}

describe("buildChunkedMesh", () => {
  it("returns empty indices and chunks for empty input", () => {
    const out = buildChunkedMesh(new Float32Array(0), new Uint32Array(0), 15, 128);
    expect(out.indices.length).toBe(0);
    expect(out.chunks).toEqual([]);
  });

  it("groups triangles into spatial cells while preserving exact vertex buffer order", () => {
    const { vertices, indices } = makeTriVertices([
      [[200, 10, 0], [210, 10, 0], [205, 15, 6]],
      [[5, 5, 0], [15, 5, 0], [10, 12, 4]],
      [[202, 20, 0], [212, 20, 0], [208, 25, 3]],
      [[-20, 30, 0], [-10, 30, 0], [-15, 35, 2]],
    ]);
    const original = vertices.slice();
    const out = buildChunkedMesh(vertices, indices, 4, 128);

    expect(out.vertices).toBe(vertices);
    expect(out.vertices).toEqual(original);
    expect(out.indices.length).toBe(indices.length);
    expect(out.chunks.length).toBe(3);
    expect(out.chunks.reduce((s, c) => s + c.count, 0)).toBe(indices.length);

    const west = out.chunks[0];
    expect(west.count).toBe(3);
    expect(west.cx).toBeCloseTo(-15, 5);
    expect(west.radius).toBeGreaterThan(5);

    const east = out.chunks[2];
    expect(east.count).toBe(6);
    expect(east.cx).toBeGreaterThan(200);
    expect(east.firstIndex + east.count).toBe(out.indices.length);
  });
});
