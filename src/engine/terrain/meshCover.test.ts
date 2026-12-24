import {describe,expect,it} from "vitest";
import {meshCover} from "./meshCover";
describe("atomic mesh promotion",()=>{
  it("uses a single ready ancestor, not a hole or an overlapping parent/child",()=>{
    interface Node { parent:Node|null; }
    const root:Node={parent:null}, a={parent:root}, b={parent:root}, aa={parent:a}, ab={parent:a};
    const leaves:Node[]=[aa,ab,b],resident=new Set<Node>([root,a,aa,b]);
    expect(meshCover(leaves,n=>resident.has(n))).toEqual([a,b]);
    resident.delete(a); expect(meshCover(leaves,n=>resident.has(n))).toEqual([root]);
    resident.add(ab); expect(meshCover(leaves,n=>resident.has(n))).toEqual(leaves);
  });
});
