import {describe,expect,it} from "vitest";
import {meshCover, planMeshRefinements} from "./meshCover";

type Node={parent:Node|null;id:string;z:number};
const node=(id:string,parent:Node|null=null):Node=>({id,parent,z:parent?parent.z+1:0});
function coverIsValid(leaves:Node[], rows:Node[]):void{
  const chosen=new Set(rows);
  for(const leaf of leaves){
    let hits=0;
    for(let n:Node|null=leaf;n;n=n.parent)if(chosen.has(n))hits++;
    expect(hits,leaf.id).toBe(1);
  }
  for(const row of rows)for(let n=row.parent;n;n=n.parent)expect(chosen.has(n)).toBe(false);
}
describe("atomic mesh promotion",()=>{
  it("uses a single ready ancestor, not a hole or an overlapping parent/child",()=>{
    const root=node("root"),a=node("a",root),b=node("b",root),aa=node("aa",a),ab=node("ab",a);
    const leaves=[aa,ab,b],resident=new Set([root,a,aa,b]);
    expect(meshCover(leaves,n=>resident.has(n))).toEqual([a,b]);
    resident.delete(a);expect(meshCover(leaves,n=>resident.has(n))).toEqual([root]);
    resident.add(ab);expect(meshCover(leaves,n=>resident.has(n))).toEqual(leaves);
  });
  it("releases hundreds of ready leaves from one coarse blocker without spending uploads on hidden leaves",()=>{
    const root=node("root"),coarse=node("coarse",root),near=node("near",coarse),far=node("far",coarse);
    const leaves:Node[]=[],resident=new Set([root,coarse]);
    let row=[near];
    for(let level=0;level<4;level++){
      row=row.flatMap(n=>[0,1,2,3].map(i=>node(n.id+i,n)));
    }
    leaves.push(...row);
    row.forEach(n=>resident.add(n));
    const missing=node("missing",node("chain",node("chain0",far)));
    leaves.push(missing);
    expect(meshCover(leaves,n=>resident.has(n))).toEqual([coarse]);
    const plan=planMeshRefinements(leaves,n=>resident.has(n),1);
    expect(plan.build).toEqual([missing]);
    expect(plan.pin).toContain(coarse); // even if the new upload fails
    expect(plan.build.length).toBeLessThanOrEqual(1);
    plan.build.forEach(n=>resident.add(n));
    const result=meshCover(leaves,n=>resident.has(n));
    expect(result).toHaveLength(257);
    coverIsValid(leaves,result);
  });
  it("keeps every reused parent pinned even when there are far more parents than the upload budget",()=>{
    const r=node("r"),n=node("n",r),leaves:Node[]=[],resident=new Set([r,n]);
    const parents:Node[]=[];
    for(let i=0;i<60;i++){
      const p=node("p"+i,n);parents.push(p);resident.add(p);
      for(let j=0;j<4;j++)leaves.push(node("c"+i+"."+j,p));
    }
    const plan=planMeshRefinements(leaves,x=>resident.has(x),8);
    expect(plan.build.length).toBeLessThanOrEqual(8);
    for(const p of parents)expect(plan.pin).toContain(p);
    // Simulate arbitrary eviction of other resident slots before planned builds.
    const live=new Set([...plan.pin,...plan.build,r]);
    coverIsValid(leaves,meshCover(leaves,x=>live.has(x)));
  });
  it("spends a bounded budget on useful local splits and reaches full detail over subsequent frames",()=>{
    const r=node("r"),a=node("a",r),b=node("b",r),leaves:Node[]=[],resident=new Set([r]);
    const buildTree=(n:Node,depth:number):void=>{
      if(!depth){leaves.push(n);return;}
      for(let i=0;i<4;i++)buildTree(node(n.id+i,n),depth-1);
    };
    buildTree(a,4);buildTree(b,2);
    leaves.slice(8,224).forEach(n=>resident.add(n));
    const budget=12;
    const before=meshCover(leaves,x=>resident.has(x));
    expect(before).toEqual([r]);
    for(let i=0;i<30&&meshCover(leaves,x=>resident.has(x)).length<leaves.length;i++){
      const p=planMeshRefinements(leaves,x=>resident.has(x),budget);
      expect(p.build.length).toBeLessThanOrEqual(budget);
      // A partial upload or failed allocation must not destroy the covering mesh.
      coverIsValid(leaves,meshCover(leaves,x=>resident.has(x)&&p.pin.includes(x)));
      p.build.forEach(n=>resident.add(n));
      coverIsValid(leaves,meshCover(leaves,x=>resident.has(x)));
    }
    expect(meshCover(leaves,x=>resident.has(x))).toEqual(leaves);
  });
  it("never allocates half of a split when its siblings do not fit",()=>{
    const root=node("r"),a=node("a",root),b=node("b",root);
    const p=planMeshRefinements([a,b],n=>n===root,1);
    expect(p.build).toHaveLength(0);
    expect(p.pin).toEqual([root]);
  });
});
