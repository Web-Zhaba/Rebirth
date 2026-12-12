import { describe, expect, it } from "vitest";
import type { VectorTile } from "@mapbox/vector-tile";
import { makeFrame } from "./frame";
import { lngLatToTile } from "./mercator";
import {
  buildingPieces,
  clipPolylineToDiscs,
  dedupeFoundations,
  inDiscs,
  joinBuildings,
  matchStreetName,
  parseOldWorldTile,
  ringArea,
  ringCentroid,
  segmentDiscInterval,
  tilePointToLngLat,
  tilesForDiscs,
  type XY,
} from "./oldworld";

const sq = (x: number, y: number, s: number): XY[] => [
  [x, y],
  [x + s, y],
  [x + s, y + s],
  [x, y + s],
];

describe("oldworld geometry", () => {
  it("area and centroid", () => {
    const r = sq(2, 4, 10);
    expect(ringArea(r)).toBeCloseTo(100);
    const [cx, cy] = ringCentroid(r);
    expect(cx).toBeCloseTo(7);
    expect(cy).toBeCloseTo(9);
  });

  it("point in disc union", () => {
    const discs = [
      { x: 0, y: 0, r: 5 },
      { x: 20, y: 0, r: 5 },
    ];
    expect(inDiscs(3, 0, discs)).toBe(true);
    expect(inDiscs(22, 1, discs)).toBe(true);
    expect(inDiscs(10, 0, discs)).toBe(false);
  });

  it("segment-circle interval", () => {
    const d = { x: 0, y: 0, r: 5 };
    const iv = segmentDiscInterval([-10, 0], [10, 0], d)!;
    expect(iv[0]).toBeCloseTo(0.25);
    expect(iv[1]).toBeCloseTo(0.75);
    expect(segmentDiscInterval([-10, 6], [10, 6], d)).toBeNull();
    expect(segmentDiscInterval([1, 0], [2, 0], d)).toEqual([0, 1]);
  });

  it("clips a polyline exactly to a disc", () => {
    const out = clipPolylineToDiscs(
      [
        [-10, 0],
        [10, 0],
      ],
      [{ x: 0, y: 0, r: 5 }],
    );
    expect(out).toHaveLength(1);
    expect(out[0][0][0]).toBeCloseTo(-5);
    expect(out[0][1][0]).toBeCloseTo(5);
  });

  it("clips across a union and splits when leaving", () => {
    const line: XY[] = [
      [-10, 0],
      [40, 0],
    ];
    const two = clipPolylineToDiscs(line, [
      { x: 0, y: 0, r: 5 },
      { x: 20, y: 0, r: 5 },
    ]);
    expect(two).toHaveLength(2);
    const overlap = clipPolylineToDiscs(line, [
      { x: 0, y: 0, r: 6 },
      { x: 8, y: 0, r: 6 },
    ]);
    expect(overlap).toHaveLength(1);
    expect(overlap[0][0][0]).toBeCloseTo(-6);
    expect(overlap[0][overlap[0].length - 1][0]).toBeCloseTo(14);
  });

  it("keeps a bent polyline continuous", () => {
    const out = clipPolylineToDiscs(
      [
        [-3, 0],
        [0, 0],
        [0, 3],
      ],
      [{ x: 0, y: 0, r: 10 }],
    );
    expect(out).toHaveLength(1);
    expect(out[0]).toHaveLength(3);
  });

  it("dedupes by osm key and by centroid", () => {
    const a = { id: "a", ring: sq(0, 0, 10), area: 100, osm: "7" };
    const b = { id: "b", ring: sq(50, 50, 10), area: 100, osm: "7" };
    const c = { id: "c", ring: sq(0.2, 0.2, 10), area: 100 };
    const d = { id: "d", ring: sq(30, 0, 10), area: 100 };
    expect(dedupeFoundations([a, b, c, d]).map((f) => f.id)).toEqual(["a", "d"]);
  });

  it("matches street names by proximity", () => {
    const named = [{ name: "Lenina", pts: [[0, 1], [100, 1]] as XY[] }];
    expect(matchStreetName([[10, 0], [60, 0]], named)).toBe("Lenina");
    expect(matchStreetName([[10, 20], [60, 20]], named)).toBeUndefined();
  });

  it("tile pixel to lng/lat is the inverse of lngLatToTile", () => {
    const f = lngLatToTile(37.9189, 59.1244, 14);
    const tx = Math.floor(f.x);
    const ty = Math.floor(f.y);
    const [lng, lat] = tilePointToLngLat(14, tx, ty, 4096, (f.x - tx) * 4096, (f.y - ty) * 4096);
    expect(lng).toBeCloseTo(37.9189, 6);
    expect(lat).toBeCloseTo(59.1244, 6);
  });

  it("covers the tiles touching a disc", () => {
    const frame = makeFrame(59.1244, 37.9189);
    const tiles = tilesForDiscs(frame, [{ x: 0, y: 0, r: 100 }]);
    expect(tiles.length).toBeGreaterThanOrEqual(1);
    expect(tiles.length).toBeLessThanOrEqual(4);
    const big = tilesForDiscs(frame, [{ x: 0, y: 0, r: 3000 }]);
    expect(big.length).toBeGreaterThan(4);
  });
});

describe("parseOldWorldTile", () => {
  const frame = makeFrame(59.1244, 37.9189);
  const f = lngLatToTile(37.9189, 59.1244, 14);
  const tx = Math.floor(f.x);
  const ty = Math.floor(f.y);
  const px = (f.x - tx) * 4096;
  const py = (f.y - ty) * 4096;
  const feat = (type: number, props: Record<string, unknown>, geom: { x: number; y: number }[][], id?: number) => ({
    type,
    id,
    properties: props,
    loadGeometry: () => geom,
  });
  const layer = (features: ReturnType<typeof feat>[]) => ({
    extent: 4096,
    length: features.length,
    feature: (i: number) => features[i],
  });
  // ~1.9 m per tile unit at z14 / 4096
  const sqT = (x: number, y: number, s: number) => [
    { x, y },
    { x: x + s, y },
    { x: x + s, y: y + s },
    { x, y: y + s },
  ];
  const vt = {
    layers: {
      building: layer([
        feat(3, { render_height: 12 }, [sqT(px, py, 10)], 55),
        feat(3, {}, [sqT(px + 3000, py, 10)], 56),
      ]),
      transportation: layer([
        feat(2, { class: "minor" }, [[{ x: px - 200, y: py }, { x: px + 200, y: py }]]),
        feat(2, { class: "rail" }, [[{ x: px - 200, y: py }, { x: px + 200, y: py }]]),
        feat(2, { class: "minor", brunnel: "tunnel" }, [[{ x: px - 200, y: py }, { x: px + 200, y: py }]]),
      ]),
      transportation_name: layer([feat(2, { name: "Ulitsa", "name:ru": "Улица" }, [[{ x: px - 200, y: py + 1 }, { x: px + 200, y: py + 1 }]])]),
      poi: layer([feat(1, { name: "Shop", class: "shop", subclass: "bakery" }, [[{ x: px + 5, y: py + 5 }]], 9)]),
    },
  } as unknown as VectorTile;

  it("keeps features inside the discs only", () => {
    const out = parseOldWorldTile(vt, 14, tx, ty, frame, [{ x: 0, y: 0, r: 60 }]);
    expect(out.foundations).toHaveLength(1);
    expect(out.foundations[0].id).toBe("osm:55");
    expect(out.foundations[0].height).toBe(12);
    expect(out.streets).toHaveLength(1);
    expect(out.streets[0].cls).toBe("minor");
    expect(out.streets[0].name).toBe("Улица");
    const xs = out.streets[0].pts.map((p) => Math.hypot(p[0], p[1]));
    expect(Math.max(...xs)).toBeLessThanOrEqual(60.001);
    expect(out.pois.map((p) => p.name)).toEqual(["Shop"]);
  });

  it("reads notable POIs, named or not, in a band beyond the disc; plain POIs only inside", () => {
    const at = (dx: number, dy: number) => [[{ x: px + dx, y: py + dy }]];
    const vt2 = {
      layers: {
        poi: layer([
          feat(1, { class: "school", subclass: "school" }, at(5, 5), 1), // unnamed, inside
          feat(1, { name: "Храм", class: "place_of_worship", subclass: "christian" }, at(150, 0), 2), // ~47 m out: in the band
          feat(1, { class: "castle", subclass: "castle" }, at(400, 0), 3), // ~125 m out: beyond the band
          feat(1, { name: "Кафе", class: "cafe", subclass: "cafe" }, at(150, 0), 4), // not notable, outside the disc
          feat(1, { class: "cafe", subclass: "cafe" }, at(5, 5), 5), // not notable, unnamed
        ]),
      },
    } as unknown as VectorTile;
    const out = parseOldWorldTile(vt2, 14, tx, ty, frame, [{ x: 0, y: 0, r: 20 }]);
    expect(out.spots.map((p) => p.id).sort()).toEqual(["osm:1", "osm:2"]);
    expect(out.spots.find((p) => p.id === "osm:1")!.name).toBeUndefined();
    expect(out.pois).toEqual([]);
  });

  it("keeps named street geometry near a survey for addresses without revealing it as a ruin", () => {
    const line = [[{ x: px - 200, y: py + 150 }, { x: px + 200, y: py + 150 }]];
    const tile = { layers: { transportation_name: layer([
      feat(2, { name: "Дальняя улица", class: "minor" }, line),
      feat(2, { name: "Северная линия", class: "rail" }, line),
    ]) } } as unknown as VectorTile;
    const out = parseOldWorldTile(tile, 14, tx, ty, frame, [{ x: 0, y: 0, r: 10 }]);
    expect(out.streets).toEqual([]);
    expect(out.addressStreets).toEqual([{ name: "Дальняя улица", pts: expect.any(Array) }]);
  });

  it("keeps all surveyed house numbers in a multipoint feature and preserves the first save id", () => {
    const first = { x: Math.round(px), y: Math.round(py) };
    const second = { x: first.x + 10, y: first.y + 5 };
    const outside = { x: first.x + 400, y: first.y };
    const numbers = (points: { x: number; y: number }[]) => {
      const tile = { layers: { housenumber: layer([feat(1, { housenumber: "12 с2" }, points.map((p) => [p]))]) } } as unknown as VectorTile;
      return parseOldWorldTile(tile, 14, tx, ty, frame, [{ x: 0, y: 0, r: 20 }]).features;
    };

    const saved = numbers([first]);
    const expanded = numbers([first, outside, second]);
    expect(saved).toHaveLength(1);
    expect(saved[0].id).toBe(`14/${tx}/${ty}#hn0`);
    expect(expanded).toEqual([saved[0], expect.objectContaining({ kind: "number", name: "12 с2" })]);
    expect(expanded[1].id).not.toBe(saved[0].id);
    expect(numbers([first, second, outside])).toEqual(expanded);
  });

  it("reveals the real outlines of gardens and factories and the surface railway within a dig", () => {
    const ring = sqT(px - 60, py - 15, 120);
    const rail = [[{ x: px - 200, y: py }, { x: px + 200, y: py }]];
    const tile = {
      layers: {
        landcover: layer([feat(3, { subclass: "orchard" }, [[...ring, ring[0]]])]),
        landuse: layer([feat(3, { class: "industrial" }, [[...ring, ring[0]]])]),
        transportation: layer([feat(2, { class: "rail" }, rail), feat(2, { class: "rail", brunnel: "tunnel" }, rail)]),
      },
    } as unknown as VectorTile;
    const out = parseOldWorldTile(tile, 14, tx, ty, frame, [{ x: 0, y: 0, r: 10 }]);
    expect(out.traces.map((t) => t.kind)).toEqual(["garden", "industry", "rail"]);
    for (const { lines } of out.traces) {
      expect(lines).toHaveLength(1);
      expect(lines[0]).toHaveLength(2);
      for (const [x, y] of lines[0]) expect(Math.hypot(x, y)).toBeCloseTo(10, 4);
    }
    expect(out.traces[0].lines[0].every(([, y]) => y > 0)).toBe(true);
    expect(parseOldWorldTile(tile, 14, tx, ty, frame, []).traces).toEqual([]);
  });

  it("draws each railway tile fragment once, with its ends meeting at the seam", () => {
    const [lng, lat] = tilePointToLngLat(14, tx, ty, 4096, 4096, py);
    const seamFrame = makeFrame(lat, lng);
    const traces = (x: number, from: number, to: number) => {
      const tile = { layers: { transportation: layer([feat(2, { class: "rail" }, [[{ x: from, y: py }, { x: to, y: py }]])]) } } as unknown as VectorTile;
      return parseOldWorldTile(tile, 14, x, ty, seamFrame, [{ x: 0, y: 0, r: 100 }]).traces[0].lines[0];
    };
    const left = traces(tx, 4050, 4130);
    const right = traces(tx + 1, -46, 34);
    expect(left[0][0]).toBeLessThan(0);
    expect(right[1][0]).toBeGreaterThan(0);
    expect(left[1][0]).toBeCloseTo(0, 5);
    expect(right[0]).toEqual(left[1]);
  });

  it("returns nothing for a missing tile", () => {
    expect(parseOldWorldTile(null, 14, 0, 0, frame, [])).toEqual({ foundations: [], streets: [], addressStreets: [], pois: [], spots: [], features: [], traces: [] });
  });
});

describe("joinBuildings", () => {
  const frame = makeFrame(59.1244, 37.9189);
  const f = lngLatToTile(37.9189, 59.1244, 14);
  const tx = Math.floor(f.x);
  const ty = Math.floor(f.y);
  const rect = (x0: number, y0: number, x1: number, y1: number) => [
    { x: x0, y: y0 },
    { x: x1, y: y0 },
    { x: x1, y: y1 },
    { x: x0, y: y1 },
  ];
  // A tile as the server cuts it: everything clipped to the tile plus a 64 px buffer.
  const tile = (features: { id: number; rings: { x: number; y: number }[][] }[]) =>
    ({
      layers: {
        building: {
          extent: 4096,
          length: features.length,
          feature: (i: number) => ({
            type: 3,
            id: features[i].id,
            properties: {},
            loadGeometry: () => features[i].rings.map((r) => r.map((p) => ({ x: Math.min(4160, Math.max(-64, p.x)), y: Math.min(4160, Math.max(-64, p.y)) }))),
          }),
        },
      },
    }) as unknown as VectorTile;
  const far = [{ x: 0, y: 0, r: 1e7 }];
  const both = (x: number, y: number) => y === ty && (x === tx || x === tx + 1);

  it("joins a building cut by a tile border back into one foundation", () => {
    // 150 px wide across the border: whole in the left tile's buffer, cut in the right one; a far part numbered 0 only on the left
    const a = tile([{ id: 77, rings: [rect(100, 100, 120, 120), rect(4000, 100, 4150, 200)] }]);
    const b = tile([{ id: 77, rings: [rect(-96, 100, 54, 200)] }]);
    const pieces = [...buildingPieces(a, tx, ty, both), ...buildingPieces(b, tx + 1, ty, both)];
    const out = joinBuildings(pieces, 14, frame, far);
    expect(out.map((x) => x.id).sort()).toEqual(["osm:77", "osm:77.1"]);
    const big = out.find((x) => x.id === "osm:77.1")!;
    expect(big.ring).toHaveLength(4);
    const solo = joinBuildings(buildingPieces(a, tx, ty, () => false), 14, frame, far).find((x) => x.id === "osm:77.1")!;
    expect(big.area).toBeCloseTo(solo.area, 0); // the whole building, as the left tile alone had it
  });

  it("joins cuts whose border crossings differ by a fraction of a pixel", () => {
    // a slanted wall: each tile computes its own crossing of the border
    const a = tile([{ id: 5, rings: [[{ x: 3900, y: 100 }, { x: 4300, y: 101 }, { x: 4300, y: 300 }, { x: 3900, y: 299 }]] }]);
    const b = tile([{ id: 5, rings: [[{ x: -196, y: 100 }, { x: 204, y: 101 }, { x: 204, y: 300 }, { x: -196, y: 299 }]] }]);
    const out = joinBuildings([...buildingPieces(a, tx, ty, both), ...buildingPieces(b, tx + 1, ty, both)], 14, frame, far);
    expect(out).toHaveLength(1);
    expect(out[0].ring.length).toBeLessThanOrEqual(6); // the four corners and where each wall crosses the border
  });

  it("joins the cuts of one building that each tile names differently", () => {
    const a = tile([{ id: 13, rings: [rect(4000, 100, 4150, 200)] }]);
    const b = tile([{ id: 24, rings: [rect(-96, 100, 54, 200)] }]);
    const out = joinBuildings([...buildingPieces(a, tx, ty, both), ...buildingPieces(b, tx + 1, ty, both)], 14, frame, far);
    expect(out.map((x) => x.id)).toEqual(["osm:13"]);
    expect(out[0].ring).toHaveLength(4);
  });

  it("keeps the buffer where the neighbour tile is not loaded", () => {
    const a = tile([{ id: 9, rings: [rect(4000, 100, 4150, 200)] }]);
    const cut = joinBuildings(buildingPieces(a, tx, ty, both), 14, frame, far)[0];
    const kept = joinBuildings(buildingPieces(a, tx, ty, () => false), 14, frame, far)[0];
    expect(cut.area).toBeLessThan(kept.area * 0.7);
  });
});
