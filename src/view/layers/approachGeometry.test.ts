import { describe, expect, it } from "vitest";
import { BUILDINGS } from "../../sim/buildings";
import { makeBuilding } from "../../sim/growth";
import type { ClientState, LotCell, RoadGraph } from "../../sim/types";
import { emptyZones, qkey } from "../../sim/zones";
import { frontageApproaches } from "./approachGeometry";
import { approachMesh } from "../../map/approachMesh";

const cell: LotCell = { key: "3:1:0:0", cx: 5, cy: 6 + BUILDINGS.izba.d * 4, side: 1, angle: 0, edge: 3, depth: 0, i: 0, block: null };
const house = { ...makeBuilding(BUILDINGS.izba, cell, cell, 1, 0), state: "active" as const };
function town(): Pick<ClientState, "buildings" | "roads" | "zones" | "shelters" | "wildland"> {
  const roads: RoadGraph = { nodes: { 1: { id: 1, x: -30, y: 0 }, 2: { id: 2, x: 30, y: 0 } },
    edges: { 3: { id: 3, a: 1, b: 2, kind: "dirt", length: 60, done: 1, labor: 1 } }, nextId: 4 };
  return { roads, buildings: { 1: house }, zones: emptyZones(), shelters: [] };
}

describe("trampled frontages", () => {
  it("meets the actual facade, the resident's set-back gate and the built street", () => {
    expect(frontageApproaches(town())).toEqual([{ id: "b1", pts: [[5,8],[5,6],[5,0]] }]);
  });
  it("uses the stored entrance of an irregular foundation", () => {
    const s = town(); s.buildings[1] = { ...house, door: [6,8] };
    expect(frontageApproaches(s)[0].pts).toEqual([[6,8],[6,0]]);
  });
  it("omits a planned lot/unfinished road, and never paints a path onto a bridge deck", () => {
    const s = town(); s.buildings[1] = { ...house, state: "planned" };
    expect(frontageApproaches(s)).toEqual([]);
    const unfinished = town(); unfinished.roads.edges[3].done = 0;
    expect(frontageApproaches(unfinished)).toEqual([]);
    const br = town(); br.roads.edges[3].kind = "bridge"; expect(frontageApproaches(br)).toEqual([]);
  });
  it("never cuts across water, excessive slope, another facade or a temporary dwelling", () => {
    for (const t of [{ land: "water", slope: 0 }, { land: "meadow", slope: 35 }] as const) {
      const s = town(); s.zones.terrain[qkey(5,4)] = t;
      expect(frontageApproaches(s)).toEqual([]);
    }
    const s = town(); s.buildings[2] = { ...house, id: 2, footprint: [[3,2],[8,2],[8,4],[3,4]] };
    expect(frontageApproaches(s).some(a => a.id === "b1")).toBe(false);
    const v = town(); v.shelters = [{ id: 3, kind: "tent", x: 5, y: 4, angle: 0 }];
    expect(frontageApproaches(v).some(a => a.id === "b1")).toBe(false);
  });
  it("leaves no scar after the street moves out of frontage range", () => {
    const s = town(); s.roads.nodes[1].y = s.roads.nodes[2].y = -65;
    expect(frontageApproaches(s)).toEqual([]);
  });
  it("makes a narrow deterministic irregular strip, with outward-facing triangles on a bend", () => {
    const p = [[3,9],[3,6],[4,0]] as [number,number][], m=approachMesh(p);
    expect(approachMesh(p)).toEqual(m);
    expect(m.indices.length).toBeGreaterThan(30);
    expect(new Set(m.positions.filter((_,i)=>i%15===0).map(v=>v.toFixed(2))).size).toBeGreaterThan(3);
    for(let i=0;i<m.indices.length;i+=3) {
      const [a,b,c]=m.indices.slice(i,i+3).map(k=>k*3);
      expect((m.positions[b]-m.positions[a])*(m.positions[c+1]-m.positions[a+1]) -
        (m.positions[b+1]-m.positions[a+1])*(m.positions[c]-m.positions[a])).toBeGreaterThan(0);
    }
    expect(approachMesh([[1,1],[1,1]]).indices).toEqual([]);
  });
});
