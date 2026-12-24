// Per-frame uniforms shared by every pass. Positions on the GPU are camera-relative metres in ECEF axes: the eye sits
// at the origin, so viewProj holds only the camera rotation and the reversed-Z projection.
struct Frame {
  viewProj: mat4x4f,
  eye: vec4f,     // xyz eye ECEF in f32 (sky and haze only, never for geometry), w eye altitude (m)
  sun: vec4f,     // xyz unit sun direction (ECEF), w sun intensity
  camR: vec4f,    // camera right * tan(half fov x)
  camU: vec4f,    // xyz camera up * tan(half fov y), w meadow wind 0..1
  camF: vec4f,    // camera forward, w near plane (m)
  params: vec4f,  // x terrain exaggeration, y LOD tint on/off, z time (s), w what the ground highlights (HIGHLIGHT)
  highlight: vec4f, // rgb its display colour, a its opacity
  shadowProj: array<mat4x4f, 4>, // camera-relative ECEF -> each shadow cascade's clip (shadow/shadowMath.ts shadowMatrix)
  shadowTexel: vec4f, // metres per texel of each cascade
  shadowData: vec4f, // x cascades in use, y shadow strength 0..1 (0 = none), z 1 / map size, w where shadows end (m from the eye)
  shadowCast: mat4x4f, // the shadow pass: the cascade being drawn, for the casters' vertex stages
  night: vec4f,   // x night brightness; yzw eye ECEF wrapped to the water wave period
  moon: vec4f,    // xyz topocentric direction (ECEF), w illuminated fraction; zero if the sky is unavailable
  lampMin: vec4f, // xyz receiver bounds relative to the camera, w light count
  lampMax: vec4f,
  lampPoints: array<vec4f, ${LOCAL_LIGHTS}>, // xyz lamp relative to the camera; w its strength
  lampFacing: array<vec4f, ${LOCAL_LIGHTS}>, // xyz outward facade normal
};

@group(0) @binding(0) var<uniform> frame: Frame;
