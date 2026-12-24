#include "frame"
#include "weather"
#include "shadow"
#include "light"

// The farm fields (scene/fields.ts): draped 3D field surface + instanced 3D crossed-card crops.
// Furrows run along the longest edge of each field (`dir`), with procedural ridges, strip-farming bands, grassy
// headlands, seasonal growth/harvest/lodging/ploughing, and snow settling in the troughs first.

struct Fields {
  rel: vec4f,   // xyz origin - eye (m)
  e: vec4f,
  n: vec4f,
  u: vec4f,
  eye: vec4f,   // xyz eye in the origin's frame (m), w day of the year
  light: vec4f, // xyz the models' light in the origin's frame, w sun strength 0..1
  look: vec4f,  // x how lit the place is (day 1 .. night 0), y cropFar (m), z far (m)
};

@group(1) @binding(0) var<uniform> fields: Fields;
@group(2) @binding(0) var cropTex: texture_2d_array<f32>;
@group(2) @binding(1) var cropSampler: sampler;

const ROW = ${ROW}; // m between furrows
const JITTER = ${JITTER}; // days: the span of the per-field shift of the calendar
const SEASON = ${SEASON};
const SOIL = vec3f(${SOIL});
const SOIL_DRY = vec3f(${SOIL_DRY});
const SHOOT = vec3f(${SHOOT});
const CROP = vec3f(${CROP});
const RIPE = vec3f(${RIPE});
const STRAW = vec3f(${STRAW});
const STUBBLE = vec3f(${STUBBLE});
const GRASS = vec3f(${GRASS});
const FALLOW = vec3f(${FALLOW});
const FALLOW_DRY = vec3f(${FALLOW_DRY});

struct VsOut {
  @builtin(position) pos: vec4f,
  @location(0) m: vec3f,       // origin-frame metres
  @location(1) rel: vec3f,     // camera-relative (m), unlifted
  @location(2) loc: vec2f,     // the field's own metres
  @location(3) dir: vec2f,
  @location(4) info: vec4f,    // worked (0/1), the field's hash, its extent along the furrows (min, max)
  @location(5) edge: f32,
  @location(6) work: vec2f,    // the farm's real work this year: the share sown, the share of it harvested
};

@vertex
fn vs(@location(0) at: vec3f, @location(1) loc: vec2f, @location(2) dir: vec2f, @location(3) info: vec4f, @location(4) edge: f32, @location(5) work: vec2f) -> VsOut {
  // Gently pull far LOD triangles toward the camera to avoid z-fighting against coarser terrain,
  // while leaving near vertices unpulled so 3D fences, stooks, crops, and walkers stand cleanly on top.
  let toEye = fields.eye.xyz - at;
  let d = max(length(toEye), 1.0);
  let pull = smoothstep(400.0, 2500.0, d) * min(d * 0.0015, 20.0);
  let p = at + toEye * (pull / d);
  var o: VsOut;
  o.pos = frame.viewProj * vec4f(fields.rel.xyz + fields.e.xyz * p.x + fields.n.xyz * p.y + fields.u.xyz * p.z, 1.0);
  o.m = at;
  o.rel = fields.rel.xyz + fields.e.xyz * at.x + fields.n.xyz * at.y + fields.u.xyz * at.z;
  o.loc = loc;
  o.dir = dir;
  o.info = info;
  o.edge = edge;
  o.work = work;
  return o;
}

fn wmod(x: vec2f, y: f32) -> vec2f {
  return x - y * floor(x / y);
}

fn hash(p: vec2f) -> f32 {
  return fract(sin(dot(wmod(p, 1024.0), vec2f(127.1, 311.7))) * 43758.5453);
}

fn noise(p: vec2f) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2f(1.0, 0.0)), u.x), mix(hash(i + vec2f(0.0, 1.0)), hash(i + vec2f(1.0, 1.0)), u.x), u.y);
}

struct FieldStage {
  sownM: f32,
  cut: f32,
  g: f32,
  ripe: f32,
  lost: f32,
  plough: f32,
};

fn fieldStage(hsh: f32, uhIn: f32, work: vec2f, u: f32, aa: f32, furrowJitter: f32) -> FieldStage {
  var uh = uhIn;
  if (hsh > 0.5) {
    uh = 1.0 - uh;
  }
  uh += furrowJitter;
  let sown = work.x;
  let harv = work.y;
  let sownM = select((1.0 - smoothstep(sown - aa, sown + aa, uh)) * step(0.001, sown), 1.0, sown >= 0.999);
  var cut = select((1.0 - smoothstep(harv - aa, harv + aa, uh)) * step(0.001, harv), 1.0, harv >= 0.999);
  cut *= sownM;
  // the crop grows from the day its part was sown: later parts of the field start later
  let g = smoothstep(0.05 + 0.5 * uh, 1.7, u) * sownM;
  let ripe = smoothstep(1.7, 2.0, u);
  let lost = smoothstep(2.5, 2.62, u) * (1.0 - cut) * sownM;
  let plough = clamp(smoothstep(2.7, 2.8, u) + smoothstep(3.0, 3.01, u) + (1.0 - smoothstep(-0.1, 0.0, u)), 0.0, 1.0);
  return FieldStage(sownM, cut, g, ripe, lost, plough);
}

@fragment
fn fs(v: VsOut) -> @location(0) vec4f {
  // derivatives first: they need uniform control flow
  let fw = max(length(fwidth(v.loc)), 1e-3); // metres per pixel
  let foot = length(fwidth(v.rel));
  let dist = length(fields.eye.xyz - v.m);
  let hsh = v.info.y;
  let dir = normalize(v.dir);
  let perp = vec2f(-dir.y, dir.x);
  let along = dot(v.loc, dir);
  let across = dot(v.loc, perp);
  let a = across / ROW;
  let ph = 6.2832 * a;
  let fade = 1.0 - smoothstep(0.2, 0.5, fw / ROW); // the rows fade before they get finer than a pixel
  let ridge = 0.5 + 0.5 * sin(ph); // 0 in the furrow .. 1 on the ridge
  let pp = v.loc + hsh * 97.0;
  let blotch = noise(pp * 0.06) * 0.6 + noise(pp * 0.23) * 0.4;
  let fine = noise(pp * 1.7);
  // the calendar, in seasons, shifted a little for this field
  let u = (fields.eye.w + (hsh - 0.5) * JITTER) / SEASON;
  let dryYear = clamp(smoothstep(1.4, 2.2, u) + smoothstep(2.8, 3.1, u) + (1.0 - smoothstep(0.0, 0.5, u)), 0.0, 1.0);
  // the headland: a strip of grass along the edge, ragged
  let edge = v.edge + (noise(v.loc * 0.4 + hsh * 31.0) - 0.5) * 1.2;
  let hw = 2.0 + 2.0 * fract(hsh * 7.3);
  let headland = 1.0 - smoothstep(hw - 0.5, hw + 0.5, edge);
  let grass = mix(GRASS, FALLOW_DRY, dryYear * 0.7) * (0.86 + 0.28 * fine) * (0.92 + 0.16 * blotch);

  // Subtle strip-farming bands across the furrows (~10.5 m wide) so overview zooms show sculpted agricultural strips.
  let stripPos = across / 10.5;
  let stripHash = hash(vec2f(floor(stripPos), hsh * 79.0));
  let stripTone = 0.94 + 0.12 * stripHash;
  let stripSeam = (1.0 - smoothstep(0.0, 0.55, abs(fract(stripPos + 0.5) - 0.5) * 10.5)) * (1.0 - headland) * (1.0 - smoothstep(0.8, 2.5, fw));

  var col: vec3f;
  var amp = 0.0; // how high the ridges stand
  if (v.info.x > 0.5) {
    // ---- a field a farm works ----
    let span = max(v.info.w - v.info.z, 1.0);
    let uh0 = (along - v.info.z) / span;
    let furrowJit = (hash(vec2f(floor(a), hsh * 53.0)) - 0.5) * 0.012;
    let st = fieldStage(hsh, uh0, v.work, u, fw / span, furrowJit);
    let cov = clamp(mix(st.g * 0.55, 1.0, smoothstep(0.55, 1.0, st.g)), 0.0, 1.0);
    // soil: ridges dried, a little different in patches; ground not sown by midsummer greens with weeds
    var soil = mix(SOIL, SOIL_DRY, ridge * 0.6 * fade + 0.2 * blotch) * (0.9 + 0.2 * blotch) * mix(1.0, stripTone, 0.45);
    soil = mix(soil, grass * 0.9, smoothstep(1.15, 1.9, u) * (1.0 - st.sownM) * (0.35 + 0.3 * blotch));
    // the crop in rows on the ridges, or covering all of it when dense
    let t = ridge + 0.15 * (fine - 0.5);
    let rows = smoothstep(1.0 - cov * 1.15 - 0.08, 1.0 - cov * 1.15 + 0.08, t) * smoothstep(0.0, 0.05, st.g);
    var mask = mix(cov * 0.8 * smoothstep(0.0, 0.05, st.g), rows, fade);
    var crop = mix(SHOOT, CROP, smoothstep(0.1, 0.7, st.g));
    let stripRipe = clamp(st.ripe + (stripHash - 0.5) * 0.12, 0.0, 1.0);
    crop = mix(crop, RIPE, stripRipe) * (0.88 + 0.24 * blotch) * (0.94 + 0.12 * fine) * stripTone;
    // lost grain: dull dark brown, flattened (the rows blur into a mat)
    crop = mix(crop, STUBBLE * 0.7 * (0.85 + 0.3 * blotch), st.lost * 0.85);
    mask = mix(mask, max(mask, 0.9), st.lost);
    let standing = mix(soil, crop, mask);
    // the cut part
    let dash = smoothstep(0.35, 0.65, noise(vec2f(along * 1.4, floor(a) * 7.0)));
    let stubble = mix(STRAW * (0.92 + 0.14 * fine), STUBBLE, ridge * 0.55 * dash * fade + 0.1 * (1.0 - fade)) * (0.9 + 0.16 * blotch) * mix(1.0, stripTone, 0.6);
    col = mix(standing, stubble, st.cut);
    col = mix(col, soil, st.plough);
    col *= 1.0 - 0.14 * stripSeam * (1.0 - 0.4 * fade);
    amp = mix(1.0, 0.45, cov * (1.0 - st.cut) * (1.0 - st.plough)) * mix(1.0, 0.5, st.cut * (1.0 - st.plough)) * mix(1.0, 0.3, st.lost * (1.0 - st.plough));
    col = mix(col, grass, headland);
    amp *= 1.0 - headland;
  } else {
    // ---- fallow: grass and weeds, no rows ----
    col = mix(FALLOW, FALLOW_DRY, dryYear) * (0.84 + 0.32 * blotch) * (0.92 + 0.16 * fine);
    col = mix(col, grass, headland * 0.5);
    col = mix(col, FALLOW_DRY * 1.05, smoothstep(0.62, 0.8, noise(pp * 0.3 + 11.0)) * 0.35);
  }

  // weather on the ground before lighting (matching townMesh.wgsl): wet ground darkens, snow settles in furrows first
  let slope = cos(ph) * 0.75 * amp * fade;
  let n = normalize(vec3f(-perp * slope, 1.0));
  let nEcef = normalize(fields.e.xyz * n.x + fields.n.xyz * n.y + fields.u.xyz * n.z);
  let gw = groundWeather(v.rel, v.m.z);
  let upness = smoothstep(0.12, 0.45, n.z);
  let retained = gw.x * (1.0 + (0.50 - ridge) * amp * fade * 0.65);
  let cover = snowShare(townXY(v.rel), upness, retained, foot);
  col *= 1.0 - 0.28 * gw.y * (1.0 - cover);
  col = mix(col, weather.snowCol.rgb, cover);

  let lit = sunShadow(v.rel, nEcef);
  let k = modelLight(nEcef, fields.u.xyz, lit, fields.look.x);
  col *= k * (1.0 - 0.18 * (1.0 - ridge) * amp * fade) * cloudDim(cloudShade(v.rel, fields.u.xyz, foot));
  col = groundHaze(col, v.rel, fields.u.xyz, fields.look.x);
  let far = fields.look.z;
  let alpha = (1.0 - smoothstep(far * 0.75, far, dist)) * smoothstep(0.0, 0.8, v.edge + (noise(v.loc * 0.7) - 0.5) * 0.5 + 0.15);
  return vec4f(col * alpha, alpha);
}

// ---------- 3D instanced swaying crops ----------

struct CropOut {
  @builtin(position) pos: vec4f,
  @location(0) uv: vec2f,
  @location(1) @interpolate(flat) base: vec3f,
  @location(2) @interpolate(flat) tip: vec3f,
  @location(3) @interpolate(flat) layer: u32,
};

@vertex
fn cropVs(
  @builtin(vertex_index) vi: u32,
  @location(0) posScale: vec4f, // xyz origin-frame metres, w spacing scale
  @location(1) dirWork: vec4f,  // xy furrow dir, z sown, w harv
  @location(2) info: vec4f,     // x worked (0/1), y fieldHash, z uh, w clumpSeed
) -> CropOut {
  var out: CropOut;
  let worldRoot = fields.rel.xyz + fields.e.xyz * posScale.x + fields.n.xyz * posScale.y + fields.u.xyz * posScale.z;
  let dist = length(worldRoot);
  let cropFar = fields.look.y;
  if (dist >= cropFar) {
    out.pos = vec4f(2.0, 2.0, 1.0, 1.0);
    return out;
  }

  let worked = info.x > 0.5;
  let hsh = info.y;
  let uh = info.z;
  let seed = info.w;
  let u = (fields.eye.w + (hsh - 0.5) * JITTER) / SEASON;
  let st = fieldStage(hsh, uh, dirWork.zw, u, 0.015, (seed - 0.5) * 0.012);

  var h0 = 0.0;
  var baseCol = vec3f(0.0);
  var tipCol = vec3f(0.0);
  var layer = 0u;
  var isStubble = false;

  if (worked) {
    layer = 0u;
    if (st.plough < 0.85 && st.sownM > 0.02) {
      if (st.cut > 0.5) {
        isStubble = true;
        h0 = mix(0.18, 0.26, seed) * (1.0 - st.plough);
        baseCol = STUBBLE * 0.85;
        tipCol = STRAW;
      } else {
        let growH = mix(0.16, 0.45, smoothstep(0.05, 0.55, st.g)) + 0.48 * smoothstep(0.55, 1.0, st.g);
        h0 = growH * mix(0.85, 1.15, seed) * (1.0 - st.plough) * mix(1.0, 0.55, st.lost);
        let cGrow = mix(SHOOT, CROP, smoothstep(0.1, 0.7, st.g));
        let cRipe = mix(cGrow, RIPE, st.ripe);
        let cLost = mix(cRipe, STUBBLE * 0.72, st.lost * 0.85);
        baseCol = cLost * 0.74;
        tipCol = cLost * 1.14;
      }
    }
  } else {
    layer = 1u;
    if (seed <= 0.65) {
      let dryYear = clamp(smoothstep(1.4, 2.2, u) + smoothstep(2.8, 3.1, u) + (1.0 - smoothstep(0.0, 0.5, u)), 0.0, 1.0);
      let fal = mix(FALLOW, FALLOW_DRY, dryYear);
      h0 = mix(0.32, 0.56, fract(seed * 7.13));
      baseCol = fal * 0.75;
      tipCol = fal * 1.15;
    }
  }

  let fadeDist = 1.0 - smoothstep(cropFar * 0.65, cropFar, dist);
  let gw = groundWeather(worldRoot, posScale.z);
  let snow = snowShare(townXY(worldRoot), 0.9, gw.x, 0.0);
  let height = h0 * fadeDist * (1.0 - smoothstep(0.15, 0.72, snow));
  if (height < 0.06) {
    out.pos = vec4f(2.0, 2.0, 1.0, 1.0);
    return out;
  }

  // Two crossed 3D quads per clump, angled around the furrow direction and splayed slightly for overhead volume.
  let plane = vi / 6u;
  let ci = vi % 6u;
  var across = -0.5;
  var top = 0.0;
  if (ci == 1u || ci == 2u || ci == 4u) {
    across = 0.5;
  }
  if (ci == 2u || ci == 4u || ci == 5u) {
    top = 1.0;
  }

  let baseAng = atan2(dirWork.y, dirWork.x);
  let ang = baseAng + select(-0.56, 0.56, plane == 0u) + (seed - 0.5) * 0.65;
  let c = cos(ang);
  let s = sin(ang);
  let planeDir = fields.e.xyz * c + fields.n.xyz * s;
  let planePerp = fields.e.xyz * -s + fields.n.xyz * c;
  let width = max(height * 1.45, 0.75) * min(posScale.w, 3.2);
  let splay = planePerp * (0.24 * height * select(-1.0, 1.0, plane == 0u));

  let w2 = localWind(vec2f(0.8, 0.5));
  let windVec = fields.e.xyz * w2.x + fields.n.xyz * w2.y;
  let windStrength = frame.camU.w;
  let gust = 0.55 + 0.45 * sin(frame.params.z * 1.6 + posScale.x * 0.14 + posScale.y * 0.11 + seed * 6.2832);
  let stiffness = select(0.16 * windStrength * gust * height, 0.03 * windStrength * height, isStubble);
  let lodgeLean = select(0.0, st.lost * 0.35 * height, worked);
  let sway = windVec * stiffness + planeDir * lodgeLean;

  let worldPos = worldRoot + planeDir * (across * width) + (fields.u.xyz * height + splay + sway) * top - fields.u.xyz * 0.04;
  out.pos = frame.viewProj * vec4f(worldPos, 1.0);
  let uFlip = select(across + 0.5, 0.5 - across, (seed < 0.5) != (plane == 1u));
  out.uv = vec2f(uFlip, 1.0 - top);

  let lit = sunShadow(worldRoot, fields.u.xyz);
  let k = modelLight(fields.u.xyz, fields.u.xyz, lit, fields.look.x);
  let wetDim = 1.0 - 0.22 * gw.y;
  let shadeCol = k * wetDim * cloudDim(cloudShade(worldRoot, fields.u.xyz, 0.0));
  out.base = groundHaze(baseCol * shadeCol, worldRoot, fields.u.xyz, fields.look.x);
  out.tip = groundHaze(tipCol * shadeCol, worldRoot, fields.u.xyz, fields.look.x);
  out.layer = layer;
  return out;
}

@fragment
fn cropFs(v: CropOut) -> @location(0) vec4f {
  let paint = textureSample(cropTex, cropSampler, v.uv, v.layer);
  let coverage = smoothstep(0.28, 0.64, paint.a);
  if (coverage < select(0.5, 0.02, ${MSAA})) {
    discard;
  }
  return vec4f(mix(v.base, v.tip, paint.r), coverage);
}
