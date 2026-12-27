#include "frame"
#include "atmosphere"
#include "weather"
#include "shadow"
#include "light"

// The town's models (scene/townMesh.ts): a WGSL port of the three.js model layer's shaders. Vertices
// are metres in the east/north/up frame of the town origin; `model.rel` is the origin minus the eye (f64 on the CPU), so
// positions stay camera-relative like everything else. Facade codes (modelGeometry.ts PATTERN) paint windows, doors,
// log courses, boards and shingle rows on the buildings and the surfaces of roads; the lamp pass adds the lit windows.

struct Model {
  rel: vec4f,     // xyz origin - eye (m)
  e: vec4f,       // origin's east, north and up axes (ECEF)
  n: vec4f,
  u: vec4f,
  light: vec4f,   // xyz light direction in the origin's frame, w sun strength 0..1 (clouds/shadowMath sunStrength)
  params: vec4f,  // x how lit the place is (day 1 .. night 0), yzw unused
  lamp: vec4f,    // xyz how bright house, work and tavern lights are now
};

@group(1) @binding(0) var<uniform> model: Model;

struct VsIn {
  @location(0) pos: vec3f,
  @location(1) normal: vec3f,
  @location(2) colour: vec3f,
  @location(3) facade: vec4f,
  @location(4) z: f32,
  @location(5) lamp: f32,
};

struct VsOut {
  @builtin(position) pos: vec4f,
  @location(0) n: vec3f,
  @location(1) c: vec3f,
  @location(2) f: vec4f,
  @location(3) z: f32,
  @location(4) xy: vec2f,
  @location(5) lamp: f32,
  @location(6) shade: f32, // cloud shadow (sky/weather.wgsl cloudShade): kilometre patches, per vertex is plenty
  @location(7) rel: vec3f,
};

fn toRel(p: vec3f) -> vec3f {
  return model.rel.xyz + model.e.xyz * p.x + model.n.xyz * p.y + model.u.xyz * p.z;
}

fn toEcef(v: vec3f) -> vec3f {
  return model.e.xyz * v.x + model.n.xyz * v.y + model.u.xyz * v.z;
}

@vertex
fn vs(v: VsIn) -> VsOut {
  let rel = toRel(v.pos);
  var o: VsOut;
  o.pos = frame.viewProj * vec4f(rel, 1.0);
  o.n = v.normal;
  o.c = v.colour;
  o.f = v.facade;
  o.z = v.z; // height above the model's own ground (Model.lift), what facades are laid out by
  o.xy = v.pos.xy; // metres east and north of the origin, for patterns laid out in world space
  o.lamp = v.lamp;
  o.shade = cloudShade(rel, model.u.xyz, 0.0);
  o.rel = rel;
  return o;
}

// The sun's shadow map pass (shadow/shadowMap.ts): buildings and ruins cast.
@vertex
fn shadowVs(@location(0) pos: vec3f) -> @builtin(position) vec4f {
  return frame.shadowCast * vec4f(toRel(pos), 1.0);
}

// The townspeople (TownMesh.setFigures): figures with normals and colour per vertex, lit like the buildings' walls
// and the ground around. Positions and normals are in the origin's east/north/up frame already.
struct FigureOut {
  @builtin(position) pos: vec4f,
  @location(0) n: vec3f,
  @location(1) c: vec3f,
  @location(2) shade: f32,
  @location(3) rel: vec3f,
};

@vertex
fn figureVs(@location(0) pos: vec3f, @location(1) normal: vec3f, @location(2) colour: vec3f) -> FigureOut {
  let rel = toRel(pos);
  var o: FigureOut;
  o.pos = frame.viewProj * vec4f(rel, 1.0);
  o.n = normal;
  o.c = colour;
  o.shade = cloudShade(rel, model.u.xyz, 0.0);
  o.rel = rel;
  return o;
}

@fragment
fn figureFs(v: FigureOut) -> @location(0) vec4f {
  let n = toEcef(normalize(v.n));
  let s = sunShadow(v.rel, n);
  let k = modelLight(n, model.u.xyz, s, model.params.x);
  let warm = lampSpill(v.rel, n);
  let colour = v.c * (k * cloudDim(v.shade) + vec3f(0.62, 0.35, 0.13) * warm);
  return vec4f(groundHaze(colour, v.rel, model.u.xyz, model.params.x), 1.0);
}

// The residents' contact shadows (TownMesh.setFootShadows): a soft dark ellipse on the ground under each figure,
// stretched away from the sun by the game (view/engine/life.ts). Multiplied into what is drawn under it.
struct FootOut {
  @builtin(position) pos: vec4f,
  @location(0) uv: vec2f,
  @location(1) a: f32,
};

@vertex
fn footVs(@location(0) pos: vec3f, @location(1) uv: vec2f, @location(2) a: f32) -> FootOut {
  var o: FootOut;
  o.pos = frame.viewProj * vec4f(toRel(pos), 1.0);
  o.uv = uv;
  o.a = a;
  return o;
}

@fragment
fn footFs(v: FootOut) -> @location(0) vec4f {
  let a = v.a * (1.0 - smoothstep(0.25, 1.0, length(v.uv)));
  return vec4f(mix(vec3f(1.0), vec3f(0.42, 0.46, 0.58), a), 1.0);
}

// Grid of windows on a wall: columns centred on the wall, one row per floor below the eaves. aw, az: pixel footprint in
// metres along s and z; once windows get that small the grid turns into its average coverage. Returns (cover, id, the
// place across the window -0.5..0.5, the place up it 0..1).
fn windows(s: f32, len: f32, z: f32, top: f32, aw: f32, az: f32, floorH: f32, sill: f32, wh: f32, ww: f32, sp: f32) -> vec4f {
  let n = select(0.0, floor((len - 1.4 - ww) / sp) + 1.0, len >= ww + 1.4);
  let fl = floor(z / floorH);
  if (n < 1.0 || fl * floorH + sill + wh > top - 0.25) {
    return vec4f(0.0, -1.0, 0.0, 0.0);
  }
  let start = (len - (n - 1.0) * sp) * 0.5;
  let c = clamp(floor((s - start) / sp + 0.5), 0.0, n - 1.0);
  let id = fl * 31.0 + c;
  let dx = abs(s - start - c * sp);
  let zl = z - fl * floorH;
  let mx = 1.0 - smoothstep(ww * 0.5 - aw, ww * 0.5 + aw, dx);
  let mz = smoothstep(sill - az, sill + az, zl) * (1.0 - smoothstep(sill + wh - az, sill + wh + az, zl));
  let far = smoothstep(0.25, 0.6, max(aw / ww, az / wh));
  return vec4f(mix(mx * mz, 0.7 * ww * wh / (sp * floorH), far), id, (s - start - c * sp) / ww, (zl - sill) / wh);
}

fn lampLevel(kind: f32) -> f32 {
  return select(select(select(model.lamp.z, model.lamp.y, kind < 2.5), model.lamp.x, kind < 1.5), 0.0, kind < 0.5);
}

fn lampWindow(id: f32, lamp: f32, width: f32, finish: i32) -> f32 {
  let kind = floor(lamp + 0.01);
  let share = select(select(1.0, 0.85, kind < 2.5), 0.65, kind < 1.5);
  let h = fract(sin(id * 12.9898 + fract(lamp) * 311.7 + width * 7.13) * 43758.5453);
  let loss = f32(finish & 63) / 63.0;
  let occupied = step(h, share * (1.0 - loss));
  return occupied * select(1.0, 0.0, loss >= 1.0);
}

// Window grid of a facade: floor height, sill, window height, width (xyzw) and spacing (w of the second, 0: none).
fn grid(p: i32, f: vec4f) -> array<vec4f, 2> {
  switch p {
    case 1: { return array(vec4f(3.0, 0.9, 1.25, 1.0), vec4f(2.6)); }
    case 2: { return array(vec4f(3.8, 1.0, 2.0, 1.3), vec4f(3.0)); }
    case 3: { return array(vec4f(100.0, 2.2, clamp(f.z - 3.4, 1.4, 4.0), 0.9), vec4f(3.4)); }
    case 5: { return array(vec4f(4.5, 2.0, 1.6, 2.4), vec4f(3.4)); }
    case 6: { return array(vec4f(3.5, 1.2, 1.3, 0.55), vec4f(2.2)); }
    case 9: { return array(vec4f(3.0, 0.9, 1.0, 0.85), vec4f(2.4)); }
    default: { return array(vec4f(0.0), vec4f(0.0)); }
  }
}

// Where the window column under s is centred (the same grid as windows()).
fn windowCentre(s: f32, len: f32, ww: f32, sp: f32) -> f32 {
  let n = select(0.0, floor((len - 1.4 - ww) / sp) + 1.0, len >= ww + 1.4);
  let start = (len - (n - 1.0) * sp) * 0.5;
  return start + clamp(floor((s - start) / sp + 0.5), 0.0, max(n - 1.0, 0.0)) * sp;
}

// A door at the middle of the wall (dk 1 door, 2 gate): the ground-floor window columns that would touch it are left
// out whole (by the column's centre, so a window is never cut by the door); ww, sp: the facade's window width and spacing.
fn nearDoor(dk: i32, z: f32, f: vec4f, ww: f32, sp: f32) -> bool {
  let dw = select(1.0, 2.6, dk == 2);
  let dh = select(2.0, 2.5, dk == 2);
  let reach = dw * 0.5 + 0.12 + (ww + 0.27) * 0.5; // the door's frame and the window's own
  return dk > 0 && abs(windowCentre(f.x, f.y, ww, sp) - f.y * 0.5) < reach && z < dh + 0.4;
}

// Dark seams every "period" metres of x, gone once they get thinner than a pixel.
fn seams(x: f32, ax: f32, period: f32) -> f32 {
  let f = fract(x / period);
  return smoothstep(0.8, 0.9, f) * (1.0 - smoothstep(0.2, 0.5, ax / period));
}

fn doorway(dx: f32, z: f32, aw: f32, az: f32, w: f32, h: f32) -> f32 {
  return (1.0 - smoothstep(w * 0.5 - aw, w * 0.5 + aw, dx)) * (1.0 - smoothstep(h - az, h + az, z));
}

// Bevel and grain follow the length of a log or plank. Filter each scale separately.
fn timber(along: f32, across: f32, width: f32, pixel: f32) -> f32 {
  let fade = 1.0 - smoothstep(0.10, 0.48, pixel / width);
  if (fade <= 0.0) { return 1.0; }
  let course = across / width;
  let t = fract(course);
  let bevel = smoothstep(0.0, 0.28, t) * (1.0 - smoothstep(0.78, 1.0, t));
  let plank = hash2(vec2f(floor(course), 5.0)) - 0.5;
  var brightness = 0.80 + 0.25 * bevel + 0.12 * plank;
  if (pixel < 0.055) {
    let grain = vnoise(vec2f(along * 1.6, across * 27.0 + 0.36 * sin(along * 3.2 + course)));
    brightness += 0.16 * (grain - 0.5) * (1.0 - smoothstep(0.012, 0.055, pixel));
  }
  return mix(1.0, brightness, fade);
}

// The roof mesh has no UVs. Its horizontal contour gives the direction of a row of shingles.
fn shingles(xy: vec2f, z: f32, n: vec3f, pixel: f32) -> f32 {
  let fade = 1.0 - smoothstep(0.035, 0.18, pixel);
  if (fade <= 0.0 || dot(n.xy, n.xy) < 0.01) { return 1.0; }
  let row = z / 0.42;
  let u = dot(xy, normalize(vec2f(-n.y, n.x))) / 0.38 + 0.5 * floor(row);
  let tone = hash2(floor(vec2f(u, row))) - 0.5;
  let lip = smoothstep(0.72, 1.0, fract(row));
  let joint = 1.0 - smoothstep(0.01, 0.07 + pixel, 0.5 - abs(fract(u) - 0.5));
  return 1.0 + fade * (0.18 * tone + 0.05 - 0.21 * lip - 0.17 * joint);
}

// Cobble joints in world space, so neighbouring surfaces (a junction apron) line up.
fn cobbles(xy: vec2f, axy: f32) -> f32 {
  var q = xy / 0.42;
  q.x += 0.5 * (floor(q.y) - 2.0 * floor(floor(q.y) / 2.0));
  let f = abs(fract(q) - 0.5);
  let joints = 0.24 * smoothstep(0.36, 0.47, max(f.x, f.y));
  let stone = 0.14 * (hash2(floor(q)) - 0.5);
  return (joints + stone) * (1.0 - smoothstep(0.15, 0.5, axy / 0.42));
}

// Two wheel ruts at 27 % of the half width either side of the centre line.
fn ruts(f: vec4f, ay: f32) -> f32 {
  let r = abs(abs(f.y) - abs(f.z) * 0.27);
  return 0.14 * (1.0 - smoothstep(0.18, 0.38 + ay, r));
}

// Coursed fieldstone / rubble masonry for plinths and stair cheeks; flat stone surfaces use fine grain.
fn masonry(s: f32, z: f32, xy: vec2f, n: vec3f, aw: f32, az: f32, axy: f32) -> f32 {
  if (abs(n.z) >= 0.5) {
    let fade = 1.0 - smoothstep(0.08, 0.4, axy);
    let g = (vnoise(xy * 7.5) - 0.5) * 0.12 + (vnoise(xy * 23.0) - 0.5) * 0.06;
    return 1.0 + g * fade;
  }
  let pixel = max(aw, az);
  let fade = 1.0 - smoothstep(0.08, 0.36, pixel / 0.26);
  if (fade <= 0.0) { return 1.0; }
  let rowH = 0.26;
  let row = floor(z / rowH);
  let rf = fract(z / rowH);
  let rowAlt = abs(row - 2.0 * floor(row * 0.5));
  let stoneW = 0.52 * (0.88 + 0.24 * hash2(vec2f(row, 11.0)));
  let u = s / stoneW + 0.5 * rowAlt;
  let colId = floor(u);
  let cf = fract(u);
  let hJoint = 1.0 - smoothstep(0.0, 0.11 + az / rowH, min(rf, 1.0 - rf));
  let vJoint = 1.0 - smoothstep(0.0, 0.08 + aw / stoneW, min(cf, 1.0 - cf));
  let mortar = max(hJoint, vJoint);
  let stoneTone = (hash2(vec2f(colId, row)) - 0.5) * 0.20;
  var grain = 0.0;
  if (pixel < 0.08) {
    grain = (vnoise(vec2f(s * 6.5, z * 9.0)) - 0.5) * 0.10 * (1.0 - smoothstep(0.015, 0.08, pixel));
  }
  return 1.0 + fade * (stoneTone + grain - 0.22 * mortar);
}

// Multi-scale organic earth/turf variation for graded terraces and draped ground pads.
fn earthGrain(xy: vec2f, axy: f32) -> f32 {
  let fade = 1.0 - smoothstep(0.25, 1.2, axy);
  if (fade <= 0.0) { return 1.0; }
  let broad = (vnoise(xy * 0.45) - 0.5) * 0.14;
  let mid = (vnoise(xy * 1.8) - 0.5) * 0.16;
  let fine = (vnoise(xy * 11.0) - 0.5) * 0.12 * (1.0 - smoothstep(0.025, 0.14, axy));
  return 1.0 + fade * (broad + mid + fine);
}

fn road(c0: vec3f, code: i32, f: vec4f, z: f32, xy: vec2f, aw: f32, ay: f32, az: f32, axy: f32) -> vec3f {
  var col = c0;
  let w = abs(f.z);
  let e = abs(f.y) / max(w * 0.5, 1e-3); // 0 on the centre line, 1 at the edge
  if (code == 30) {
    return col * mix(1.0, 0.8, smoothstep(0.5, 1.0, e));
  }
  if (code >= 35) {
    // junction aprons (roadJunctions.ts): f.x is the place in the shoulder band of the nearest road reaching it
    col *= 1.0 - 0.22 * smoothstep(0.0, 1.0, clamp(f.x, 0.0, 1.0));
    if (code == 35) {
      col *= 1.0 - ruts(f, ay);
    } else if (code == 36) {
      col *= 1.0 - cobbles(xy, axy);
    }
    return col;
  }
  col *= mix(1.0, 0.78, smoothstep(0.82, 1.0, e));
  if (code == 31 && f.z > 0.0) {
    col *= 1.0 - ruts(f, ay);
  } else if (code == 32) {
    col *= 1.0 - cobbles(xy, axy);
  } else if (code == 33) {
    col *= 1.0 - 0.24 * seams(f.x, aw, 0.3);
  } else if (code == 34) {
    let course = floor(z / 0.5);
    col *= 1.0 - 0.2 * max(seams(z, az, 0.5), seams(f.x + 0.6 * (course - 2.0 * floor(course / 2.0)), aw, 1.2));
  }
  return col;
}

// Anchored to the town, so smoke stains spread out of the same hot spots as a
// roof burns. Only damaged faces sample noise. Above the eaves the burnt edge
// follows individual shingle rows, below them soot runs in vertical streaks.
fn fireScar(col: vec3f, v: VsOut, n: vec3f, p: i32, damage: i32, pixel: f32) -> vec3f {
  let loss = f32(damage & 63) / 63.0;
  let stone = f32(damage / 64) * 0.5;
  let roof = p == 7 || (n.z > 0.45 && v.z > 1.8);
  let high = select(smoothstep(0.0, 3.2, v.z), smoothstep(0.0, max(0.5, v.f.z), v.z), v.f.z > 0.5);
  let along = dot(v.xy, vec2f(n.y, -n.x)) + dot(v.xy, n.xy) * 0.37;
  let uv = select(vec2f(along, v.z * 0.46), v.xy, roof);
  let broad = vnoise(uv * 0.48);
  let near = 1.0 - smoothstep(0.08, 0.45, pixel);
  var grain = 0.5;
  if (near > 0.0) {
    grain = mix(0.5, vnoise(uv * vec2f(3.1, 2.4)), near);
  }
  let heat = 0.67 * broad + 0.33 * grain + select(0.22 * high - 0.11, 0.21, roof);
  let stress = loss * (0.78 + 0.34 * loss);
  let spread = heat + stress - 1.07;
  let burn = smoothstep(-0.2, 0.16, spread) * smoothstep(0.0, 0.23, loss);
  let scorch = smoothstep(-0.47, 0.01, spread) * sqrt(loss);
  let coal = mix(vec3f(0.11, 0.091, 0.085), vec3f(0.21, 0.20, 0.195), stone);
  let ash = smoothstep(0.58, 0.87, grain) * smoothstep(0.04, 0.45, spread);
  var base = col * mix(vec3f(1.0), vec3f(0.68, 0.52, 0.43), scorch);
  base = mix(base, coal * (0.56 + 0.8 * broad) + col * 0.19 + vec3f(0.15, 0.14, 0.13) * ash, burn);
  if (near > 0.0 && burn > 0.05) {
    if (roof) {
      // Broken rows expose the dark lining, with narrow splintered rims.
      let tangent = vec2f(-n.y, n.x);
      let axis = select(vec2f(1.0, 0.0), tangent * inverseSqrt(max(0.001, dot(tangent, tangent))), dot(tangent, tangent) > 0.01);
      let row = select(v.xy.y, v.z, abs(n.z) < 0.99) / 0.42;
      let tile = vec2f(dot(v.xy, axis) / 0.38 + 0.5 * floor(row), row);
      let torn = hash2(floor(tile));
      let missing = smoothstep(0.47, 0.78, spread + 0.48 * torn) * smoothstep(0.05, 0.46, torn);
      let rim = smoothstep(0.76, 0.97, fract(row) + 0.18 * (grain - 0.5));
      base = mix(base, vec3f(0.034, 0.028, 0.025) + rim * vec3f(0.16, 0.116, 0.073), near * missing * burn);
    } else {
      // Wood splits with the grain. Masonry opens in stepped fractures.
      let band = floor(v.z / 0.3);
      let slit = abs(fract(v.z / 0.3 + 0.1 * (grain - 0.5)) - 0.5);
      let crack = abs(fract(along * 0.51 + 0.12 * floor(band * 0.5) + 0.25 * grain) - 0.5);
      let cut = 1.0 - smoothstep(0.008, 0.045 + pixel, mix(slit, crack, stone));
      base *= 1.0 - 0.75 * cut * near * burn;
    }
  }
  return base;
}

@fragment
fn fs(v: VsOut) -> @location(0) vec4f {
  let z = v.z;
  // derivatives first: they need uniform control flow
  let aw = max(fwidth(v.f.x), 1e-4);
  let az = max(fwidth(z), 1e-4);
  let ay = max(fwidth(v.f.y), 1e-4);
  let axy = max(max(fwidth(v.xy.x), fwidth(v.xy.y)), 1e-4);
  let surface = i32(v.f.w + 0.5);
  let wornApproach = (surface & 63) == 40;
  let stoneRibbon = (surface & 63) == 41;
  let code = select(select(surface & 63, 32, stoneRibbon), 30, wornApproach);
  let isRoad = code >= 30 && code < 38;
  let dk = select(0, code / 10, code < 30); // 1 door, 2 gate
  let p = code - dk * 10;
  var col = v.c;
  var shingleGrain = 1.0;
  let n = normalize(v.n);
  if (wornApproach) {
    // Sparse flecks of soil meet the grass outside the compacted centre. Local metres keep the verge still.
    let across = abs(v.f.y) * 2.0 / max(v.f.z, 0.01);
    let coarse = vnoise(v.xy * 3.8);
    let fine = mix(vnoise(v.xy * 15.0), 0.5, smoothstep(0.03, 0.16, axy));
    if (across > 0.63 + 0.36 * coarse + 0.17 * fine) { discard; }
  }
  if (isRoad) {
    col = road(v.c, code, v.f, z, v.xy, aw, ay, az, axy);
    // All ground ribbons (including the cap discs) have a small irregular verge, in metres.
    // The highest point is still the specified road width. Bridge decks stay intact.
    let groundRibbon = code == 30 || code == 31 || stoneRibbon;
    if (!wornApproach && (groundRibbon || code >= 35) && axy < 0.45) {
      let width = max(abs(v.f.z), 0.01);
      let nearRim = select(abs(v.f.y) * 2.0 / width, v.f.x, code >= 35);
      if (nearRim > 0.72) {
        let grains = 0.62 * vnoise(v.xy * 3.6) + 0.38 * vnoise(v.xy * 0.9);
        let fade = 1.0 - smoothstep(0.13, 0.45, axy);
        let rough = select(min(0.22, width * 0.09) / (width * 0.5), 0.22, code >= 35);
        if (nearRim > 1.0 - fade * rough * (0.18 + 0.82 * grains)) { discard; }
      }
    }
    // The same colours and grain everywhere. Weather and the common building light are applied below.
    if ((code == 30 || code == 31 || code == 35 || code == 37) && axy < 0.5) {
      // Earth continues across junction aprons, regardless of each road's direction.
      let dirt = vnoise(v.xy * 1.35) - 0.5;
      let grit = (vnoise(v.xy * 13.0) - 0.5) * (1.0 - smoothstep(0.025, 0.12, axy));
      col *= 1.0 + (0.22 * dirt + 0.17 * grit) * (1.0 - smoothstep(0.16, 0.5, axy));
    }
  } else if (code == 38) {
    col *= masonry(v.f.x, z, v.xy, n, aw, az, axy);
  } else if (code == 39) {
    col *= earthGrain(v.xy, axy);
  }
  let g = grid(p, v.f);
  let sp = g[1].x;
  if (p == 9 || p == 4) {
    col *= timber(v.f.x, z, select(0.32, 0.3, p == 9), max(aw, az));
  } else if (p == 7) {
    shingleGrain = shingles(v.xy, z, n, max(axy, az));
    col *= shingleGrain;
  } else if (p == 8) {
    col *= timber(z, v.f.x, 0.28, max(aw, az));
  }
  var warm = 0.0;
  if (sp > 0.0 && !nearDoor(dk, z, v.f, g[0].w, sp)) {
    // glass inside a light frame 0.1 m wide with a deeper sill; the panes darken up into the lintel's shade and are
    // parted by two glazing bars, which go once they are thinner than a pixel
    let win = windows(v.f.x, v.f.y, z, v.f.z, aw, az, g[0].x, g[0].y, g[0].z, g[0].w, sp);
    let glass = win.x;
    let fr = windows(v.f.x, v.f.y, z, v.f.z, aw, az, g[0].x, g[0].y - 0.17, g[0].z + 0.27, g[0].w + 0.2, sp).x;
    let upright = 1.0 - smoothstep(0.03, 0.03 + aw, abs(win.z) * g[0].w);
    let cross = 1.0 - smoothstep(0.03, 0.03 + az, abs(win.w - 0.6) * g[0].z);
    let bars = max(upright, cross) * (1.0 - smoothstep(0.03, 0.1, max(aw, az)));
    let trim = vec3f(0.95, 0.92, 0.84);
    let facing = max(dot(toEcef(n), normalize(-v.rel)), 0.0);
    let sky = (1.0 - facing) * (1.0 - facing);
    let pane = mix(vec3f(0.36, 0.44, 0.50), vec3f(0.14, 0.19, 0.25), clamp(win.w, 0.0, 1.0))
      + vec3f(0.23, 0.28, 0.32) * sky * model.params.x;
    col = mix(col, mix(col, trim, 0.6), max(fr - glass, 0.0));
    col = mix(col, mix(pane, mix(pane, trim, 0.55), bars), glass);
    let lamp = lampLevel(floor(v.lamp + 0.01));
    if (win.y >= 0.0 && lamp > 0.01 && model.params.x < 0.8 && max(aw, az) < 0.26 && v.f.z > z) {
      // Soft spill onto the sill and timber around a lit pane. Both passes use the
      // same window seed/activity; no extra lights or bloom pass for an unlit house.
      let below = (0.26 - win.w) * g[0].z;
      let across = win.z * g[0].w;
      let pool = vec2f(across * 1.55, below * select(2.45, 1.25, below > 0.0));
      warm = 0.64 * lamp * lampWindow(win.y, v.lamp, v.f.y, surface / 64) *
        (1.0 - smoothstep(0.10, 0.26, max(aw, az))) *
        (1.0 - smoothstep(0.22, 1.15, length(pool))) * (1.0 - glass) *
        (1.0 - smoothstep(0.43, 0.8, model.params.x));
    }
  }
  if (dk > 0) {
    let dw = select(1.0, 2.6, dk == 2);
    let dh = select(2.0, 2.5, dk == 2);
    let dx = abs(v.f.x - v.f.y * 0.5);
    let leaf = doorway(dx, z, aw, az, dw, dh);
    let fr = doorway(dx, z, aw, az, dw + 0.24, dh + 0.12);
    var wood = vec3f(0.36, 0.25, 0.16) * timber(z, v.f.x, 0.18, max(aw, az));
    if (dk == 2) {
      wood *= 1.0 - 0.35 * (1.0 - smoothstep(0.03, 0.06 + aw, dx)); // the seam between the two leaves
    }
    col = mix(col, mix(col, vec3f(0.95, 0.92, 0.84), 0.5), max(fr - leaf, 0.0));
    col = mix(col, wood, leaf);
  }
  if (surface >= 64 && code != 39) {
    let finish = surface / 64;
    let wear = f32((finish >> 8) & 63) / 63.0;
    if (wear > 0.0) {
      // Sun-bleached pigment and damp streaks, without the torn shingles of fire damage.
      let grain = vnoise(v.xy * 0.24 + vec2f(v.z * 0.13));
      let risingDamp = (1.0 - smoothstep(0.0, 2.8, z)) * 0.34;
      let fade = min(0.78, pow(wear, 0.74) * (0.44 + risingDamp + 0.25 * grain));
      let dull = dot(col, vec3f(0.21, 0.72, 0.07));
      col = mix(col, dull * vec3f(0.75, 0.80, 0.75), fade);
    }
    if ((finish & 63) != 0) {
      col = fireScar(col, v, n, p, finish & 255, max(az, axy));
    }
  }
  // The packed road bed sheds snow before its verge, with even less in worn wheel ruts. Roofs lose a thin
  // layer to wind and slippage, faster on steep and equator-facing sides. Earth pads use the ground's depth.
  let up = smoothstep(0.12, 0.45, n.z);
  col *= 1.0 - weather.ground.y * weather.townE.w * mix(0.08, 0.2, up);
  var depth = weather.ground.x;
  var snowUp = smoothstep(0.22, 0.64, n.z);
  if (isRoad) {
    let roadWidth = max(abs(v.f.z), 0.01);
    let edgeFrom = select(0.82, 0.50, code == 30);
    let ribbonShoulder = (abs(v.f.y) * 2.0 / roadWidth - edgeFrom) / (1.0 - edgeFrom);
    let verge = smoothstep(0.0, 1.0, select(ribbonShoulder, v.f.x, code >= 35));
    let wear = select(0.0, ruts(v.f, ay) / 0.14, code == 31 || code == 35);
    let rough = (vnoise(v.xy * 0.53) - 0.5) * 0.012 * (1.0 - smoothstep(0.35, 0.9, axy));
    depth = max(0.0, depth - mix(0.034, 0.009, verge) - 0.016 * wear + rough) * 0.69;
    snowUp *= 0.97 - 0.10 * wear;
  } else if (code == 39) {
    snowUp = smoothstep(0.5, 0.8, n.z);
  } else {
    let equatorSide = max(0.0, -n.y * sign(model.u.z));
    let shed = 0.009 + 0.014 * (1.0 - clamp(n.z, 0.0, 1.0)) + 0.005 * equatorSide;
    depth = max(0.0, depth - select(0.005, shed, p == 7));
  }
  let snow = snowShare(v.xy, snowUp, depth, axy);
  let night = deepNight(dot(model.u.xyz, frame.sun.xyz));
  // Keep small grooves under the snow, without making a fresh roof look bare or
  // flattening the ash-blue roof and its wooden eaves into one material.
  col = mix(col, weather.snowCol.rgb * mix(1.0, shingleGrain, 0.24 + 0.30 * night), snow);
  let nEcef = toEcef(n);
  let s = sunShadow(v.rel, nEcef);
  var k = modelLight(nEcef, model.u.xyz, s, model.params.x);
  if (abs(n.z) < 0.5 && !isRoad && code != 39) {
    // What the open sky does not reach: walls darken towards the ground and under the eaves (a facade's f.z is the
    // height of its top).
    let base = mix(0.78, 1.0, smoothstep(0.0, 2.5, z));
    let nightContact = mix(0.55, 1.0, smoothstep(0.02, 0.82, z));
    k *= mix(base, nightContact, night);
    if (p > 0 && p != 7 && v.f.z > 0.5) {
      let belowEave = v.f.z - z;
      let eave = mix(0.8, 1.0, smoothstep(0.0, 0.6, belowEave));
      let nightEave = mix(0.58, 1.0, smoothstep(0.0, 0.73, belowEave));
      k *= mix(eave, nightEave, night);
    }
  }
  let colour = col * (k * cloudDim(v.shade) + vec3f(1.0, 0.53, 0.21) * warm +
    vec3f(0.62, 0.35, 0.13) * lampSpill(v.rel, nEcef));
  return vec4f(groundHaze(colour, v.rel, model.u.xyz, model.params.x), 1.0);
}

// Window light: only the glass of lit buildings, added on top (blending one, one). Each window of a building is lit or
// not by a hash of the window and the building's seed, so a house never shows every window lit.
@fragment
fn lampFs(v: VsOut) -> @location(0) vec4f {
  let z = v.z;
  let aw = max(fwidth(v.f.x), 1e-4);
  let az = max(fwidth(z), 1e-4);
  let kind = floor(v.lamp + 0.01);
  let on = lampLevel(kind);
  let surface = i32(v.f.w + 0.5);
  let code = surface & 63;
  let dk = select(0, code / 10, code < 30);
  let p = code - dk * 10;
  let g = grid(p, v.f);
  let sp = g[1].x;
  if (on < 0.01 || sp <= 0.0 || code >= 30 || nearDoor(dk, z, v.f, g[0].w, sp)) {
    discard;
  }
  let w = windows(v.f.x, v.f.y, z, v.f.z, aw, az, g[0].x, g[0].y, g[0].z, g[0].w, sp);
  let a = w.x * on * lampWindow(w.y, v.lamp, v.f.y, surface / 64);
  if (a < 0.01) {
    discard;
  }
  return vec4f(vec3f(1.0, 0.72, 0.38) * a, 0.0);
}

// Lightweight fragment shader for distant town chunks (>= 320 m): skips fine procedural textures,
// glazing bars, doorways, lamp spill and out-of-range shadow sampling.
@fragment
fn farFs(v: VsOut) -> @location(0) vec4f {
  let surface = i32(v.f.w + 0.5);
  let code = surface & 63;
  let isRoad = code >= 30 && code < 38;
  let dk = select(0, code / 10, code < 30);
  let p = code - dk * 10;
  let n = normalize(v.n);
  var col = v.c;

  var glow = vec3f(0.0);
  let g = grid(p, v.f);
  if (!isRoad && g[1].x > 0.0 && abs(n.z) < 0.5) {
    let winShare = clamp(0.7 * g[0].w * g[0].z / (g[1].x * max(g[0].x, 1.0)), 0.0, 0.35);
    let pane = vec3f(0.24, 0.30, 0.36);
    col = mix(col, pane, winShare * 0.65);
    let lamp = lampLevel(floor(v.lamp + 0.01));
    if (lamp > 0.01 && model.params.x < 0.85) {
      let lit = 0.45 * lamp * (1.0 - smoothstep(0.4, 0.85, model.params.x));
      glow = vec3f(1.0, 0.72, 0.36) * winShare * lit;
    }
  }

  let up = smoothstep(0.12, 0.45, n.z);
  col *= 1.0 - weather.ground.y * weather.townE.w * mix(0.08, 0.2, up);
  let snow = smoothstep(0.22, 0.64, n.z) * smoothstep(0.04, 0.28, weather.ground.x);
  col = mix(col, weather.snowCol.rgb, snow);

  let nEcef = toEcef(n);
  let dist2 = dot(v.rel, v.rel);
  var s = 1.0;
  if (dist2 < frame.shadowData.w * frame.shadowData.w) {
    s = sunShadow(v.rel, nEcef);
  }
  let k = modelLight(nEcef, model.u.xyz, s, model.params.x);
  let colour = col * k * cloudDim(v.shade) + glow;
  return vec4f(groundHaze(colour, v.rel, model.u.xyz, model.params.x), 1.0);
}
