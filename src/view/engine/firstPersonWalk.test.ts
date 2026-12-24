import { describe, expect, it } from "vitest";
import type { Building, RoadGraph } from "../../sim/types";
import {
  angleDiffDeg,
  bobOffset,
  isOnBridge,
  moveStep,
  PLAYER_RADIUS,
  resolveBuildingCollision,
  resolveCircleCollision,
  resolveRuinCollision,
  type RuinCollider,
} from "./firstPersonWalk";

function makeBuilding(id: number, template: string, cx: number, cy: number, hw = 4, hd = 4, state: Building["state"] = "active"): Building {
  return {
    id,
    template,
    zone: "res",
    lot: { cx, cy, angle: 0, w: 1, d: 1 },
    side: 1,
    footprint: [
      [cx - hw, cy - hd],
      [cx + hw, cy - hd],
      [cx + hw, cy + hd],
      [cx - hw, cy + hd],
    ],
    height: 4,
    state,
    labor: 10,
    done: state === "active" ? 10 : 0,
    created: 0,
    paid: true,
    level: 1,
    streak: 0,
  };
}

describe("firstPersonWalk", () => {
  it("moves in heading-aligned cardinal and strafing directions", () => {
    // Heading 0 = north (+y)
    const [nx0, ny0] = moveStep(0, 0, 0, 1, 0, 1, 3);
    expect(nx0).toBeCloseTo(0, 5);
    expect(ny0).toBeCloseTo(3, 5);

    // Heading 90 = east (+x), forward = +x, right = south (-y)
    const [nx1, ny1] = moveStep(0, 0, 90, 1, 0, 1, 3);
    expect(nx1).toBeCloseTo(3, 5);
    expect(ny1).toBeCloseTo(0, 5);

    const [sx, sy] = moveStep(0, 0, 0, 0, 1, 1, 3);
    expect(sx).toBeCloseTo(3, 5);
    expect(sy).toBeCloseTo(0, 5);
  });

  it("pushes player out of solid buildings while leaving open-ground & planned sites walkable", () => {
    const izba = makeBuilding(1, "izba", 10, 0, 4, 4, "active");
    const garden = makeBuilding(2, "garden", 30, 0, 4, 4, "active");
    const planned = makeBuilding(3, "izba", 50, 0, 4, 4, "planned");
    const map = { 1: izba, 2: garden, 3: planned };

    // Inside izba near east wall -> pushed out past 14 + radius
    const [px, py] = resolveBuildingCollision(13.5, 0, map, PLAYER_RADIUS);
    expect(px).toBeGreaterThanOrEqual(14 + PLAYER_RADIUS - 1e-4);
    expect(py).toBeCloseTo(0, 4);

    // Inside garden (open ground) -> untouched
    const [gx, gy] = resolveBuildingCollision(30, 0, map, PLAYER_RADIUS);
    expect(gx).toBe(30);
    expect(gy).toBe(0);

    // Inside planned building -> untouched
    const [plx, ply] = resolveBuildingCollision(50, 0, map, PLAYER_RADIUS);
    expect(plx).toBe(50);
    expect(ply).toBe(0);
  });

  it("detects built bridges vs unfinished bridges or regular roads", () => {
    const roads: RoadGraph = {
      nodes: {
        1: { id: 1, x: 0, y: 0 },
        2: { id: 2, x: 20, y: 0 },
        3: { id: 3, x: 40, y: 0 },
        4: { id: 4, x: 60, y: 0 },
      },
      edges: {
        10: { id: 10, a: 1, b: 2, kind: "bridge", length: 20, labor: 20, done: 20 },
        11: { id: 11, a: 2, b: 3, kind: "bridge", length: 20, labor: 20, done: 5 },
        12: { id: 12, a: 3, b: 4, kind: "dirt", length: 20, labor: 20, done: 20 },
      },
      nextId: 20,
    };
    expect(isOnBridge(10, 1, roads)).toBe(true);
    expect(isOnBridge(30, 1, roads)).toBe(false);
    expect(isOnBridge(50, 1, roads)).toBe(false);
  });

  it("computes shortest signed gaze angle and reduced-motion eye bob", () => {
    expect(angleDiffDeg(0, 0, 0, 10, 10)).toBeCloseTo(45, 5);
    expect(angleDiffDeg(350, 0, 0, 10, 10)).toBeCloseTo(55, 5);
    expect(angleDiffDeg(10, 0, 0, -10, 10)).toBeCloseTo(-55, 5);

    expect(bobOffset(Math.PI / 2, true, false, false)).toBeGreaterThan(0);
    expect(bobOffset(Math.PI / 2, true, true, true)).toBe(0);
    expect(bobOffset(Math.PI / 2, false, false, false)).toBe(0);
  });

  it("pushes player out of excavated ruin wall quads while allowing passage through wall gaps", () => {
    const ruins: RuinCollider[] = [
      {
        ring: [
          [0, 0],
          [10, 0],
          [10, 10],
          [0, 10],
        ],
        pieces: [
          {
            quad: [
              [0, 0],
              [4, 0],
              [4, 1],
              [0, 1],
            ],
            h: 2,
          },
          {
            quad: [
              [6, 0],
              [10, 0],
              [10, 1],
              [6, 1],
            ],
            h: 2,
          },
        ],
      },
    ];

    // Inside first wall quad -> pushed out past y = 1 + PLAYER_RADIUS
    const [wx, wy] = resolveRuinCollision(2, 0.8, ruins, PLAYER_RADIUS);
    expect(wx).toBeCloseTo(2, 4);
    expect(wy).toBeGreaterThanOrEqual(1 + PLAYER_RADIUS - 1e-4);

    // Inside the gap between walls (x = 5) -> untouched
    const [gx, gy] = resolveRuinCollision(5, 0.5, ruins, PLAYER_RADIUS);
    expect(gx).toBe(5);
    expect(gy).toBe(0.5);
  });

  it("resolves collisions against circular tree trunks cleanly", () => {
    const trees = [
      { x: 10, y: 0, r: 0.35 },
      { x: 10, y: 1.4, r: 0.35 },
    ];
    // Directly overlapping first tree -> pushed out to r + PLAYER_RADIUS
    const [px, py] = resolveCircleCollision(10.2, 0, trees, PLAYER_RADIUS);
    expect(Math.hypot(px - 10, py)).toBeCloseTo(0.35 + PLAYER_RADIUS, 4);
    expect(px).toBeGreaterThan(10);

    // Clear space -> untouched
    const [fx, fy] = resolveCircleCollision(20, 5, trees, PLAYER_RADIUS);
    expect(fx).toBe(20);
    expect(fy).toBe(5);
  });

  it("keeps draped open-ground plots walkable on slopes while terraced & large footprints block", () => {
    const garden = makeBuilding(1, "garden", 30, 0, 4, 4, "active");
    const market = makeBuilding(2, "market", 60, 0, 6, 6, "active");
    const largeRestored = makeBuilding(3, "restored", 100, 0, 25, 25, "active"); // lot.w = 1, but footprint is 50x50
    const map = { 1: garden, 2: market, 3: largeRestored };

    // Flat ground -> garden has no pad -> walkable
    const [fgx, fgy] = resolveBuildingCollision(30, 0, map, PLAYER_RADIUS, () => 10);
    expect(fgx).toBe(30);
    expect(fgy).toBe(0);

    // Sloped ground -> draped garden still has no pad -> walkable
    const [sgx, sgy] = resolveBuildingCollision(33.6, 0, map, PLAYER_RADIUS, (x) => 10 + x * 0.2);
    expect(sgx).toBe(33.6);
    expect(sgy).toBe(0);

    // Market (terraced) blocks player cleanly
    const [mx, my] = resolveBuildingCollision(65.5, 0, map, PLAYER_RADIUS, (x) => 10 + x * 0.2);
    expect(mx).toBeGreaterThanOrEqual(66 + PLAYER_RADIUS - 1e-4);
    expect(my).toBeCloseTo(0, 4);

    // Large footprint building with small lot.w/d still blocks player near its wall (x=124.5 inside 75..125)
    const [lx, ly] = resolveBuildingCollision(124.5, 0, map, PLAYER_RADIUS);
    expect(lx).toBeGreaterThanOrEqual(125 + PLAYER_RADIUS - 1e-4);
    expect(ly).toBeCloseTo(0, 4);
  });
});
