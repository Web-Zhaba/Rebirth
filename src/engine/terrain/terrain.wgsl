#include "frame"
#include "atmosphere"
#include "weather"
#include "shadow"
#include "light"
#include "water"

// Globe terrain: one instanced draw, an instance per selected quadtree node. Node i's chunk-table entry carries its
// origin relative to the eye (f64 subtraction on the CPU, stored f32), its vertex slot, its height page and the page
// its parent would draw with (the geomorph target, terrain/morph.ts).

struct Node {
  rel: vec4f,   // xyz node origin - eye (m), w skirt depth (m)
  uv: vec4f,    // own page: xy uv of the node's corner, z uv scale, w page texel size at the equator (m)
  puv: vec4f,   // the parent's page, same layout
  morph: vec4f, // x base height hb of the vertices (m, as drawn), y cell at the equator x K (0 = never morph), z lo, w hi
  pole: vec3f,  // cap apex (the pole at the cap height) relative to the origin: z > 0 north cap on the top edge,
                // z < 0 south cap on the bottom edge, 0 no cap (z0, never drawn as a leaf, gets the north one only)
  apexH: f32,   // the cap height (m, as drawn)
  info: vec4u,  // x page layer (NO_PAGE = none), y vertex slot, z node zoom, w parent page layer
  drape: vec4f, // drape page (bake/drape.ts): xy uv of the node's corner, z uv scale, w the layer's bits (NO_PAGE = none)
  ov: array<vec4f, 3>, // overlay levels near to far (overlay/overlayRaster.ts): xy the node's corner in level uv, z its
                        // size, w 1 = drawn
};

@group(1) @binding(0) var<storage, read> nodes: array<Node>;
@group(1) @binding(1) var<storage, read> verts: array<vec4f>; // per slot: GRID_VERTS x (position, up)
@group(1) @binding(2) var heights: texture_2d_array<f32>;
@group(1) @binding(3) var drapes: texture_2d_array<f32>;
@group(1) @binding(4) var drapeSampler: sampler;
@group(1) @binding(5) var overlays: texture_2d_array<f32>;
@group(1) @binding(6) var cover: texture_2d_array<u32>; // the drape pages' vegetation class ids (bake/drape.ts rasterCover)

const GRID: u32 = ${GRID}u;
const DRAPE_SIZE: i32 = ${DRAPE_SIZE};
const WOOD: u32 = ${WOOD}u; // cover ids (world/forestMix.ts COVER_TABLE): the wood, the range of the wetlands
const WET_LO: u32 = ${WET_LO}u;
const WET_HI: u32 = ${WET_HI}u;
const ALPINE = ${ALPINE}; // linear atlas colours of the height belts (world/biome.ts C.fell, C.rock, C.ice)
const ROCK = ${ROCK};
const SNOW = ${SNOW};
const GRID_VERTS: u32 = GRID * GRID;
const NO_PAGE: u32 = 0xffffffffu;
const DEM: f32 = 256.0;
const NIGHT_AMBIENT = vec3f(0.07, 0.085, 0.13);
// The atlas palette is made for a flat, unlit map: scaled so a mid-morning sun, sky light and the tone map give back
// about the palette colour on flat ground.
const DRAPE_GAIN = 0.6;
// Aerial perspective on the ground is thinned against the sky's: the game wants the town and the next hills crisp and
// in the atlas colours, with haze only building up over tens of kilometres.
const GROUND_AIR = 0.12;
// The game's drawings keep their palette colours like on the old flat map (they are a map, not paint on the ground);
// at night they dim only this far, so a tool preview stays readable.
const OVERLAY_NIGHT = 0.45;
// Snow and ice are brighter than the atlas: they must read white under the same light.
const SNOW_GAIN = 0.8;

// Bilinear height from a bordered page, centre convention: line-by-line copy of bake/terrarium.ts samplePage.
fn pageHeight(layer: u32, uv: vec2f) -> f32 {
  let regional = u32(layer) < ${REGIONAL_LAYERS}u;
  let p = uv * DEM + select(0.5, 1.0, regional);
  let i0 = clamp(vec2i(floor(p)), vec2i(0), vec2i(256));
  let f = clamp(p - vec2f(i0), vec2f(0.0), vec2f(1.0));
  let l = i32(layer);
  let a = textureLoad(heights, i0, l, 0).r;
  let b = textureLoad(heights, i0 + vec2i(1, 0), l, 0).r;
  let c = textureLoad(heights, i0 + vec2i(0, 1), l, 0).r;
  let d = textureLoad(heights, i0 + vec2i(1, 1), l, 0).r;
  if(regional){return select(d+(c-d)*(1.0-f.x)+(b-d)*(1.0-f.y),a+(b-a)*f.x+(c-a)*f.y,f.x+f.y<=1.0);}
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

// Drawn height in source metres, with negative terrain clamped to the sea-level datum.
fn drawnHeight(layer: u32, uv: vec2f) -> f32 {
  if (layer == NO_PAGE) {
    return 0.0;
  }
  return max(pageHeight(layer, uv), 0.0) * frame.params.x;
}

fn gridUv(r: vec4f, ij: vec2u) -> vec2f {
  return r.xy + vec2f(ij) * (r.z / f32(GRID - 1u));
}

fn skirtSource(k: u32) -> u32 {
  let e = k / GRID;
  let t = k % GRID;
  switch e {
    case 0u: { return t; }
    case 1u: { return t * GRID + GRID - 1u; }
    case 2u: { return (GRID - 1u) * GRID + t; }
    default: { return t * GRID; }
  }
}

// Grid vertex ij on the parent's surface, node-local (relative to the origin at base height hb).
fn parentPoint(node: Node, ij: vec2u) -> vec3f {
  let base = (node.info.y * GRID_VERTS + ij.y * GRID + ij.x) * 2u;
  return verts[base].xyz + verts[base + 1u].xyz * (drawnHeight(node.info.w, gridUv(node.puv, ij)) - node.morph.x);
}

// What differs per vertex only. The page uvs are affine in `nl` and the layers are the node's own, so the fragment
// stage takes them from the chunk table (pageUv): a vertex carries 12 floats to it instead of 28.
struct VsOut {
  @builtin(position) pos: vec4f,
  @location(0) rel: vec3f,
  @location(1) up: vec3f,
  @location(2) nl: vec2f, // across the node 0..1: page and overlay uv are affine in it, like mercator
  @location(3) morph: f32,
  @location(4) cap: f32, // 0 on the edge row, 1 at the pole
  @location(5) capH: f32, // drawn height of the vertex, for the cap's albedo
  @location(6) @interpolate(flat) node: u32,
};

// uv in a page of the point `nl` across a node: `r` is the page's rectangle in the chunk table (gridUv per pixel).
fn pageUv(r: vec4f, nl: vec2f) -> vec2f {
  return r.xy + nl * r.z;
}

@vertex
fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> VsOut {
  return vertex(vi, ii);
}

// The sun's shadow map pass (shadow/shadowMap.ts): the same surface, projected from the sun.
@vertex
fn shadowVs(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> @builtin(position) vec4f {
  return frame.shadowCast * vec4f(vertex(vi, ii).rel, 1.0);
}

fn vertex(vi: u32, ii: u32) -> VsOut {
  let node = nodes[ii];
  var g = vi;
  var skirt = 0.0;
  var cap = 0u;
  if (vi >= GRID_VERTS) {
    let k = vi - GRID_VERTS;
    g = skirtSource(k);
    skirt = 1.0;
    let e = k / GRID;
    if ((e == 0u && node.pole.z > 0.0) || (e == 2u && node.pole.z < 0.0)) {
      cap = 1u;
    }
  }
  let ij = vec2u(g % GRID, g / GRID);
  let base = (node.info.y * GRID_VERTS + g) * 2u;
  let local = verts[base].xyz;
  let up = verts[base + 1u].xyz;
  let uv = gridUv(node.uv, ij);
  let dh = drawnHeight(node.info.x, uv) - node.morph.x;

  // Same order as frame/chunkTable.ts shaderRelative: (origin - eye) + local, then the height along the normal.
  var rel = node.rel.xyz + local + up * (dh - skirt * node.rel.w);

  // Geomorph towards the parent grid by this vertex's own screen-space error (terrain/morph.ts).
  var m = 0.0;
  if (node.morph.y > 0.0) {
    let err = node.morph.y * length(up.xy) / max(length(rel), 1e-3);
    m = clamp((node.morph.w - err) / (node.morph.w - node.morph.z), 0.0, 1.0);
  }
  if (m > 0.0) {
    let odd = ij & vec2u(1u);
    var a = ij;
    var b = ij;
    if (odd.x == 1u && odd.y == 0u) {
      a = ij - vec2u(1u, 0u);
      b = ij + vec2u(1u, 0u);
    } else if (odd.x == 0u && odd.y == 1u) {
      a = ij - vec2u(0u, 1u);
      b = ij + vec2u(0u, 1u);
    } else if (odd.x == 1u && odd.y == 1u) {
      a = vec2u(ij.x + 1u, ij.y - 1u);
      b = vec2u(ij.x - 1u, ij.y + 1u);
    }
    let goal = 0.5 * (parentPoint(node, a) + parentPoint(node, b));
    rel += m * (goal - (local + up * dh));
  }

  // Polar cap: the north (south) skirt becomes a fan from the edge row to one apex shared by every cap node, so the
  // fans of neighbours close on each other.
  var drawnH = dh + node.morph.x;
  if (cap != 0u) {
    rel = node.rel.xyz + node.pole;
    drawnH = node.apexH;
  }

  var o: VsOut;
  o.pos = frame.viewProj * vec4f(rel, 1.0);
  o.rel = rel;
  o.up = up;
  o.morph = m;
  o.nl = vec2f(ij) / f32(GRID - 1u);
  o.node = ii;
  o.cap = 0.0;
  o.capH = drawnH;
  if (cap != 0u) {
    // The fan repeats the edge row's page uv towards the pole: shade it flat, height from the geometry.
    o.up = vec3f(0.0, 0.0, sign(node.pole.z));
    o.cap = 1.0;
  }
  return o;
}

fn lodTint(z: u32) -> vec3f {
  let k = f32(z % 6u) / 6.0;
  return 0.5 + 0.5 * cos(6.2831 * (k + vec3f(0.0, 0.33, 0.67)));
}

fn heightTexel(l: i32, x: i32, y: i32) -> f32 {
  return textureLoad(heights, vec2i(x, y), l, 0).r;
}

// Raw height (m), east/north gradient and local convexity from the same five DEM samples. The bilinear samples
// share texels (a 4 x 4 block without its corners), so they are read once: 12 loads, not 20.
fn surface(layer: u32, uv: vec2f, texM: f32, cosLat: f32) -> vec4f {
  let p = uv * DEM + select(0.5, 1.0, layer < ${REGIONAL_LAYERS}u);
  let i0 = clamp(vec2i(floor(p)), vec2i(0), vec2i(256));
  let f = clamp(p - vec2f(i0), vec2f(0.0), vec2f(1.0));
  let l = i32(layer);
  let xw = max(i0.x - 1, 0);
  let x1 = i0.x + 1;
  let xe = min(i0.x + 2, 257);
  let yn = max(i0.y - 1, 0);
  let y1 = i0.y + 1;
  let ys = min(i0.y + 2, 257);
  // the two rows of the point across four columns, then the rows above and below across the middle two
  let a0 = heightTexel(l, xw, i0.y);
  let a1 = heightTexel(l, i0.x, i0.y);
  let a2 = heightTexel(l, x1, i0.y);
  let a3 = heightTexel(l, xe, i0.y);
  let b0 = heightTexel(l, xw, y1);
  let b1 = heightTexel(l, i0.x, y1);
  let b2 = heightTexel(l, x1, y1);
  let b3 = heightTexel(l, xe, y1);
  let rowA = mix(a1, a2, f.x);
  let rowB = mix(b1, b2, f.x);
  let rowN = mix(heightTexel(l, i0.x, yn), heightTexel(l, x1, yn), f.x);
  let rowS = mix(heightTexel(l, i0.x, ys), heightTexel(l, x1, ys), f.x);
  let h = select(mix(rowA, rowB, f.y),
    select(b2+(b1-b2)*(1.0-f.x)+(a2-b2)*(1.0-f.y), a1+(a2-a1)*f.x+(b1-a1)*f.y, f.x+f.y<=1.0),
    layer < ${REGIONAL_LAYERS}u);
  let hw = max(mix(mix(a0, a1, f.x), mix(b0, b1, f.x), f.y), 0.0);
  let he = max(mix(mix(a2, a3, f.x), mix(b2, b3, f.x), f.y), 0.0);
  let hn = max(mix(rowN, rowA, f.y), 0.0);
  let hs = max(mix(rowB, rowS, f.y), 0.0);
  let span = 2.0 * texM * cosLat;
  // Suppress the curvature estimate in the outer texel, where one of the neighbours is clamped.
  let edge = min(uv, 1.0 - uv);
  let edgeFade = clamp(min(edge.x, edge.y) * DEM, 0.0, 1.0);
  let curve = (4.0 * max(h, 0.0) - (hw + he + hn + hs)) * edgeFade;
  return vec4f(h, vec3f(he - hw, hn - hs, curve) / span); // page v grows south
}

// Mountains, from the real height (m), the slope (deg) and |latitude| (deg): above the
// treeline the land turns to alpine meadow, above the snowline to lasting snow (off the steepest faces); steep slopes
// are bare rock at any height. The drape's biome colour holds below.
fn treeline(lat: f32) -> f32 {
  return 3900.0 * clamp((72.0 - lat) / 52.0, 0.0, 1.0); // ~3900 m in the tropics, ~1950 m at 46 deg, none past 72
}

fn snowline(lat: f32) -> f32 {
  // every 10 deg from the equator: highest in the dry subtropics, down to sea level near the poles
  var k = array<f32, 10>(5000.0, 5200.0, 5600.0, 5800.0, 4400.0, 2800.0, 2000.0, 1300.0, 400.0, 0.0);
  let t = clamp(lat / 10.0, 0.0, 8.999);
  let i = u32(t);
  return mix(k[i], k[i + 1u], t - f32(i));
}

// The snow line is a band, not a contour. Exposed ridges and equator-facing walls lose snow;
// sheltered runs keep it farther down the mountain. Low slopes keep the atlas palette.
fn heightBelts(albedo: vec3f, h: f32, slope: f32, lat: f32, land: f32,
               gradient: vec2f, curve: f32, grain: f32, strata: f32) -> vec4f {
  let alpine = smoothstep(-100.0, 390.0, h - treeline(abs(lat)) + grain * 90.0);
  let ridge = clamp(curve * 3.2, -1.0, 1.0);
  let equatorFace = clamp(clamp(lat / 16.0, -1.0, 1.0) * gradient.y, -0.75, 0.75);
  let exposure = ridge * 140.0 + equatorFace * 150.0;
  let rock = smoothstep(27.0, 44.0, slope + alpine * (3.0 + 5.0 * ridge) + grain * 8.0) * land;
  let snow = smoothstep(-205.0, 165.0, h - snowline(abs(lat)) + 75.0 - exposure + grain * 84.0) *
    (1.0 - smoothstep(35.0, 54.0, slope + ridge * 7.0 + grain * 7.0)) * land;
  var c = mix(albedo, ALPINE * DRAPE_GAIN, alpine * land);
  let mineral = clamp(0.52 + 0.38 * ridge + 0.62 * grain + 0.11 * equatorFace, 0.0, 1.0);
  let slate = mix(vec3f(0.047, 0.059, 0.073), vec3f(0.152, 0.139, 0.112), mineral);
  // Bedding is visible only in the exposed rock: neither the snow nor the valley floor is striped.
  let stone = mix(ROCK * DRAPE_GAIN, slate, max(alpine, smoothstep(40.0, 61.0, slope))) *
    (vec3f(1.0) + strata * vec3f(0.39, 0.31, 0.22));
  c = mix(c, stone, rock);
  let snowTint = mix(vec3f(0.76, 0.87, 0.98), vec3f(1.03, 1.02, 1.0), clamp(0.60 + 0.38 * ridge + 0.36 * grain, 0.0, 1.0));
  return vec4f(mix(c, SNOW * SNOW_GAIN * 1.13 * snowTint, snow), max(alpine * land * 0.55, rock * (1.0 - snow)));
}

// Sample the periodic slope volume without the water's time offsets. Each period divides the
// 2048 m eye wrap. Mips flatten the slope and return height to its neutral value (128/255)
// before we skip a band, so the ground stays still while zooming through the patch scales.
fn grainBand(p: vec3f, period: f32, foot: f32) -> vec4f {
  let band = waveAt(p, period, foot);
  return vec4f(band.xyz, band.a - 128.0 / 255.0);
}

fn groundGrain(rel: vec3f, foot: f32) -> vec4f {
  let p = rel + frame.night.yzw;
  var grain = grainBand(p, 512.0, foot);
  if (foot < 64.0) {
    grain += grainBand(p + vec3f(3.0, 27.0, 5.0), 64.0, foot) * 0.78;
  }
  if (foot < 8.0) {
    grain += grainBand(p + vec3f(1.0, 3.0, 6.0), 8.0, foot) * 0.62;
  }
  if (foot < 1.0) {
    grain += grainBand(p, 1.0, foot) * 0.50;
  }
  if (foot < 0.125) {
    grain += grainBand(p, 0.125, foot) * 0.39;
  }
  return grain;
}

// Short glints on soil and expanding rings on open water. Each patch has its
// own clock and picks a new impact point each cycle, away from the cell edge.
fn rainImpact(xy: vec2f, water: f32, foot: f32) -> f32 {
  let grid = xy * 1.65;
  let cell = floor(grid);
  let seed = fract(vec3f(cell.xyx) * vec3f(0.1031, 0.11369, 0.13787));
  let phase = fract(dot(seed, seed.yzx + 33.33));
  let clock = weather.frontWind.z * (1.3 + phase) + phase * 19.0;
  let h = fract(seed + floor(clock) * vec3f(0.75488, 0.56984, 0.43829));
  let rand = fract((h.xxy + h.yzz) * (h.zyx + 31.32));
  let age = fract(clock);
  let r = length(fract(grid) - (0.25 + 0.50 * rand.xy));
  let width = clamp(foot * 1.65, 0.014, 0.055);
  let radius = mix(0.11, 0.22, water) * sqrt(age);
  let ring = 1.0 - smoothstep(0.0, width, abs(r - radius));
  let bead = (1.0 - smoothstep(0.0, 0.055, r)) * (1.0 - smoothstep(0.0, 0.16, age));
  let fade = 1.0 - smoothstep(0.0, mix(0.29, 0.95, water), age);
  let activeDrop = smoothstep(rand.z, rand.z + 0.12, weather.townN.w * 1.12);
  return activeDrop * (bead + ring * fade * mix(0.42, 0.85, water));
}

@fragment
fn fs(v: VsOut) -> @location(0) vec4f {
  let foot = length(fwidth(v.rel)); // ground width of the pixel (m); derivatives need uniform control flow
  let range = length(v.rel);
  let showMaterials = frame.params.y <= 0.5;
  let up = normalize(v.up);
  // The node's pages (VsOut): height, the parent's, the drape.
  let layer = nodes[v.node].info.x;
  let player = nodes[v.node].info.w;
  let dlayer = bitcast<u32>(nodes[v.node].drape.w);
  let duv = pageUv(nodes[v.node].drape, v.nl);
  // Lowland green until the drape page arrives; the height belts below shape both.
  var albedo = vec3f(0.16, 0.27, 0.10);
  var water = 0.0;
  var woodMask = 0.0;
  var lit = 0.0; // how much of the ground the tool's highlight covers (frame.params.w, frame/frameUniforms.ts HIGHLIGHT)
  if (dlayer != NO_PAGE) {
    let d = textureSampleLevel(drapes, drapeSampler, duv, i32(dlayer), 0.0);
    albedo = d.rgb * DRAPE_GAIN;
    water = d.a;
    let mode = u32(frame.params.w + 0.5);
    if (mode != 0u || (range > 12000.0 && frame.eye.w < 180000.0)) {
      let id = textureLoad(cover, clamp(vec2i(duv * f32(DRAPE_SIZE)), vec2i(0), vec2i(DRAPE_SIZE - 1)), i32(dlayer), 0).r;
      woodMask = select(0.0, 1.0, id == WOOD);
      if (mode != 0u) {
        let wet = select(0.0, 1.0, id >= WET_LO && id <= WET_HI);
        lit = select(select(max(wet, water), water, mode == 2u), woodMask, mode == 1u);
      }
    }
  }

  var n = up;
  var h = 0.0;
  var slope = 0.0;
  var gradient = vec2f(0.0);
  var curve = 0.0;
  if (layer != NO_PAGE) {
    let uv = pageUv(nodes[v.node].uv, v.nl);
    let puv = pageUv(nodes[v.node].puv, v.nl);
    let morph = v.morph > 0.0 && player != layer && player != NO_PAGE;
    let capK = smoothstep(0.0, 0.05, v.cap);
    let ex = frame.params.x;
    if (water == 1.0) {
      // Fully covered water uses the globe normal. Keep the DEM height for weather and haze.
      h = pageHeight(layer, uv);
      if (morph) {
        h = mix(h, pageHeight(player, puv), v.morph);
      }
      h = mix(h, v.capH / ex, capK);
    } else {
      let cosLat = max(length(up.xy), 0.01);
      var s = surface(layer, uv, nodes[v.node].uv.w, cosLat);
      if (morph) {
        s = mix(s, surface(player, puv, nodes[v.node].puv.w, cosLat), v.morph);
      }
      h = mix(s.x, v.capH / ex, capK);
      gradient = s.yz * (1.0 - capK);
      curve = s.w * (1.0 - capK);
      slope = degrees(atan(length(gradient)));
      let east = normalize(vec3f(-up.y, up.x, 0.0));
      let north = cross(up, east);
      n = normalize(up - east * gradient.x * ex - north * gradient.y * ex);
    }
  }
  if (dlayer == NO_PAGE && layer != NO_PAGE && h <= 0.0) {
    water = 1.0;
    albedo = vec3f(0.015, 0.05, 0.11);
  }
  var grain = vec4f(0.0);
  var relief = 0.0;
  if (water < 1.0) {
    if (foot < 105.0 && showMaterials) {
      // Reuse the same mip-filtered material sample for ledges, snow edges and small ground detail.
      grain = groundGrain(v.rel, foot) * (1.0 - smoothstep(36.0, 105.0, foot));
    }
    let lat = degrees(asin(clamp(up.z, -1.0, 1.0)));
    var strata = 0.0;
    if (showMaterials && slope > 24.0 && foot < 42.0) {
      // Mineral joints follow locally sheared rock fabric, not elevation contours. Mip-filtered
      // solid noise cuts out sections of each joint; nothing changes the mesh or silhouette.
      // Integer shears retain the 2048 m wrap of the eye-stable ECEF material coordinates.
      let p = v.rel + frame.night.yzw;
      let fabric = grainBand(vec3f(p.x + p.z, p.y - p.x, p.z), 256.0, foot * 1.7);
      let joints = grainBand(vec3f(p.x - p.y, p.y + 2.0*p.z, p.z), 64.0, foot * 2.4);
      let seam = 1.0 - smoothstep(0.013, 0.085, abs(fabric.a + 0.37 * joints.a));
      let broken = smoothstep(-0.13, 0.23, grain.a + 0.5 * joints.a);
      strata = (0.32 * fabric.a - 0.62 * seam * broken) * (1.0 - smoothstep(5.0, 24.0, foot));
    }
    let belts = heightBelts(albedo, h, slope, lat, 1.0 - water, gradient, curve, grain.a, strata);
    albedo = belts.rgb;
    relief = belts.a;
  }
  n = normalize(mix(n, up, water));

  // The weather on the ground (sky/weather.wgsl): wet earth darkens, snow lies on what is flat enough, ice
  // closes the water.
  let gw = groundWeather(v.rel, h);
  let ice = 0.8 * smoothstep(0.15, 0.8, gw.z) * water;
  var snow = 0.0;
  if (any(gw > vec3f(0.0))) {
    albedo *= 1.0 - 0.3 * gw.y * (1.0 - water);
    if (gw.x > 0.0 && water < 1.0) {
      // Hollows and pole-facing slopes retain the last thin snow; the effect subsides under a deep pack.
      let equatorSlope = max(0.0, sign(up.z) * gradient.y);
      let retention = clamp(1.0 - 0.7 * equatorSlope - 1.4 * curve, 0.60, 1.23);
      let depth = gw.x * retention;
      // Even a deep local snowpack does not plate an entire cliff in white. A convex
      // shoulder sheds snow earlier; a concave couloir of the same inclination holds it.
      let shoulder = clamp(curve * 7.0, -1.0, 1.0);
      let shedding = smoothstep(22.0, 46.0, slope + 8.0 * shoulder + 2.5 * equatorSlope + 4.0 * grain.a);
      let exposedStone = smoothstep(0.12, 0.55, relief);
      let catchSnow = smoothstep(0.5, 0.8, dot(n, up)) * (1.0 - exposedStone * shedding);
      snow = snowShare(townXY(v.rel), catchSnow, depth, foot) * (1.0 - water);
      albedo = mix(albedo, srgbToLinear(weather.snowCol.rgb) * SNOW_GAIN, snow);
    }
    n = normalize(mix(n, up, ice));
  }

  // The game's drawings (premultiplied, linear): the finest overlay level that covers the point.
  var ov = vec4f(0.0);
  for (var l = 0; l < 3; l++) {
    let lv = nodes[v.node].ov[l];
    let ouv = lv.xy + v.nl * lv.z;
    if (lv.w > 0.0 && all(ouv >= vec2f(0.0)) && all(ouv <= vec2f(1.0))) {
      ov = textureSampleLevel(overlays, drapeSampler, ouv, l, 0.0);
      break;
    }
  }
  water *= 1.0 - ov.a;
  if (frame.params.y > 0.5) {
    // Blends towards the parent level's tint as the vertex morphs: smooth colours mean no pops.
    let zoom = nodes[v.node].info.z;
    let tint = mix(lodTint(zoom), lodTint(zoom + 5u), clamp(v.morph, 0.0, 1.0));
    albedo = mix(albedo, srgbToLinear(weather.iceCol.rgb) * SNOW_GAIN, ice);
    albedo = mix(albedo, tint * 0.5, 0.6);
  }

  let light = sunLightAt(up);
  let shadow = sunShadow(v.rel, n);
  var iceColour = srgbToLinear(weather.iceCol.rgb) * SNOW_GAIN * vec3f(0.69, 0.85, 0.96);
  if ((water < 1.0 || ice > 0.0) && foot < 105.0 && showMaterials) {
    let strength = mix(1.0, 0.35 + relief * 0.33, smoothstep(2500.0, 9000.0, range));
    if (water == 1.0) {
      grain = groundGrain(v.rel, foot) * (1.0 - smoothstep(36.0, 105.0, foot));
    }
    let detail = grain * strength;
    let variation = clamp(detail.a, -0.75, 0.75);
    // Warm dry tufts against cool hollows. Snow keeps only a faint blue cast in the hollows.
    let tint = mix(vec3f(0.66, 0.38, 0.16), vec3f(0.12, 0.08, 0.03), snow);
    albedo *= vec3f(1.0) + tint * variation;
    // Perturb the lighting normal only, leaving shadow bias, snow cover and the coastline stable.
    let tangent = detail.xyz - n * dot(n, detail.xyz);
    n = normalize(n - tangent * mix(0.185 + 0.21 * relief, 0.095, snow) * (1.0 - water));
    iceColour *= vec3f(1.0) + vec3f(0.55, 0.36, 0.24) * variation;
  }
  // Procedural Canopy Micro-Relief (LOD4): forested terrain keeps crown texture out to the horizon.
  if (woodMask > 0.5 && water < 1.0 && showMaterials && range > 12000.0 && frame.eye.w < 180000.0) {
    let canopyFade = smoothstep(12000.0, 35000.0, range) * (1.0 - smoothstep(100000.0, 180000.0, frame.eye.w));
    let p = v.rel + frame.night.yzw;
    var canopy = grainBand(p, 512.0, foot);
    if (foot < 64.0) {
      canopy += grainBand(p + vec3f(11.0, 37.0, 7.0), 64.0, foot) * 0.68;
    }
    let crownAmp = clamp(canopy.a, -0.65, 0.65) * canopyFade * (1.0 - snow * 0.55);
    albedo *= vec3f(1.0) + vec3f(0.14, 0.20, 0.09) * crownAmp - vec3f(0.04, 0.02, 0.04) * canopyFade * (1.0 - snow * 0.6);
    let cTangent = canopy.xyz - n * dot(n, canopy.xyz);
    n = normalize(n - cTangent * (0.24 * canopyFade * (1.0 - snow * 0.5)));
  }
  let sun = frame.sun.w * max(dot(n, frame.sun.xyz), 0.0) * shadow;
  // Narrow gullies gather less sky light; open ridges keep the fill. Fade at map distances.
  let cavity = clamp(-curve * 4.0, 0.0, 1.0) * relief * (1.0 - smoothstep(35.0, 140.0, foot));
  let sky = 0.35 * (0.6 + 0.4 * dot(n, up)) * (1.0 - 0.44 * cavity) * vec3f(0.55, 0.65, 0.85);
  let solar = dot(up, frame.sun.xyz);
  let low = 1.0 - smoothstep(0.10, 0.34, solar);
  var groundLight = sunTintLinear(up) * sun * (light + 0.25 * low * (1.0 - light)) +
    sky * light * (1.0 - 0.26 * low) + lowGroundLight(n, up, cavity) * (1.0 - light);
  groundLight += vec3f(0.44, 0.19, 0.055) * lampSpill(v.rel, n);
  var c = albedo * groundLight;
  if (water > 0.0 && showMaterials) {
    let view = -v.rel / max(range, 0.001);
    let liquid = shadeWater(v.rel, up, view, foot, light, shadow, duv, nodes[v.node].drape.z, dlayer, nodes[v.node].info.z);
    c = mix(c, liquid, water);
  }
  if (ice > 0.0 && frame.params.y <= 0.5) {
    c = mix(c, iceColour * groundLight, ice);
  }

  let alt = max(h, 0.0) * frame.params.x;
  // Only the orbital aerial perspective changes; the local ground's direct,
  // ambient, reflected and cloud-shadow lighting remains exactly as before.
  var airSource = vec3f(light);
  let orbital = orbitalAirWeight();
  if (orbital > 0.0) {
    airSource = mix(airSource, orbitalAirSource(alt + 6000.0, solar), orbital);
  }
  c = applyAirRgb(c, GROUND_AIR * opticalDepth(range, frame.eye.w, alt), airSource);
  let cloudLight = cloudDim(cloudShade(v.rel, up, foot));
  var out = groundHaze(toneMap(c) * cloudLight, v.rel, up, light);

  if (weather.townN.w > 0.0 && range < 24.0 && foot < 0.05) {
    let impact = rainImpact(townXY(v.rel), water, foot);
    let fade = (1.0 - smoothstep(10.0, 24.0, range)) * (1.0 - smoothstep(0.012, 0.05, foot));
    out += vec3f(0.44, 0.52, 0.59) * impact * fade * (0.25 + 0.75 * light) * (1.0 - ice);
  }
  out = mix(out, frame.highlight.rgb, lit * frame.highlight.a);
  if (ov.a > 0.0) {
    let paint = pow(ov.rgb / ov.a, vec3f(1.0 / 2.2)) * mix(OVERLAY_NIGHT, 1.0, light);
    out = mix(out, paint, ov.a);
  }
  return vec4f(out, 1.0);
}
