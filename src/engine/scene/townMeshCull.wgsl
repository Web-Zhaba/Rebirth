#include "hizCull"

struct CullUniform {
  viewProj: mat4x4f,
  occl: vec4f,    // x near, y tanHalfX, z tanHalfY, w levels (0: off)
  hizSize: vec4f, // xy level 0 size, z chunk count
};

@group(0) @binding(0) var<uniform> cu: CullUniform;
@group(0) @binding(1) var<storage, read> spheres: array<vec4f>; // xyz eye-relative center, w radius
@group(0) @binding(2) var<storage, read_write> args: array<u32>; // 5 u32 per chunk
@group(0) @binding(3) var hiz: texture_2d<f32>;

@compute @workgroup_size(64)
fn cull(@builtin(global_invocation_id) gid: vec3u) {
  let i = gid.x;
  let count = u32(cu.hizSize.z);
  if (i >= count) {
    return;
  }
  let s = spheres[i];
  let occ = hizOccluded(hiz, cu.viewProj, cu.occl, cu.hizSize.xy, s.xyz, s.w);
  args[i * 5u + 1u] = select(1u, 0u, occ);
}
