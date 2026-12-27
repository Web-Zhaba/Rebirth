import { createShader, registerWgsl } from "../gpu/wgsl";
import needleSpray from "./needleSpray.wgsl?raw";
registerWgsl("needleSpray", needleSpray);
import treeAtlasWgsl from "./treeAtlas.wgsl?raw";

// The forest's models on the GPU (scene/forest.ts): every kind's tree, 1 m tall, in one vertex and index buffer, and
// their impostors for the distance: each kind baked once into a strip of IMPOSTOR_VIEWS views from the side up to
// IMPOSTOR_STEP * (IMPOSTOR_VIEWS - 1) degrees above (the old treeImpostor.ts on WebGPU), a layer per kind, with mips.
// Baked at about twice the size a far tree is ever drawn: the mipmaps smooth the edges.

export const TREE_VERTEX_FLOATS = 12; // position 3, normal 3, colour 3, crown 1, needle-spray UV 2
export const IMPOSTOR_VIEWS = 4;
export const IMPOSTOR_STEP = 25; // degrees of elevation between the views
const CELL = 128; // px per view
const CLUSTER_CELL = 64; // px per macro forest-cluster view
const MID = 0.5; // the trees are 1 high; the views turn about their middle

// Deterministic 5-tree grove arrangement in local metres (normalized to tree height 1).
export const CLUSTER_MEMBERS: readonly { x: number; y: number; scale: number; yaw: number }[] = [
  { x: 0, y: 0, scale: 1.04, yaw: 0.2 },
  { x: -0.62, y: -0.28, scale: 0.86, yaw: 1.9 },
  { x: 0.58, y: -0.22, scale: 0.92, yaw: 3.7 },
  { x: -0.34, y: 0.46, scale: 0.78, yaw: 4.8 },
  { x: 0.42, y: 0.42, scale: 0.82, yaw: 5.5 },
];

export interface TreeModelData {
  positions: readonly number[];
  normals: readonly number[];
  colors: readonly number[];
  indices: readonly number[];
  facade?: readonly number[];
  resourceShape?: TreeModelData;
  crown: readonly number[]; // per vertex: 1 foliage, 0 trunk
}

export interface MeshRange {
  firstIndex: number;
  count: number;
  baseVertex: number;
}

export interface TreeMeshes {
  vertices: GPUBuffer;
  indices: GPUBuffer;
  ranges: MeshRange[]; // per kind (LOD0 decorated)
  solidRanges: (MeshRange | null)[]; // per kind (LOD1 undecorated, zero discard) when lighter than LOD0
}

export function uploadTreeMeshes(
  device: GPUDevice,
  models: readonly TreeModelData[],
  solidModels?: readonly TreeModelData[],
): TreeMeshes {
  const solids: (TreeModelData | null)[] = models.map((m, k) => {
    const s = solidModels?.[k];
    return s && s.indices.length > 0 && s.indices.length < m.indices.length ? s : null;
  });
  const all: TreeModelData[] = [...models];
  for (const s of solids) if (s) all.push(s);
  const nv = all.reduce((a, m) => a + m.positions.length / 3, 0);
  const ni = all.reduce((a, m) => a + m.indices.length, 0);
  const v = new Float32Array(nv * TREE_VERTEX_FLOATS);
  const idx = new Uint32Array(ni);
  const ranges: MeshRange[] = [];
  const solidRanges: (MeshRange | null)[] = [];
  let bv = 0;
  let fi = 0;
  const pushModel = (m: TreeModelData): MeshRange => {
    const n = m.positions.length / 3;
    for (let k = 0; k < n; k++) {
      const o = (bv + k) * TREE_VERTEX_FLOATS;
      for (let c = 0; c < 3; c++) {
        v[o + c] = m.positions[k * 3 + c];
        v[o + 3 + c] = m.normals[k * 3 + c];
        v[o + 6 + c] = m.colors[k * 3 + c];
      }
      v[o + 9] = m.crown[k];
      const tagged = m.facade?.[k * 4 + 3] === -42;
      v[o + 10] = tagged ? m.facade![k * 4] : -1;
      v[o + 11] = tagged ? m.facade![k * 4 + 1] : 0;
    }
    idx.set(m.indices, fi);
    const range = { firstIndex: fi, count: m.indices.length, baseVertex: bv };
    bv += n;
    fi += m.indices.length;
    return range;
  };
  for (const m of models) ranges.push(pushModel(m));
  for (const s of solids) solidRanges.push(s ? pushModel(s) : null);
  const vertices = device.createBuffer({ label: "tree vertices", size: v.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
  const indices = device.createBuffer({ label: "tree indices", size: idx.byteLength, usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST });
  device.queue.writeBuffer(vertices, 0, v);
  device.queue.writeBuffer(indices, 0, idx);
  return { vertices, indices, ranges, solidRanges };
}

export const TREE_VERTEX_LAYOUT: GPUVertexBufferLayout = {
  arrayStride: TREE_VERTEX_FLOATS * 4,
  attributes: [
    { shaderLocation: 0, offset: 0, format: "float32x3" },
    { shaderLocation: 1, offset: 12, format: "float32x3" },
    { shaderLocation: 2, offset: 24, format: "float32x3" },
    { shaderLocation: 3, offset: 36, format: "float32" },
    { shaderLocation: 6, offset: 40, format: "float32x2" },
  ],
};

// The half side of a view: the farthest vertex from the middle, with a margin so the mips of the views do not touch.
export function impostorRadius(m: Pick<TreeModelData, "positions">): number {
  let r = 0;
  for (let i = 0; i < m.positions.length; i += 3) r = Math.max(r, Math.hypot(m.positions[i], m.positions[i + 1], m.positions[i + 2] - MID));
  return r * 1.06;
}

// Project onto the same right/up axes as treeAtlas.wgsl. Keep a four-texel
// filtering border around the silhouette without crossing into adjacent views.
export function impostorBounds(positions: readonly number[], radius: number, elevation: number): number[] {
  const sin = Math.sin(elevation), cos = Math.cos(elevation);
  let left = Infinity, bottom = Infinity, right = -Infinity, top = -Infinity;
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i];
    const y = positions[i + 1] * sin + (positions[i + 2] - MID) * cos;
    left = Math.min(left, x);
    bottom = Math.min(bottom, y);
    right = Math.max(right, x);
    top = Math.max(top, y);
  }
  const pad = 2 * 4 / CELL;
  return [
    Math.max(-1, left / radius - pad), Math.max(-1, bottom / radius - pad),
    Math.min(1, right / radius + pad), Math.min(1, top / radius + pad),
  ];
}

export function clusterRadius(m: Pick<TreeModelData, "positions">): number {
  let r = 0;
  for (const mem of CLUSTER_MEMBERS) {
    const cs = Math.cos(mem.yaw), sn = Math.sin(mem.yaw);
    for (let i = 0; i < m.positions.length; i += 3) {
      const px = (cs * m.positions[i] - sn * m.positions[i + 1]) * mem.scale + mem.x;
      const py = (sn * m.positions[i] + cs * m.positions[i + 1]) * mem.scale + mem.y;
      const pz = m.positions[i + 2] * mem.scale - MID;
      r = Math.max(r, Math.hypot(px, py, pz));
    }
  }
  return r * 1.06;
}

export function clusterBounds(positions: readonly number[], radius: number, elevation: number): number[] {
  const sin = Math.sin(elevation), cos = Math.cos(elevation);
  let left = Infinity, bottom = Infinity, right = -Infinity, top = -Infinity;
  for (const mem of CLUSTER_MEMBERS) {
    const cs = Math.cos(mem.yaw), sn = Math.sin(mem.yaw);
    for (let i = 0; i < positions.length; i += 3) {
      const px = (cs * positions[i] - sn * positions[i + 1]) * mem.scale + mem.x;
      const py = (sn * positions[i] + cs * positions[i + 1]) * mem.scale + mem.y;
      const pz = positions[i + 2] * mem.scale;
      const y = py * sin + (pz - MID) * cos;
      left = Math.min(left, px);
      bottom = Math.min(bottom, y);
      right = Math.max(right, px);
      top = Math.max(top, y);
    }
  }
  const pad = 2 * 3 / CLUSTER_CELL;
  return [
    Math.max(-1, left / radius - pad), Math.max(-1, bottom / radius - pad),
    Math.min(1, right / radius + pad), Math.min(1, top / radius + pad),
  ];
}

export interface TreeAtlas {
  color: GPUTexture; // rgba8unorm array, a layer per kind
  data: GPUTexture;
  radius: number[]; // per kind, in tree heights
  bounds: Float32Array<ArrayBuffer>; // baked clip-space min.xy and max.xy per (kind, view)
  clusterColor: GPUTexture; // rgba8unorm array, macro 5-tree groves per species
  clusterData: GPUTexture;
  clusterRadius: number[]; // per kind, in tree heights
  clusterBounds: Float32Array<ArrayBuffer>; // baked clip-space min.xy and max.xy per (kind, view)
}

const FORMAT: GPUTextureFormat = "rgba8unorm";

// Bake every kind's impostor. `leaf` is the colour the empty texels get (per kind), so the mips at a crown's edge keep it.
export function bakeTreeAtlas(device: GPUDevice, meshes: TreeMeshes, models: readonly TreeModelData[], leaf: readonly [number, number, number][]): TreeAtlas {
  const kinds = models.length;
  const width = CELL * IMPOSTOR_VIEWS;
  const mips = Math.floor(Math.log2(width)) + 1;
  const usage = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT;
  const color = device.createTexture({ label: "tree impostor colour", size: [width, CELL, kinds], format: FORMAT, mipLevelCount: mips, usage });
  const data = device.createTexture({ label: "tree impostor data", size: [width, CELL, kinds], format: FORMAT, mipLevelCount: mips, usage });
  const depth = device.createTexture({ size: [width, CELL], format: "depth24plus", usage: GPUTextureUsage.RENDER_ATTACHMENT });
  const module = createShader(device, "tree atlas", treeAtlasWgsl);

  const bakePipe = device.createRenderPipeline({
    label: "tree bake",
    layout: "auto",
    vertex: { module, entryPoint: "vs", buffers: [TREE_VERTEX_LAYOUT] },
    fragment: { module, entryPoint: "fs", targets: [{ format: FORMAT }, { format: FORMAT }] },
    primitive: { topology: "triangle-list", cullMode: "none" },
    depthStencil: { format: "depth24plus", depthWriteEnabled: true, depthCompare: "less" },
  });
  // One uniform slot per (kind, view), at the 256-byte offset alignment.
  // First section: single trees; second section: 5-tree macro clusters (5 member slots per view).
  const SLOT = 256;
  const singleSlots = kinds * IMPOSTOR_VIEWS;
  const clusterMembers = CLUSTER_MEMBERS.length;
  const clusterSlots = kinds * IMPOSTOR_VIEWS * clusterMembers;
  const uni = device.createBuffer({ label: "tree bake", size: SLOT * (singleSlots + clusterSlots), usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const radius = models.map(impostorRadius);
  const cRadius = models.map(clusterRadius);
  const bounds = new Float32Array(kinds * IMPOSTOR_VIEWS * 4);
  const cBounds = new Float32Array(kinds * IMPOSTOR_VIEWS * 4);
  const block = new Float32Array((SLOT / 4) * (singleSlots + clusterSlots));
  for (let k = 0; k < kinds; k++) {
    for (let v = 0; v < IMPOSTOR_VIEWS; v++) {
      // from the south (-y): the right of a view is east (+x), its up the tree's up tilted away from the camera
      const e = (v * IMPOSTOR_STEP * Math.PI) / 180;
      bounds.set(impostorBounds(models[k].positions, radius[k], e), (k * IMPOSTOR_VIEWS + v) * 4);
      const o = ((k * IMPOSTOR_VIEWS + v) * SLOT) / 4;
      block.set([1, 0, 0, 0, 0, Math.sin(e), Math.cos(e), 0, 0, Math.cos(e), -Math.sin(e), 0, 0, 0, MID, radius[k], 0, 0, 0, 1, 1, 0, 0, 0], o);

      cBounds.set(clusterBounds(models[k].positions, cRadius[k], e), (k * IMPOSTOR_VIEWS + v) * 4);
      for (let m = 0; m < clusterMembers; m++) {
        const mem = CLUSTER_MEMBERS[m];
        const co = ((singleSlots + (k * IMPOSTOR_VIEWS + v) * clusterMembers + m) * SLOT) / 4;
        block.set([
          1, 0, 0, 0,
          0, Math.sin(e), Math.cos(e), 0,
          0, Math.cos(e), -Math.sin(e), 0,
          0, 0, MID, cRadius[k],
          mem.x, mem.y, 0, mem.scale,
          Math.cos(mem.yaw), Math.sin(mem.yaw), 0, 0,
        ], co);
      }
    }
  }
  device.queue.writeBuffer(uni, 0, block);
  const bakeGroup = (slot: number) => device.createBindGroup({ layout: bakePipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: uni, offset: slot * SLOT, size: 96 } }] });

  const cWidth = CLUSTER_CELL * IMPOSTOR_VIEWS;
  const cMips = Math.floor(Math.log2(cWidth)) + 1;
  const clusterColor = device.createTexture({ label: "tree cluster colour", size: [cWidth, CLUSTER_CELL, kinds], format: FORMAT, mipLevelCount: cMips, usage });
  const clusterData = device.createTexture({ label: "tree cluster data", size: [cWidth, CLUSTER_CELL, kinds], format: FORMAT, mipLevelCount: cMips, usage });
  const cDepth = device.createTexture({ size: [cWidth, CLUSTER_CELL], format: "depth24plus", usage: GPUTextureUsage.RENDER_ATTACHMENT });

  const encoder = device.createCommandEncoder({ label: "tree bake" });
  const layerView = (t: GPUTexture, k: number, mip: number) => t.createView({ dimension: "2d", baseArrayLayer: k, arrayLayerCount: 1, baseMipLevel: mip, mipLevelCount: 1 });
  for (let k = 0; k < kinds; k++) {
    const pass = encoder.beginRenderPass({
      label: "tree bake",
      colorAttachments: [
        { view: layerView(color, k, 0), clearValue: [...leaf[k], 0], loadOp: "clear", storeOp: "store" },
        { view: layerView(data, k, 0), clearValue: [0.5, 0.5, 0.5, 1], loadOp: "clear", storeOp: "store" }, // facing the camera, mid height, crown
      ],
      depthStencilAttachment: { view: depth.createView(), depthClearValue: 1, depthLoadOp: "clear", depthStoreOp: "discard" },
    });
    pass.setPipeline(bakePipe);
    pass.setVertexBuffer(0, meshes.vertices);
    pass.setIndexBuffer(meshes.indices, "uint32");
    const r = meshes.ranges[k];
    for (let v = 0; v < IMPOSTOR_VIEWS; v++) {
      pass.setViewport(v * CELL, 0, CELL, CELL, 0, 1);
      pass.setBindGroup(0, bakeGroup(k * IMPOSTOR_VIEWS + v));
      pass.drawIndexed(r.count, 1, r.firstIndex, r.baseVertex);
    }
    pass.end();

    // Macro 5-tree grove bake using the lighter solid LOD1 mesh when available.
    const cr = meshes.solidRanges[k] ?? r;
    const cPass = encoder.beginRenderPass({
      label: "tree cluster bake",
      colorAttachments: [
        { view: layerView(clusterColor, k, 0), clearValue: [...leaf[k], 0], loadOp: "clear", storeOp: "store" },
        { view: layerView(clusterData, k, 0), clearValue: [0.5, 0.5, 0.5, 1], loadOp: "clear", storeOp: "store" },
      ],
      depthStencilAttachment: { view: cDepth.createView(), depthClearValue: 1, depthLoadOp: "clear", depthStoreOp: "discard" },
    });
    cPass.setPipeline(bakePipe);
    cPass.setVertexBuffer(0, meshes.vertices);
    cPass.setIndexBuffer(meshes.indices, "uint32");
    for (let v = 0; v < IMPOSTOR_VIEWS; v++) {
      cPass.setViewport(v * CLUSTER_CELL, 0, CLUSTER_CELL, CLUSTER_CELL, 0, 1);
      for (let m = 0; m < clusterMembers; m++) {
        cPass.setBindGroup(0, bakeGroup(singleSlots + (k * IMPOSTOR_VIEWS + v) * clusterMembers + m));
        cPass.drawIndexed(cr.count, 1, cr.firstIndex, cr.baseVertex);
      }
    }
    cPass.end();
  }

  // The mip chains.
  const mipPipe = device.createRenderPipeline({
    label: "tree mips",
    layout: "auto",
    vertex: { module, entryPoint: "mipVs" },
    fragment: { module, entryPoint: "mipFs", targets: [{ format: FORMAT }] },
    primitive: { topology: "triangle-list" },
  });
  const sampler = device.createSampler({ minFilter: "linear", magFilter: "linear" });
  const buildMips = (t: GPUTexture, mipCount: number) => {
    for (let k = 0; k < kinds; k++)
      for (let m = 1; m < mipCount; m++) {
        const pass = encoder.beginRenderPass({ label: "tree mip", colorAttachments: [{ view: layerView(t, k, m), loadOp: "clear", storeOp: "store", clearValue: [0, 0, 0, 0] }] });
        pass.setPipeline(mipPipe);
        pass.setBindGroup(
          0,
          device.createBindGroup({
            layout: mipPipe.getBindGroupLayout(0),
            entries: [
              { binding: 1, resource: layerView(t, k, m - 1) },
              { binding: 2, resource: sampler },
            ],
          }),
        );
        pass.draw(3);
        pass.end();
      }
  };
  buildMips(color, mips);
  buildMips(data, mips);
  buildMips(clusterColor, cMips);
  buildMips(clusterData, cMips);
  device.queue.submit([encoder.finish()]);
  depth.destroy();
  cDepth.destroy();
  uni.destroy();
  return { color, data, radius, bounds, clusterColor, clusterData, clusterRadius: cRadius, clusterBounds: cBounds };
}
