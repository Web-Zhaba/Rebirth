import { describe, expect, it } from "vitest";
import { parseGlbModel } from "./glbModel";
import { PATTERN } from "./modelGeometry";

const GLB_MAGIC = 0x46546c67;
const CHUNK_JSON = 0x4e4f534a;
const CHUNK_BIN = 0x004e4942;

function pad4(bytes: Uint8Array, fill: number): Uint8Array {
  const rem = bytes.byteLength % 4;
  if (!rem) return bytes;
  const out = new Uint8Array(bytes.byteLength + (4 - rem));
  out.fill(fill);
  out.set(bytes);
  return out;
}

function encodeGlb(doc: Record<string, unknown>, binChunks: ArrayBufferView[] = []): Uint8Array {
  const jsonBytes = pad4(new TextEncoder().encode(JSON.stringify(doc)), 0x20);
  const rawBinLen = binChunks.reduce((s, c) => s + c.byteLength, 0);
  const rawBin = new Uint8Array(rawBinLen);
  let p = 0;
  for (const c of binChunks) {
    rawBin.set(new Uint8Array(c.buffer, c.byteOffset, c.byteLength), p);
    p += c.byteLength;
  }
  const binBytes = binChunks.length ? pad4(rawBin, 0) : new Uint8Array(0);
  const totalLen = 12 + 8 + jsonBytes.byteLength + (binBytes.byteLength ? 8 + binBytes.byteLength : 0);
  const out = new Uint8Array(totalLen);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, GLB_MAGIC, true);
  dv.setUint32(4, 2, true);
  dv.setUint32(8, totalLen, true);
  dv.setUint32(12, jsonBytes.byteLength, true);
  dv.setUint32(16, CHUNK_JSON, true);
  out.set(jsonBytes, 20);
  if (binBytes.byteLength) {
    const bo = 20 + jsonBytes.byteLength;
    dv.setUint32(bo, binBytes.byteLength, true);
    dv.setUint32(bo + 4, CHUNK_BIN, true);
    out.set(binBytes, bo + 8);
  }
  return out;
}

function singleTriGlb(opts: {
  indexType?: "ubyte" | "ushort" | "uint" | "none";
  withNormal?: boolean;
  withColor?: boolean;
  baseColorFactor?: [number, number, number, number];
} = {}): Uint8Array {
  const pos = new Float32Array([0, 0, 0, 2, 0, 0, 0, 3, 0]);
  const nrm = new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]);
  const col = new Float32Array([0.5, 0.25, 0.0, 0.5, 0.25, 0.0, 0.5, 0.25, 0.0]);
  const chunks: ArrayBufferView[] = [pos];
  const bufferViews: Record<string, unknown>[] = [{ byteOffset: 0, byteLength: pos.byteLength }];
  const accessors: Record<string, unknown>[] = [
    { bufferView: 0, componentType: 5126, count: 3, type: "VEC3" },
  ];
  let byteOffset = pos.byteLength;
  const attributes: Record<string, number> = { POSITION: 0 };

  if (opts.withNormal !== false) {
    attributes.NORMAL = accessors.length;
    bufferViews.push({ byteOffset, byteLength: nrm.byteLength });
    accessors.push({ bufferView: bufferViews.length - 1, componentType: 5126, count: 3, type: "VEC3" });
    chunks.push(nrm);
    byteOffset += nrm.byteLength;
  }
  if (opts.withColor) {
    attributes.COLOR_0 = accessors.length;
    bufferViews.push({ byteOffset, byteLength: col.byteLength });
    accessors.push({ bufferView: bufferViews.length - 1, componentType: 5126, count: 3, type: "VEC3" });
    chunks.push(col);
    byteOffset += col.byteLength;
  }

  let indicesAccessor: number | undefined;
  if (opts.indexType !== "none") {
    const type = opts.indexType ?? "ushort";
    const arr = type === "ubyte" ? new Uint8Array([0, 1, 2])
      : type === "uint" ? new Uint32Array([0, 1, 2])
      : new Uint16Array([0, 1, 2]);
    const ct = type === "ubyte" ? 5121 : type === "uint" ? 5125 : 5123;
    const pad = (4 - (byteOffset % 4)) % 4;
    if (pad) {
      chunks.push(new Uint8Array(pad));
      byteOffset += pad;
    }
    indicesAccessor = accessors.length;
    bufferViews.push({ byteOffset, byteLength: arr.byteLength });
    accessors.push({ bufferView: bufferViews.length - 1, componentType: ct, count: 3, type: "SCALAR" });
    chunks.push(arr);
  }

  const prim: Record<string, unknown> = { attributes };
  if (indicesAccessor !== undefined) prim.indices = indicesAccessor;
  if (opts.baseColorFactor) prim.material = 0;

  return encodeGlb({
    asset: { version: "2.0" },
    bufferViews,
    accessors,
    ...(opts.baseColorFactor ? { materials: [{ pbrMetallicRoughness: { baseColorFactor: opts.baseColorFactor } }] } : {}),
    meshes: [{ primitives: [prim] }],
    nodes: [{ mesh: 0 }],
    scenes: [{ nodes: [0] }],
    scene: 0,
  }, chunks);
}

describe("parseGlbModel", () => {
  it("parses indexed ubyte, ushort, uint, and non-indexed meshes with Y-up to Z-up conversion", () => {
    for (const indexType of ["ubyte", "ushort", "uint", "none"] as const) {
      const m = parseGlbModel(singleTriGlb({ indexType, withColor: true }));
      expect(m.indices, indexType).toEqual([0, 1, 2]);
      // glTF (x, y, z) -> Rebirth (x, -z, y): (0, 3, 0) becomes (0, 0, 3), normal (0, 0, 1) becomes (0, -1, 0).
      expect(m.positions.slice(0, 9)).toEqual([0, 0, 0, 2, 0, 0, 0, 0, 3]);
      expect(m.normals.slice(0, 9)).toEqual([0, -1, 0, 0, -1, 0, 0, -1, 0]);
      // Linear 0.5 -> sRGB ~0.7354, 0.25 -> ~0.5371.
      expect(m.colors[0]).toBeCloseTo(0.7354, 3);
      expect(m.colors[1]).toBeCloseTo(0.5371, 3);
      expect(m.colors[2]).toBe(0);
    }
  });

  it("supports srgb passthrough, baseColorFactor fallback, and custom facade pattern", () => {
    const m = parseGlbModel(singleTriGlb({ withColor: true }), { colorSpace: "srgb", pattern: PATTERN.house });
    expect(m.colors.slice(0, 3)).toEqual([0.5, 0.25, 0]);
    expect(m.facade.slice(0, 4)).toEqual([0, 0, 0, PATTERN.house]);

    const mat = parseGlbModel(singleTriGlb({ baseColorFactor: [0.5, 0.25, 0.0, 1] }));
    expect(mat.colors[0]).toBeCloseTo(0.7354, 3);
    expect(mat.colors[1]).toBeCloseTo(0.5371, 3);
  });

  it("computes crisp flat face normals per triangle when NORMAL is omitted", () => {
    // Two triangles sharing edge (0,0,0)-(1,0,0) meeting at 90 degrees in glTF Y-up.
    const pos = new Float32Array([
      0, 0, 0,  1, 0, 0,  0, 0, -1, // lies on XZ plane, winding gives +Y up -> Z-up (0,0,1)
      0, 1, 0,                      // vertical face on XY plane -> Z-up (0,-1,0)
    ]);
    const idx = new Uint16Array([0, 1, 2, 0, 1, 3]);
    const glb = encodeGlb({
      asset: { version: "2.0" },
      bufferViews: [
        { byteOffset: 0, byteLength: pos.byteLength },
        { byteOffset: pos.byteLength, byteLength: idx.byteLength },
      ],
      accessors: [
        { bufferView: 0, componentType: 5126, count: 4, type: "VEC3" },
        { bufferView: 1, componentType: 5123, count: 6, type: "SCALAR" },
      ],
      meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }],
      nodes: [{ mesh: 0 }],
      scenes: [{ nodes: [0] }],
    }, [pos, idx]);

    const m = parseGlbModel(glb);
    expect(m.positions.length / 3).toBe(6);
    expect(m.indices).toEqual([0, 1, 2, 3, 4, 5]);
    // Face 1 normal: (0,0,0)->(1,0,0) x (0,0,0)->(0,1,0) = (0,0,1)
    expect(m.normals[0]).toBeCloseTo(0, 6);
    expect(m.normals[1]).toBeCloseTo(0, 6);
    expect(m.normals[2]).toBeCloseTo(1, 6);
    // Face 2 normal: (0,0,0)->(1,0,0) x (0,0,0)->(0,0,1) = (0,-1,0)
    expect(m.normals[9]).toBeCloseTo(0, 6);
    expect(m.normals[10]).toBeCloseTo(-1, 6);
    expect(m.normals[11]).toBeCloseTo(0, 6);
  });

  it("applies hierarchical node TRS, non-uniform scale normals, yaw, centerXY, and seatOnGround", () => {
    // Slanted triangle (0,0,0), (2,0,0), (0,2,2) with true unit normal (0, -1/sqrt2, 1/sqrt2).
    const pos = new Float32Array([0, 0, 0, 2, 0, 0, 0, 2, 2]);
    const s = Math.SQRT1_2;
    const nrm = new Float32Array([0, -s, s, 0, -s, s, 0, -s, s]);
    const q90y = [0, Math.SQRT1_2, 0, Math.SQRT1_2]; // +90 deg around Y maps +X -> -Z
    const glb = encodeGlb({
      asset: { version: "2.0" },
      bufferViews: [
        { byteOffset: 0, byteLength: pos.byteLength },
        { byteOffset: pos.byteLength, byteLength: nrm.byteLength },
      ],
      accessors: [
        { bufferView: 0, componentType: 5126, count: 3, type: "VEC3" },
        { bufferView: 1, componentType: 5126, count: 3, type: "VEC3" },
      ],
      meshes: [{ primitives: [{ attributes: { POSITION: 0, NORMAL: 1 } }] }],
      nodes: [
        { translation: [10, 5, 0], rotation: q90y, children: [1] },
        { mesh: 0, scale: [2, 1, 1] },
      ],
      scenes: [{ nodes: [0] }],
    }, [pos, nrm]);

    const m = parseGlbModel(glb, { scale: 0.5, yaw: Math.PI / 2, centerXY: true, seatOnGround: true });
    let minZ = Infinity, x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (let i = 0; i < m.positions.length; i += 3) {
      x0 = Math.min(x0, m.positions[i]); x1 = Math.max(x1, m.positions[i]);
      y0 = Math.min(y0, m.positions[i + 1]); y1 = Math.max(y1, m.positions[i + 1]);
      minZ = Math.min(minZ, m.positions[i + 2]);
    }
    expect(minZ).toBeCloseTo(0, 6);
    expect((x0 + x1) / 2).toBeCloseTo(0, 6);
    expect((y0 + y1) / 2).toBeCloseTo(0, 6);

    // Check normal stays unit-length and perpendicular to transformed triangle edges.
    const nx = m.normals[0], ny = m.normals[1], nz = m.normals[2];
    expect(Math.hypot(nx, ny, nz)).toBeCloseTo(1, 6);
    const e1 = [m.positions[3] - m.positions[0], m.positions[4] - m.positions[1], m.positions[5] - m.positions[2]];
    const e2 = [m.positions[6] - m.positions[0], m.positions[7] - m.positions[1], m.positions[8] - m.positions[2]];
    expect(e1[0] * nx + e1[1] * ny + e1[2] * nz).toBeCloseTo(0, 5);
    expect(e2[0] * nx + e2[1] * ny + e2[2] * nz).toBeCloseTo(0, 5);
  });

  it("rejects malformed or out-of-bounds GLB inputs cleanly", () => {
    expect(() => parseGlbModel(new Uint8Array(8))).toThrow(/too short/i);

    const badMagic = singleTriGlb();
    badMagic[0] = 0;
    expect(() => parseGlbModel(badMagic)).toThrow(/magic/i);

    const badVer = singleTriGlb();
    new DataView(badVer.buffer).setUint32(4, 1, true);
    expect(() => parseGlbModel(badVer)).toThrow(/2\.0/);

    const noJson = new Uint8Array(20);
    const dv = new DataView(noJson.buffer);
    dv.setUint32(0, GLB_MAGIC, true);
    dv.setUint32(4, 2, true);
    dv.setUint32(8, 20, true);
    dv.setUint32(12, 0, true);
    dv.setUint32(16, CHUNK_BIN, true);
    expect(() => parseGlbModel(noJson)).toThrow(/JSON/i);

    const oobAcc = encodeGlb({
      asset: { version: "2.0" },
      bufferViews: [{ byteOffset: 0, byteLength: 4 }],
      accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: "VEC3" }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
      nodes: [{ mesh: 0 }],
      scenes: [{ nodes: [0] }],
    }, [new Uint8Array(4)]);
    expect(() => parseGlbModel(oobAcc)).toThrow(/bounds/i);

    const badIdx = encodeGlb({
      asset: { version: "2.0" },
      bufferViews: [
        { byteOffset: 0, byteLength: 36 },
        { byteOffset: 36, byteLength: 6 },
      ],
      accessors: [
        { bufferView: 0, componentType: 5126, count: 3, type: "VEC3" },
        { bufferView: 1, componentType: 5123, count: 3, type: "SCALAR" },
      ],
      meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }],
      nodes: [{ mesh: 0 }],
      scenes: [{ nodes: [0] }],
    }, [new Float32Array(9), new Uint16Array([0, 1, 9])]);
    expect(() => parseGlbModel(badIdx)).toThrow(/index out of range/i);
  });
});
