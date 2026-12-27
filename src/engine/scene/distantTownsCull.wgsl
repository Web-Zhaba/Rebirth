#include "hizCull"

// Compute culling pass for GPU-instanced distant towns (scene/distantTowns.ts).
// Kept in a separate WGSL module from distantTowns.wgsl because the render pass binds
// frame uniforms at @group(0) @binding(0..7).

struct TownHeader {
  rel: vec4f,      // xyz town origin - eye (m), w active (1/0)
  east: vec4f,     // xyz town east axis (ECEF)
  north: vec4f,    // xyz town north axis (ECEF)
  up: vec4f,       // xyz town up axis (ECEF)
  wallCol: vec4f,  // rgb base wall colour, w fade (0..1)
  roofCol: vec4f,  // rgb base roof colour, w maxDist (m)
  accentCol: vec4f,// rgb accent colour, w lampLevel (0..1)
};

struct CullParams {
  viewProj: mat4x4f,
  planes: array<vec4f, 5>,
  occl: vec4f,    // x near, y tanHalfX, z tanHalfY, w levels (0: off)
  hizSize: vec4f, // xy level 0 size, z instance count, w proxy count
};

struct ProxyRange {
  firstIndex: u32,
  count: u32,
  baseInst: u32,
  capInst: u32,
};

@group(0) @binding(0) var<uniform> cp: CullParams;
@group(0) @binding(1) var<storage, read> towns: array<TownHeader>;
@group(0) @binding(2) var<storage, read> rawInst: array<vec4f>; // 2 vec4f per instance
@group(0) @binding(3) var<storage, read_write> culled: array<vec4f>; // 2 vec4f per visible instance (compacted per proxy slot)
@group(0) @binding(4) var<storage, read_write> counts: array<atomic<u32>, 8>;
@group(0) @binding(5) var<storage, read_write> args: array<u32>; // 5 u32 per proxy
@group(0) @binding(6) var<storage, read> ranges: array<ProxyRange>;
@group(0) @binding(7) var hiz: texture_2d<f32>;

@compute @workgroup_size(64)
fn cull(@builtin(global_invocation_id) gid: vec3u) {
  let i = gid.x;
  let total = u32(cp.hizSize.z);
  if (i >= total) {
    return;
  }
  let a = rawInst[i * 2u];
  let b = rawInst[i * 2u + 1u];
  let packed = bitcast<u32>(b.w);
  let townIdx = packed & 0xffu;
  let proxyId = (packed >> 8u) & 0x7u;
  let t = towns[townIdx];
  if (t.rel.w <= 0.0 || t.wallCol.w <= 0.01) {
    return;
  }
  let centerRel = t.rel.xyz + t.east.xyz * a.x + t.north.xyz * a.y + t.up.xyz * (a.z + a.w * 0.45);
  let dist = length(centerRel);
  if (dist > t.roofCol.w) {
    return;
  }
  let radius = max(a.w, max(b.x, b.y)) * 0.72 + 2.0;
  if (!hizFrustumVisible(cp.planes, centerRel, radius)) {
    return;
  }
  if (hizOccluded(hiz, cp.viewProj, cp.occl, cp.hizSize.xy, centerRel, radius)) {
    return;
  }
  let r = ranges[proxyId];
  let slot = atomicAdd(&counts[proxyId], 1u);
  if (slot < r.capInst) {
    let dst = (r.baseInst + slot) * 2u;
    culled[dst] = a;
    culled[dst + 1u] = b;
  }
}

@compute @workgroup_size(8)
fn finalize(@builtin(global_invocation_id) gid: vec3u) {
  let p = gid.x;
  if (p >= 8u) {
    return;
  }
  let n = min(atomicLoad(&counts[p]), ranges[p].capInst);
  args[p * 5u + 1u] = n;
}
