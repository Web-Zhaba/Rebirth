import { describe, expect, it } from "vitest";
import { buildView, defaultCamera, type CameraState } from "../camera/camera";
import { ecefToGeodetic } from "../geo/ellipsoid";
import { lngLatToTile, tileAt } from "../geo/mercator";
import { buildNodeVertices, GRID_VERTS, NODE_FLOATS, nodeOrigin } from "./nodeMesh";
import { aboveHorizon, DEFAULT_TAU, MAX_ZOOM, NodeCache, nodeDistance, outOfView, screenSpaceError, selectNodes, type HeightRanges, type SelectView } from "./quadtree";

const flat: HeightRanges = { range: () => ({ min: 0, max: 0, z: 11 }) };
const opts = { tau: DEFAULT_TAU, maxZoom: MAX_ZOOM, maxNodes: 4000 };

function selectView(s: Partial<CameraState>): SelectView {
  const v = buildView({ ...defaultCamera(), ...s }, 1280, 720, () => 0);
  const g = ecefToGeodetic(v.eye);
  return { ...v, eyeLat: g.lat, eyeLng: g.lng, eyeAlt: g.h };
}

type T = { z: number; x: number; y: number };
const isAncestor = (a: T, b: T) => a.z < b.z && b.x >> (b.z - a.z) === a.x && b.y >> (b.z - a.z) === a.y;

describe("quadtree selection", () => {
  it("never selects a node together with its ancestor", () => {
    for (const s of [
      { lat: 47.2692, lng: 11.4041, distance: 9000, pitch: 75, heading: 40 },
      { lat: 45, lng: 20, distance: 12_000_000, pitch: 0 },
      { lat: 60, lng: 179.99, distance: 20, pitch: 60 },
    ]) {
      const sel = selectNodes(selectView(s), new NodeCache(), flat, new Set(), opts);
      expect(sel.nodes.length).toBeGreaterThan(0);
      for (const a of sel.nodes) for (const b of sel.nodes) expect(isAncestor(a, b)).toBe(false);
    }
  });

  it("goes to the deepest level under a street-level camera, across the antimeridian", () => {
    // Pitched to the horizon: the view runs on east past the antimeridian, half a kilometre away.
    const sel = selectNodes(selectView({ lat: 60, lng: 179.99, distance: 20, pitch: 80, heading: 90 }), new NodeCache(), flat, new Set(), opts);
    const t = tileAt(179.99, 60, MAX_ZOOM);
    expect(sel.nodes.some((n) => n.z === MAX_ZOOM && n.x === t.x && n.y === t.y)).toBe(true);
    // Looking east, the other side of the antimeridian (x near 0) is drawn too.
    expect(sel.nodes.some((n) => n.x < 2 ** n.z / 4)).toBe(true);
    expect(sel.nodes.length).toBeLessThan(1000);
  });

  it("keeps the far globe coarse and culls the far side", () => {
    const sel = selectNodes(selectView({ lat: 45, lng: 20, distance: 12_000_000, pitch: 0 }), new NodeCache(), flat, new Set(), opts);
    expect(Math.max(...sel.nodes.map((n) => n.z))).toBeLessThanOrEqual(6);
    expect(sel.nodes.length).toBeLessThan(400);
    for (const n of sel.nodes.filter((n) => n.z >= 3)) {
      const anti = lngLatToTile(-160, -45, n.z);
      expect(n.x === Math.floor(anti.x) && n.y === Math.floor(anti.y)).toBe(false);
    }
  });

  it("refines more where the camera is closer", () => {
    const near = selectNodes(selectView({ lat: 47.27, lng: 11.4, distance: 2000 }), new NodeCache(), flat, new Set(), opts);
    const far = selectNodes(selectView({ lat: 47.27, lng: 11.4, distance: 200_000 }), new NodeCache(), flat, new Set(), opts);
    expect(Math.max(...near.nodes.map((n) => n.z))).toBeGreaterThan(Math.max(...far.nodes.map((n) => n.z)));
  });

  it("holds a split while the error stays above tau * 0.75 (hysteresis)", () => {
    const cache = new NodeCache();
    const v1 = selectView({ lat: 47.27, lng: 11.4, distance: 3000 });
    const s1 = selectNodes(v1, cache, flat, new Set(), opts);
    const s2 = selectNodes(v1, cache, flat, s1.split, opts);
    expect(s2.nodes.map((n) => n.key)).toEqual(s1.nodes.map((n) => n.key));
    // Back off 15 %: a fresh selection merges some nodes, one that remembers last frame keeps them split.
    const v2 = selectView({ lat: 47.27, lng: 11.4, distance: 3000 * 1.15 });
    const fresh = selectNodes(v2, new NodeCache(), flat, new Set(), opts);
    const held = selectNodes(v2, cache, flat, s1.split, opts);
    expect(held.split.size).toBeGreaterThan(fresh.split.size);
  });

  it("never exceeds maxNodes even on wide high-resolution views with unknown heights and casters", () => {
    const unknown: HeightRanges = { range: () => null };
    const poses: [Partial<CameraState>, number, number, number][] = [
      [{ lat: 59.12, lng: 37.92, h: 150, distance: 150, pitch: 80, heading: 25 }, 2000, 1113, 1020],
      [{ lat: 55.75, lng: 37.62, h: 120, distance: 300, pitch: 78, heading: 140 }, 2560, 1440, 1020],
      [{ lat: 47.27, lng: 11.4, h: 800, distance: 500, pitch: 80, heading: 60 }, 3840, 2160, 1020],
      [{ lat: 45.98, lng: 7.67, h: 2500, distance: 1200, pitch: 75, heading: 0 }, 2560, 1440, 250],
    ];
    for (const [s, w, h, cap] of poses) {
      const view = buildView({ ...defaultCamera(), ...s }, w, h, () => s.h ?? 0);
      const g = ecefToGeodetic(view.eye);
      const sv: SelectView = { ...view, eyeLat: g.lat, eyeLng: g.lng, eyeAlt: g.h };
      const tg = ecefToGeodetic(view.target);
      const casters = { at: { eye: view.target, eyeLat: tg.lat, eyeLng: tg.lng, eyeAlt: tg.h }, radius: 4000 };
      const sel = selectNodes(sv, new NodeCache(), unknown, new Set(), {
        tau: DEFAULT_TAU,
        maxZoom: MAX_ZOOM,
        maxNodes: cap,
        casters,
        regionalFloor: cap === 250 ? (z) => z < 8 : undefined,
      });
      expect(sel.nodes.length).toBeLessThanOrEqual(cap);
      expect(sel.nodes.length).toBeGreaterThan(0);
    }
  });

  it("measures screen-space error falling with distance", () => {
    const cache = new NodeCache();
    const t = tileAt(11.4, 47.27, 12);
    const node = cache.get(12, t.x, t.y);
    const e1 = screenSpaceError(node, selectView({ lat: 47.27, lng: 11.4, distance: 5000 }));
    const e2 = screenSpaceError(node, selectView({ lat: 47.27, lng: 11.4, distance: 50_000 }));
    expect(e1 / e2).toBeGreaterThan(5);
  });
});

describe("ellipsoid horizon", () => {
  it("keeps potential summits across the antimeridian, including unknown pages and the parent morph", () => {
    const v = selectView({ lat: 0, lng: 179, distance: 2 });
    const cache = new NodeCache();
    const t = tileAt(-179.2, 0, 12); // ~200 km: a 5 km peak is visible, sea level is not
    const parent = cache.get(12, t.x, t.y);
    const n = cache.child(parent, 0);
    expect(aboveHorizon(n, v)).toBe(true);
    parent.hmax = n.hmax = 0;
    expect(aboveHorizon(n, v)).toBe(false);
    expect(aboveHorizon(n, v, true)).toBe(true);
    parent.hmax = 5000;
    expect(aboveHorizon(n, v)).toBe(true);
    parent.hmax = 0;
    n.hmax = 5000;
    expect(aboveHorizon(n, v)).toBe(true);
  });

  it("keeps the eye's horizon at both high and low latitudes", () => {
    for (const lat of [-80, 0, 80]) {
      const v = selectView({ lat, lng: 0, distance: 1000 });
      // A 1 km eye sees sea level ~113 km away. The whole near tile is visible.
      for (const [offset, visible] of [[0.98, true], [1.5, false]] as const) {
        const t = tileAt(0, lat + offset, 14);
        const n = new NodeCache().get(14, t.x, t.y);
        n.hmax = 0;
        expect(aboveHorizon(n, v)).toBe(visible);
      }
    }
  });

  it("bounds grazing terrain work without cutting the visible plain", () => {
    const s = { ...defaultCamera(), lat: 59.12, lng: 37.92, h: 150, distance: 150, pitch: 80 };
    const view = buildView(s, 1920, 1080, () => s.h);
    const g = ecefToGeodetic(view.eye);
    const v = { ...view, eyeLat: g.lat, eyeLng: g.lng };
    const at = { eye: view.target, eyeLat: s.lat, eyeLng: s.lng, eyeAlt: s.h };
    const plain: HeightRanges = { range: (z) => ({ min: 120, max: 180, z: Math.min(z, 11) }) };
    const { nodes } = selectNodes(v, new NodeCache(), plain, new Set(), { ...opts, maxNodes: 1020, casters: { at, radius: 4000 } });
    // The old 25 km inset selected 895 grids, reaching more than 1100 km behind the horizon.
    expect(nodes.length).toBeLessThan(650);
    expect(Math.max(...nodes.map((n) => n.dist))).toBeLessThan(120_000);
    for (const km of [0, 1, 5, 10, 15]) {
      expect(nodes.some((n) => {
        const t = tileAt(s.lng, s.lat + km / 111, n.z);
        return t.x === n.x && t.y === n.y;
      })).toBe(true);
    }
  });
});

describe("hull culling", () => {
  // Every grid vertex of the node at the heights it may be drawn at, eye-relative.
  function inView(z: number, x: number, y: number, v: SelectView, heights: number[]): boolean {
    const origin = nodeOrigin(z, x, y);
    const verts = new Float32Array(NODE_FLOATS);
    buildNodeVertices(z, x, y, origin, verts);
    const tx = v.tanHalfY * v.aspect;
    const ty = v.tanHalfY;
    for (let k = 0; k < GRID_VERTS; k++)
      for (const h of heights) {
        const p = [0, 1, 2].map((a) => origin[a] + verts[k * 8 + a] + verts[k * 8 + 4 + a] * h - v.eye[a]);
        const dot = (q: readonly number[]) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
        const zz = dot(v.forward);
        if (zz >= v.near && Math.abs(dot(v.right)) <= zz * tx && Math.abs(dot(v.up)) <= zz * ty) return true;
      }
    return false;
  }

  const views: Partial<CameraState>[] = [
    { lat: 56.26, lng: 41.87, distance: 120, pitch: 65, heading: 30 },
    { lat: 56.26, lng: 41.87, distance: 600, pitch: 75, heading: 200 },
    { lat: 47.2692, lng: 11.4041, distance: 9000, pitch: 75, heading: 40 },
    { lat: -33.9, lng: 18.4, distance: 2200, pitch: 0 },
    { lat: 60, lng: 179.99, distance: 400, pitch: 80, heading: 90 },
  ];

  it("drops only nodes with no vertex in view", () => {
    const hills: HeightRanges = { range: () => ({ min: 0, max: 900, z: 11 }) };
    let dropped = 0;
    for (const s of views) {
      const v = selectView(s);
      const cache = new NodeCache();
      selectNodes(v, cache, hills, new Set(), opts); // bounds of the nodes the walk reached
      const c = lngLatToTile(s.lng!, s.lat!, 17);
      for (let z = 4; z <= 17; z++)
        for (let dy = -3; dy <= 3; dy++)
          for (let dx = -3; dx <= 3; dx++) {
            const n = 2 ** z;
            const x = (((Math.floor(c.x / 2 ** (17 - z)) + dx) % n) + n) % n;
            const y = Math.floor(c.y / 2 ** (17 - z)) + dy;
            if (y <= 0 || y >= n - 1) continue;
            const node = cache.get(z, x, y);
            if (!outOfView(node, v)) continue;
            dropped++;
            expect(inView(z, x, y, v, [node.hmin, node.hmax, (node.hmin + node.hmax) / 2])).toBe(false);
          }
    }
    expect(dropped).toBeGreaterThan(200);
  });

  it("leaves a low camera with few nodes, none of them out of view", () => {
    const v = selectView(views[0]);
    const sel = selectNodes(v, new NodeCache(), flat, new Set(), opts);
    expect(sel.nodes.length).toBeLessThan(90);
    for (const n of sel.nodes) expect(outOfView(n, v)).toBe(false);
  });

  it("keeps nodes out of view around the shadow casters' point", () => {
    const s = views[0];
    const v = selectView(s);
    const target = buildView({ ...defaultCamera(), ...s }, 1280, 720, () => 0).target;
    const g = ecefToGeodetic(target);
    const at = { eye: target, eyeLat: g.lat, eyeLng: g.lng, eyeAlt: g.h };
    const plain = selectNodes(v, new NodeCache(), flat, new Set(), opts);
    const kept = selectNodes(v, new NodeCache(), flat, new Set(), { ...opts, casters: { at, radius: 20_000 } });
    expect(kept.nodes.length).toBeGreaterThan(plain.nodes.length);
    for (const n of kept.nodes) if (outOfView(n, v)) expect(nodeDistance(n, at)).toBeLessThanOrEqual(20_000);
  });
});
