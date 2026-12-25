import { describe, expect, it } from "vitest";
import {makeFrame} from "./frame";
import { drySegment, riverBridge, mappedTransportUsable, surveyedTilePieces, detailedRoadTileCoords, type Point } from "./regionalTiles";

const polygon: Point[] = [[-3, -40], [3, -40], [3, 40], [-3, 40], [-3, -40]];
const area = (kind: string) => ({
  kind, rings: [polygon], flat: [polygon.flat()], box: [-3, -40, 3, 40] as [number, number, number, number],
});
const link: Point[] = [[-10, 0], [10, 0]];
const river = { areas: [area("river")], rivers: [] };

describe("region road hydrology", () => {
  it("allows a verified crossing only between dry banks of a short river", () => {
    expect(riverBridge(link, river, 1)).toBe(true);
    expect(drySegment(link[0], link[1], river)).toBe(false);
    expect(riverBridge(link, { areas: [area("lake")], rivers: [] }, 1)).toBe(false);
    expect(riverBridge(link, { areas: [area("ocean")], rivers: [] }, 1)).toBe(false);
    expect(riverBridge([[-10, 0], [1, 0]], river, 1)).toBe(false);
    expect(riverBridge([[1, 0], [10, 0]], river, 1)).toBe(false);
    expect(riverBridge(link, river, 10)).toBe(false);
    expect(riverBridge(link, river, 10,1200)).toBe(true);
    expect(riverBridge(link,{areas:[area("lake")],rivers:[]},10,1200)).toBe(false);
    expect(riverBridge(link, { areas: [], rivers: [] }, 1)).toBe(false);
  });

  it("allocates only complete bounded detail corridors, including a wrapped date-line pair",()=>{
    const f=makeFrame(58,179.99),pair:[[number,number],[number,number]]=[[0,0],[9000,0]];
    const coords=detailedRoadTileCoords(f,[pair,[[1000,0],[1000,8000]],[[0,0],[40000,0]]],64);
    expect(coords.length).toBeGreaterThan(10);expect(coords.length).toBeLessThanOrEqual(64);
    expect(coords.some(c=>c.x===0)).toBe(true);
    expect(coords.some(c=>c.x===16383)).toBe(true);
    expect(new Set(coords.map(c=>c.x+":"+c.y)).size).toBe(coords.length);
    expect(detailedRoadTileCoords(f,[pair],2)).toEqual([]);
  });

  it("extends only an actually mapped segment across a loaded and dry neighboring tile core",()=>{
    const a:Point=[98,50],b:Point=[104,56],accept=()=>true;
    expect(surveyedTilePieces(a,b,100,accept)).toEqual([
      {dx:0,dy:0,segment:[[98,50],[100,52]]},
      {dx:1,dy:0,segment:[[0,52],[4,56]]}
    ]);
    expect(surveyedTilePieces(a,b,100,(dx,dy)=>dx===0&&dy===0)).toEqual([{dx:0,dy:0,segment:[[98,50],[100,52]]}]);
  });

  it("refuses a canal or unknown watercourse and rejects unusable transport classes",()=>{
    const hydro={areas:[],rivers:[],barriers:[[[0,-7],[0,7]]] as [Point,Point][]};
    expect(drySegment(...link as [Point,Point],hydro)).toBe(false);
    expect(riverBridge(link,hydro,1)).toBe(false);
    expect(mappedTransportUsable({class:"minor"})).toBe(true);
    for(const p of [{class:"minor",access:"private"},{class:"primary",brunnel:"tunnel"},{class:"path",subclass:"ferry"},{class:"minor",subclass:"construction"},{class:"rail"}])
      expect(mappedTransportUsable(p)).toBe(false);
  });

  it("admits a mapped line river only when the bridge actually crosses it", () => {
    const hydro = { areas: [], rivers: [[[0, -7], [0, 7]]] as [Point, Point][] };
    expect(riverBridge(link, hydro, 1)).toBe(true);
    expect(riverBridge([[0, -8], [0, 8]], hydro, 1)).toBe(false);
    expect(drySegment([0, -8], [0, 8], hydro)).toBe(false);
    expect(drySegment([-10, 0], [-7, 0], hydro)).toBe(true);
  });
});
