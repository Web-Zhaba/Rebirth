import { describe, expect, it } from "vitest";
import { buildTownModel } from "../map/townModels";
import { houseVertices } from "../view/engine/interiorGeometry";
import type { Building } from "../sim/types";
import { facadeDirection, type PlanPoint } from "./facade";
import { aimAtEntrance, canStandInRoom, interiorLayout, moveInRoom } from "./interior";

const shell: PlanPoint[] = [[-4,-4.5],[4,-4.5],[4,4.5],[-4,4.5]];
function house(outline = shell, angle = 0, template = "izba"): Building {
  const turn = ([x,y]: PlanPoint): PlanPoint => [16 + x*Math.cos(angle)-y*Math.sin(angle), 24 + x*Math.sin(angle)+y*Math.cos(angle)];
  return {
    id: 2, template, zone: "res", state: "active", height: 5, lot: { cx: 16, cy: 24, angle, w: 2, d: 3 },
    side: 1, door: turn([0,-4.5]), footprint: outline.map(turn), labor: 30, done: 30, created: 0, paid: true, level: 1, streak: 0,
  };
}

describe("walkable house plan", () => {
  it.each([0, .35, 1.57, 2.73])("follows the model's real door and every foundation corner at rotation %s", angle => {
    const b = house(shell, angle);
    const room = interiorLayout(b)!;
    expect(room).not.toBeNull();
    room.ring.forEach(([u,v], i) => {
      const [x,y] = room.toWorld(u,v);
      expect(x).toBeCloseTo(b.footprint[i][0], 5);
      expect(y).toBeCloseTo(b.footprint[i][1], 5);
    });
    const m = buildTownModel(b.footprint,b.height,b.template,{ front: facadeDirection(b) });
    const exteriorDoor = m.entries![0].at;
    const [x,y] = room.toWorld(0,0);
    expect(exteriorDoor[0]).toBeCloseTo(x, 5);
    expect(exteriorDoor[1]).toBeCloseTo(y, 5);
    expect(aimAtEntrance(room,{ x: room.outside[0], y: room.outside[1], heading: room.inward })).not.toBeNull();
    expect(aimAtEntrance(room,{ x: room.outside[0], y: room.outside[1], heading: room.inward + 90 })).toBeNull();
  });

  it("keeps a recessed corner out of the walkable interior and draws its exact shape", () => {
    const b = house([[-4,-4.5],[4,-4.5],[4,1],[1.5,1],[1.5,6],[-4,6]], .41);
    const room = interiorLayout(b)!;
    expect(room?.ring).toHaveLength(6);
    expect(canStandInRoom(room, room.spawn)).toBe(true);
    const notch = room.toWorld(3,8);
    expect(canStandInRoom(room, notch)).toBe(false);
    expect(moveInRoom(room, [room.spawn[0],room.spawn[1]],notch)).not.toEqual(notch);
    const vertices = houseVertices(room);
    expect(vertices.length % 21).toBe(0);
    expect(vertices.every(Number.isFinite)).toBe(true);
  });

  it("does not imply interiors for unfinished or as-it-was buildings and other templates", () => {
    const b = house();
    expect(interiorLayout({ ...b, state: "building" })).toBeNull();
    expect(interiorLayout({ ...b, asItWas: true })).toBeNull();
    expect(interiorLayout({ ...b, template: "barn" })).toBeNull();
  });
});
