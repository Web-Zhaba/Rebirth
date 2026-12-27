// Pure glTF 2.0 binary (.glb) -> Rebirth Model converter. Zero external dependencies, works in browser and Node.
// Lets complex architectural props or buildings authored in Blender drop directly into the existing WebGPU TownMesh
// pipeline (east/north/up metres, sRGB-range vertex colours, flat/smooth normals, facade code).
import { PATTERN, type Model, type P3, type RGB } from "./modelGeometry";

const GLB_MAGIC = 0x46546c67; // "glTF"
const GLB_VERSION = 2;
const CHUNK_JSON = 0x4e4f534a; // "JSON"
const CHUNK_BIN = 0x004e4942; // "BIN\0"

const COMP_BYTE = 5120;
const COMP_UBYTE = 5121;
const COMP_SHORT = 5122;
const COMP_USHORT = 5123;
const COMP_UINT = 5125;
const COMP_FLOAT = 5126;

const TYPE_COUNT: Record<string, number> = {
  SCALAR: 1,
  VEC2: 2,
  VEC3: 3,
  VEC4: 4,
  MAT4: 16,
};

interface GlbBufferView {
  buffer?: number;
  byteOffset?: number;
  byteLength: number;
  byteStride?: number;
}

interface GlbAccessor {
  bufferView?: number;
  byteOffset?: number;
  componentType: number;
  normalized?: boolean;
  count: number;
  type: string;
}

interface GlbMaterial {
  pbrMetallicRoughness?: {
    baseColorFactor?: [number, number, number, number];
  };
}

interface GlbPrimitive {
  attributes: Record<string, number>;
  indices?: number;
  material?: number;
  mode?: number; // 4 = TRIANGLES (default)
}

interface GlbMesh {
  primitives: GlbPrimitive[];
}

interface GlbNode {
  mesh?: number;
  children?: number[];
  matrix?: number[];
  translation?: [number, number, number];
  rotation?: [number, number, number, number]; // x, y, z, w
  scale?: [number, number, number];
}

interface GlbScene {
  nodes?: number[];
}

interface GlbDoc {
  asset?: { version?: string };
  bufferViews?: GlbBufferView[];
  accessors?: GlbAccessor[];
  materials?: GlbMaterial[];
  meshes?: GlbMesh[];
  nodes?: GlbNode[];
  scenes?: GlbScene[];
  scene?: number;
}

export interface GlbOptions {
  /** Convert glTF right-handed Y-up (Blender default export) to Rebirth Z-up (x east, y north, z up). Default true. */
  yUpToZUp?: boolean;
  /** Uniform scale multiplier applied after node transforms. Default 1. */
  scale?: number;
  /** Rotate around local up axis (radians, CCW from east toward north). Default 0. */
  yaw?: number;
  /** Shift model vertically so its lowest vertex rests at z = 0. Default false. */
  seatOnGround?: boolean;
  /** Centre X/Y bounding box at origin (0, 0). Default false. */
  centerXY?: boolean;
  /** Facade pattern code written to all vertices. Default PATTERN.plain (0). */
  pattern?: number;
  /** Treat glTF baseColorFactor / COLOR_0 as linear (per glTF 2.0 spec) and convert to sRGB 0..1. Default "linear". */
  colorSpace?: "linear" | "srgb";
  /** Fallback colour (sRGB 0..1 RGB tuple) when a primitive has neither COLOR_0 nor baseColorFactor. Default [0.78, 0.72, 0.6]. */
  defaultColor?: RGB;
}

type Mat4 = Float64Array;

const IDENTITY = (): Mat4 => {
  const m = new Float64Array(16);
  m[0] = m[5] = m[10] = m[15] = 1;
  return m;
};

function mulMat4(a: Mat4, b: Mat4): Mat4 {
  const out = new Float64Array(16);
  for (let col = 0; col < 4; col++) {
    for (let row = 0; row < 4; row++) {
      let s = 0;
      for (let k = 0; k < 4; k++) s += a[k * 4 + row] * b[col * 4 + k];
      out[col * 4 + row] = s;
    }
  }
  return out;
}

function nodeLocalMatrix(n: GlbNode): Mat4 {
  if (n.matrix && n.matrix.length === 16) return Float64Array.from(n.matrix);
  const [tx, ty, tz] = n.translation ?? [0, 0, 0];
  const [qx, qy, qz, qw] = n.rotation ?? [0, 0, 0, 1];
  const [sx, sy, sz] = n.scale ?? [1, 1, 1];
  const xx = qx * qx, yy = qy * qy, zz = qz * qz;
  const xy = qx * qy, xz = qx * qz, yz = qy * qz;
  const wx = qw * qx, wy = qw * qy, wz = qw * qz;
  const m = new Float64Array(16);
  m[0] = (1 - 2 * (yy + zz)) * sx;
  m[1] = 2 * (xy + wz) * sx;
  m[2] = 2 * (xz - wy) * sx;
  m[4] = 2 * (xy - wz) * sy;
  m[5] = (1 - 2 * (xx + zz)) * sy;
  m[6] = 2 * (yz + wx) * sy;
  m[8] = 2 * (xz + wy) * sz;
  m[9] = 2 * (yz - wx) * sz;
  m[10] = (1 - 2 * (xx + yy)) * sz;
  m[12] = tx;
  m[13] = ty;
  m[14] = tz;
  m[15] = 1;
  return m;
}

function transformPoint(m: Mat4, x: number, y: number, z: number): P3 {
  return [
    m[0] * x + m[4] * y + m[8] * z + m[12],
    m[1] * x + m[5] * y + m[9] * z + m[13],
    m[2] * x + m[6] * y + m[10] * z + m[14],
  ];
}

// Cofactor/adjugate transpose of upper 3x3 handles non-uniform scale normals properly.
function normalMatrix3(m: Mat4): Float64Array {
  const a00 = m[0], a01 = m[4], a02 = m[8];
  const a10 = m[1], a11 = m[5], a12 = m[9];
  const a20 = m[2], a21 = m[6], a22 = m[10];
  const b01 = a22 * a11 - a12 * a21;
  const b11 = -a22 * a10 + a12 * a20;
  const b21 = a21 * a10 - a11 * a20;
  const det = a00 * b01 + a01 * b11 + a02 * b21;
  if (Math.abs(det) < 1e-12) return Float64Array.from([1, 0, 0, 0, 1, 0, 0, 0, 1]);
  const inv = 1 / det;
  // Cofactor matrix C / det = (A^-1)^T in row-major order for transformNormal().
  return Float64Array.from([
    b01 * inv,
    b11 * inv,
    b21 * inv,
    (-a22 * a01 + a02 * a21) * inv,
    (a22 * a00 - a02 * a20) * inv,
    (-a21 * a00 + a01 * a20) * inv,
    (a12 * a01 - a02 * a11) * inv,
    (-a12 * a00 + a02 * a10) * inv,
    (a11 * a00 - a01 * a10) * inv,
  ]);
}

function transformNormal(nm: Float64Array, x: number, y: number, z: number): P3 {
  const nx = nm[0] * x + nm[1] * y + nm[2] * z;
  const ny = nm[3] * x + nm[4] * y + nm[5] * z;
  const nz = nm[6] * x + nm[7] * y + nm[8] * z;
  const l = Math.hypot(nx, ny, nz) || 1;
  return [nx / l, ny / l, nz / l];
}

function linearToSrgb(v: number): number {
  const x = Math.min(1, Math.max(0, v));
  return x <= 0.0031308 ? x * 12.92 : 1.055 * Math.pow(x, 1 / 2.4) - 0.055;
}

function componentSize(ct: number): number {
  switch (ct) {
    case COMP_BYTE:
    case COMP_UBYTE:
      return 1;
    case COMP_SHORT:
    case COMP_USHORT:
      return 2;
    case COMP_UINT:
    case COMP_FLOAT:
      return 4;
    default:
      throw new Error(`Unsupported glTF componentType: ${ct}`);
  }
}

function readComponent(view: DataView, byteOffset: number, ct: number, normalized: boolean): number {
  switch (ct) {
    case COMP_BYTE: {
      const v = view.getInt8(byteOffset);
      return normalized ? Math.max(-1, v / 127) : v;
    }
    case COMP_UBYTE: {
      const v = view.getUint8(byteOffset);
      return normalized ? v / 255 : v;
    }
    case COMP_SHORT: {
      const v = view.getInt16(byteOffset, true);
      return normalized ? Math.max(-1, v / 32767) : v;
    }
    case COMP_USHORT: {
      const v = view.getUint16(byteOffset, true);
      return normalized ? v / 65535 : v;
    }
    case COMP_UINT:
      return view.getUint32(byteOffset, true);
    case COMP_FLOAT:
      return view.getFloat32(byteOffset, true);
    default:
      throw new Error(`Unsupported glTF componentType: ${ct}`);
  }
}

function readAccessor(doc: GlbDoc, bin: DataView, index: number): { values: number[]; comps: number; count: number } {
  const acc = doc.accessors?.[index];
  if (!acc) throw new Error(`Missing glTF accessor ${index}`);
  const comps = TYPE_COUNT[acc.type];
  if (!comps) throw new Error(`Unsupported glTF accessor type: ${acc.type}`);
  if (acc.bufferView === undefined) throw new Error(`Sparse or empty glTF accessor ${index} is not supported`);
  const bv = doc.bufferViews?.[acc.bufferView];
  if (!bv) throw new Error(`Missing glTF bufferView ${acc.bufferView}`);
  const cSize = componentSize(acc.componentType);
  const elemBytes = cSize * comps;
  const stride = bv.byteStride ?? elemBytes;
  const start = (bv.byteOffset ?? 0) + (acc.byteOffset ?? 0);
  if (acc.count > 0 && start + (acc.count - 1) * stride + elemBytes > bin.byteLength) {
    throw new Error(`glTF accessor ${index} exceeds BIN chunk bounds`);
  }
  const norm = !!acc.normalized;
  const values: number[] = new Array(acc.count * comps);
  for (let i = 0; i < acc.count; i++) {
    const base = start + i * stride;
    for (let k = 0; k < comps; k++) {
      values[i * comps + k] = readComponent(bin, base + k * cSize, acc.componentType, norm);
    }
  }
  return { values, comps, count: acc.count };
}

/** Parses a glTF 2.0 binary (.glb) buffer into a Rebirth `Model` mesh. */
export function parseGlbModel(input: ArrayBuffer | Uint8Array, opts: GlbOptions = {}): Model {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.byteLength < 20) throw new Error("GLB file is too short");
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (dv.getUint32(0, true) !== GLB_MAGIC) throw new Error("Invalid GLB magic header");
  if (dv.getUint32(4, true) !== GLB_VERSION) throw new Error("Only glTF 2.0 GLB files are supported");
  const totalLen = dv.getUint32(8, true);
  if (totalLen > bytes.byteLength) throw new Error("GLB header length exceeds buffer size");

  let jsonBytes: Uint8Array | null = null;
  let binBytes: Uint8Array | null = null;
  let offset = 12;
  while (offset + 8 <= totalLen) {
    const chunkLen = dv.getUint32(offset, true);
    const chunkType = dv.getUint32(offset + 4, true);
    offset += 8;
    if (offset + chunkLen > totalLen) throw new Error("GLB chunk exceeds file bounds");
    if (chunkType === CHUNK_JSON) jsonBytes = bytes.subarray(offset, offset + chunkLen);
    else if (chunkType === CHUNK_BIN) binBytes = bytes.subarray(offset, offset + chunkLen);
    offset += chunkLen;
  }
  if (!jsonBytes) throw new Error("GLB file is missing the JSON chunk");
  const doc = JSON.parse(new TextDecoder("utf-8").decode(jsonBytes)) as GlbDoc;
  if (doc.asset?.version && !doc.asset.version.startsWith("2.")) {
    throw new Error(`Unsupported glTF asset version: ${doc.asset.version}`);
  }
  const bin = binBytes ? new DataView(binBytes.buffer, binBytes.byteOffset, binBytes.byteLength) : new DataView(new ArrayBuffer(0));

  const yUpToZUp = opts.yUpToZUp ?? true;
  const scale = opts.scale ?? 1;
  const yaw = opts.yaw ?? 0;
  const cosY = Math.cos(yaw), sinY = Math.sin(yaw);
  const pat = opts.pattern ?? PATTERN.plain;
  const toSrgb = (opts.colorSpace ?? "linear") === "linear";
  const fallback: RGB = opts.defaultColor ?? [0.78, 0.72, 0.6];

  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const facade: number[] = [];
  const indices: number[] = [];

  const convertPos = (p: P3): P3 => {
    const x0 = p[0] * scale;
    const y0 = (yUpToZUp ? -p[2] : p[1]) * scale;
    const z0 = (yUpToZUp ? p[1] : p[2]) * scale;
    return [x0 * cosY - y0 * sinY, x0 * sinY + y0 * cosY, z0];
  };
  const convertNorm = (n: P3): P3 => {
    const x0 = n[0];
    const y0 = yUpToZUp ? -n[2] : n[1];
    const z0 = yUpToZUp ? n[1] : n[2];
    const rx = x0 * cosY - y0 * sinY;
    const ry = x0 * sinY + y0 * cosY;
    const l = Math.hypot(rx, ry, z0) || 1;
    return [rx / l, ry / l, z0 / l];
  };
  const mapColor = (r: number, g: number, b: number): RGB =>
    toSrgb ? [linearToSrgb(r), linearToSrgb(g), linearToSrgb(b)] : [r, g, b];

  const emitPrimitive = (prim: GlbPrimitive, world: Mat4) => {
    if ((prim.mode ?? 4) !== 4) return;
    if (prim.attributes.POSITION === undefined) return;
    const posAcc = readAccessor(doc, bin, prim.attributes.POSITION);
    if (posAcc.comps !== 3 || posAcc.count === 0) return;
    const nrmAcc = prim.attributes.NORMAL !== undefined ? readAccessor(doc, bin, prim.attributes.NORMAL) : null;
    const colAcc = prim.attributes.COLOR_0 !== undefined ? readAccessor(doc, bin, prim.attributes.COLOR_0) : null;
    const matCol = prim.material !== undefined ? doc.materials?.[prim.material]?.pbrMetallicRoughness?.baseColorFactor : undefined;
    const baseCol: RGB = matCol ? mapColor(matCol[0], matCol[1], matCol[2]) : fallback;
    const nm = normalMatrix3(world);

    const triIdx: number[] = prim.indices !== undefined
      ? readAccessor(doc, bin, prim.indices).values
      : Array.from({ length: posAcc.count }, (_, i) => i);

    const baseV = positions.length / 3;
    const pts: P3[] = new Array(posAcc.count);
    const cols: RGB[] = new Array(posAcc.count);
    const hasVertNrm = Boolean(nrmAcc && nrmAcc.comps === 3 && nrmAcc.count === posAcc.count);
    for (let i = 0; i < posAcc.count; i++) {
      const px = posAcc.values[i * 3], py = posAcc.values[i * 3 + 1], pz = posAcc.values[i * 3 + 2];
      const wp = convertPos(transformPoint(world, px, py, pz));
      if (!wp.every(Number.isFinite)) throw new Error("GLB contains non-finite vertex position");
      pts[i] = wp;
      cols[i] = colAcc && colAcc.count === posAcc.count && colAcc.comps >= 3
        ? mapColor(
            colAcc.values[i * colAcc.comps],
            colAcc.values[i * colAcc.comps + 1],
            colAcc.values[i * colAcc.comps + 2],
          )
        : baseCol;
      if (hasVertNrm && nrmAcc) {
        positions.push(wp[0], wp[1], wp[2]);
        const wn = convertNorm(transformNormal(nm, nrmAcc.values[i * 3], nrmAcc.values[i * 3 + 1], nrmAcc.values[i * 3 + 2]));
        normals.push(wn[0], wn[1], wn[2]);
        colors.push(cols[i][0], cols[i][1], cols[i][2]);
        facade.push(0, 0, 0, pat);
      }
    }

    for (let t = 0; t + 2 < triIdx.length; t += 3) {
      const ia = triIdx[t], ib = triIdx[t + 1], ic = triIdx[t + 2];
      if (ia < 0 || ib < 0 || ic < 0 || ia >= posAcc.count || ib >= posAcc.count || ic >= posAcc.count) {
        throw new Error("GLB triangle index out of range");
      }
      if (hasVertNrm) {
        indices.push(baseV + ia, baseV + ib, baseV + ic);
      } else {
        // glTF 2.0 requires flat normals when NORMAL is absent; duplicate vertices per face so corners stay crisp.
        const a = pts[ia], b = pts[ib], c = pts[ic];
        const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
        const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
        const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
        const l = Math.hypot(nx, ny, nz) || 1;
        const v0 = positions.length / 3;
        for (const k of [ia, ib, ic]) {
          const p = pts[k], col = cols[k];
          positions.push(p[0], p[1], p[2]);
          normals.push(nx / l, ny / l, nz / l);
          colors.push(col[0], col[1], col[2]);
          facade.push(0, 0, 0, pat);
        }
        indices.push(v0, v0 + 1, v0 + 2);
      }
    }
  };

  const visited = new Set<number>();
  const visit = (nodeIdx: number, parent: Mat4) => {
    if (visited.has(nodeIdx)) return;
    visited.add(nodeIdx);
    const node = doc.nodes?.[nodeIdx];
    if (!node) return;
    const world = mulMat4(parent, nodeLocalMatrix(node));
    if (node.mesh !== undefined) {
      const mesh = doc.meshes?.[node.mesh];
      if (mesh) for (const prim of mesh.primitives) emitPrimitive(prim, world);
    }
    for (const child of node.children ?? []) visit(child, world);
  };

  const sceneRoots = doc.scenes?.[doc.scene ?? 0]?.nodes ?? doc.nodes?.map((_, i) => i) ?? [];
  for (const r of sceneRoots) visit(r, IDENTITY());

  if ((opts.centerXY || opts.seatOnGround) && positions.length >= 3) {
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, z0 = Infinity;
    for (let i = 0; i < positions.length; i += 3) {
      x0 = Math.min(x0, positions[i]); x1 = Math.max(x1, positions[i]);
      y0 = Math.min(y0, positions[i + 1]); y1 = Math.max(y1, positions[i + 1]);
      z0 = Math.min(z0, positions[i + 2]);
    }
    const dx = opts.centerXY ? -(x0 + x1) / 2 : 0;
    const dy = opts.centerXY ? -(y0 + y1) / 2 : 0;
    const dz = opts.seatOnGround ? -z0 : 0;
    for (let i = 0; i < positions.length; i += 3) {
      positions[i] += dx; positions[i + 1] += dy; positions[i + 2] += dz;
    }
  }

  return { positions, normals, colors, facade, indices };
}
