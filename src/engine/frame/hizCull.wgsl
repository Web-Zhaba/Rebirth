// Shared reversed-Z Hi-Z & view-frustum culling helpers (`#include "hizCull"`).
// Matches `frame/hiz.ts` (reversed-Z infinite perspective: nearer depth is larger, farther is smaller).

// Screen bounds (ndc) of a sphere along one axis: `a` its centre's view-space offset on that axis, `w` its depth, `t`
// the tangent of the half field of view there. Exact: the planes through the eye and that axis' perpendicular that
// touch the sphere (the plain r / w under-reaches on the outer side off-axis).
fn hizSphereSpan(a: f32, w: f32, r: f32, t: f32) -> vec2f {
  let s = r * sqrt(max(a * a + w * w - r * r, 0.0));
  let d = (w * w - r * r) * t;
  return vec2f((a * w - s) / d, (a * w + s) / d);
}

fn hizFrustumVisible(planes: array<vec4f, 5>, c: vec3f, r: f32) -> bool {
  for (var k = 0; k < 5; k++) {
    if (dot(planes[k].xyz, c) + planes[k].w < -r) {
      return false;
    }
  }
  return true;
}

// Hidden behind this frame's occluders: the sphere's nearest depth is farther than the farthest depth the Hi-Z holds
// over the square it covers on screen (reversed Z, so farther is smaller).
// `occl`: x near plane (m), y tan half fov x, z tan half fov y, w Hi-Z levels (0: no occlusion test).
fn hizOccluded(hiz: texture_2d<f32>, viewProj: mat4x4f, occl: vec4f, hizSize: vec2f, c: vec3f, r: f32) -> bool {
  let levels = u32(occl.w);
  if (levels == 0u) {
    return false;
  }
  let clip = viewProj * vec4f(c, 1.0);
  let w = clip.w;
  if (w - r <= occl.x) {
    return false; // reaches the near plane
  }
  // clip.xy is the view-space offset over the tangent of the half fov (projection.ts)
  let sx = hizSphereSpan(clip.x * occl.y, w, r, occl.y);
  let sy = hizSphereSpan(clip.y * occl.z, w, r, occl.z);
  let lo = vec2f(sx.x, -sy.y) * 0.5 + 0.5; // uv, y down
  let hi = vec2f(sx.y, -sy.x) * 0.5 + 0.5;
  if (hi.x < 0.0 || lo.x > 1.0 || hi.y < 0.0 || lo.y > 1.0) {
    return false;
  }
  let p0 = vec2u(clamp(floor(lo * hizSize), vec2f(0.0), hizSize - 1.0));
  let p1 = vec2u(clamp(floor(hi * hizSize), vec2f(0.0), hizSize - 1.0));
  let span = max(p1.x - p0.x, p1.y - p0.y);
  let level = min(select(firstLeadingBit(span - 1u) + 1u, 0u, span <= 1u), levels - 1u); // ceil(log2(span)): 2 x 2 texels there
  let last = textureDimensions(hiz, level) - 1u;
  let a = min(p0 >> vec2u(level), last);
  let b = min(p1 >> vec2u(level), last);
  let far = min(
    min(textureLoad(hiz, a, level).r, textureLoad(hiz, vec2u(b.x, a.y), level).r),
    min(textureLoad(hiz, vec2u(a.x, b.y), level).r, textureLoad(hiz, b, level).r),
  );
  return occl.x / (w - r) < far;
}
