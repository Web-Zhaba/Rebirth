import {describe,expect,it} from "vitest";
import {meshCover, standIns} from "./meshCover";
describe("atomic mesh promotion",()=>{
  it("uses a single ready ancestor, not a hole or an overlapping parent/child",()=>{
    interface Node { parent:Node|null; }
    const root:Node={parent:null}, a={parent:root}, b={parent:root}, aa={parent:a}, ab={parent:a};
    const leaves:Node[]=[aa,ab,b],resident=new Set<Node>([root,a,aa,b]);
    expect(meshCover(leaves,n=>resident.has(n))).toEqual([a,b]);
    resident.delete(a); expect(meshCover(leaves,n=>resident.has(n))).toEqual([root]);
    resident.add(ab); expect(meshCover(leaves,n=>resident.has(n))).toEqual(leaves);
  });

  it("chooses local stand-ins within budget so meshCover never collapses ready subtrees to root",()=>{
    interface Node { id:string; parent:Node|null; z:number }
    const root:Node={id:"0",parent:null,z:0};
    const chain=(prefix:string,depth:number,start:Node=root):Node[]=>{
      const nodes:Node[]=[start];
      let cur=start;
      for(let i=1;i<=depth;i++){
        cur={id:`${prefix}-${i}`,parent:cur,z:cur.z+1};
        nodes.push(cur);
      }
      return nodes;
    };
    const readyBranch=chain("ready",6);
    const readyLeaf=readyBranch[readyBranch.length-1];
    // 10 distinct missing branches at depth 6 under root -> z1..z6.
    const missingLeaves:Node[]=[];
    const sharedTop={id:"top",parent:root,z:1};
    for(let i=0;i<10;i++){
      const branch=chain(`m${i}`,5,sharedTop);
      missingLeaves.push(branch[branch.length-1]);
    }
    const leaves=[readyLeaf,...missingLeaves];
    const resident=new Set<Node>([root,readyLeaf]);

    // Without stand-ins, meshCover collapses even readyLeaf to root.
    expect(meshCover(leaves,n=>resident.has(n))).toEqual([root]);

    // With budget 4, standIns steps up until <= 4 non-root ancestors cover every missing leaf.
    const picks=standIns(leaves,n=>resident.has(n),4,2);
    expect(picks.length).toBeGreaterThan(0);
    expect(picks.length).toBeLessThanOrEqual(4);
    for(const p of picks) expect(p).not.toBe(root);
    for(const p of picks) resident.add(p);

    const rows=meshCover(leaves,n=>resident.has(n));
    expect(rows).not.toContain(root);
    expect(rows).toContain(readyLeaf);
    // Re-running on the next frame reuses the already-ready stand-ins without asking for new ones.
    const nextPicks=standIns(leaves,n=>resident.has(n),4,2);
    expect(nextPicks.every(p=>resident.has(p))).toBe(true);
  });

  it("terminates immediately when more than maxCount ready parents split on zoom-in",()=>{
    interface Node { id:string; parent:Node|null; z:number }
    const root:Node={id:"0",parent:null,z:0};
    const mid:Node={id:"mid",parent:root,z:1};
    const resident=new Set<Node>([root]);
    const leaves:Node[]=[];
    // 25 distinct ready parents at z=5 each split into 4 unready children at z=6.
    for(let i=0;i<25;i++){
      let cur:Node=mid;
      for(let z=2;z<=5;z++) cur={id:`p${i}-${z}`,parent:cur,z};
      resident.add(cur);
      for(let c=0;c<4;c++) leaves.push({id:`c${i}-${c}`,parent:cur,z:6});
    }
    // Also include 2 brand-new unready subtrees with no ready local ancestor.
    const freshTop:Node={id:"fresh-top",parent:root,z:1};
    const freshLeaves:Node[]=[];
    for(let i=0;i<2;i++){
      let cur:Node=freshTop;
      for(let z=2;z<=6;z++) cur={id:`f${i}-${z}`,parent:cur,z};
      freshLeaves.push(cur);
    }

    const picks=standIns([...leaves,...freshLeaves],n=>resident.has(n),16,3);
    expect(picks.length).toBeLessThanOrEqual(16);
    // New stand-ins for uncovered subtrees must not be crowded out by already-ready parents.
    for(const p of picks) resident.add(p);
    const rows=meshCover([...leaves,...freshLeaves],n=>resident.has(n));
    expect(rows).not.toContain(root);
  });
});
