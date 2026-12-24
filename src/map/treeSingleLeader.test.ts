import { describe, expect, it } from "vitest";
import { buildTree, type TreeModel } from "./treeModels";

type P = readonly [number, number, number];
function graph(m:TreeModel, crown:0|1) {
  const pos:P[]=[], ids=new Map<string,number>(), edges:Array<Set<number>>=[];
  const point=(i:number)=>{
    const p=m.positions.slice(i*3,i*3+3) as [number,number,number];
    const key=p.map(v=>Math.round(v*1e7)).join(",");
    if (!ids.has(key)) {ids.set(key,pos.length);pos.push(p);edges.push(new Set());}
    return ids.get(key)!;
  };
  for(let i=0;i<m.indices.length;i+=3){
    const tri=m.indices.slice(i,i+3); if(!tri.every(j=>m.crown[j]===crown))continue;
    const v=tri.map(point);
    for(let k=0;k<3;k++){const a=v[k],b=v[(k+1)%3];if(a!==b){edges[a].add(b);edges[b].add(a);}}
  }
  const seen=new Set<number>([0]), q=[0];for(let i=0;i<q.length;i++)for(const n of edges[q[i]])if(!seen.has(n)){seen.add(n);q.push(n);}
  return {pos,edges,connected:seen.size===pos.length};
}
describe("the hybrid conifers have one upright leader, never a shoot that looks like a second tree",()=>{
  for(const kind of ["conifer","hemlock","pine","larch"] as const) it(kind+" has a single welded trunk, closed crown and apex",()=>{
    const m=buildTree(kind), bark=graph(m,0), leaves=graph(m,1);
    expect(bark.connected).toBe(true);expect(leaves.connected).toBe(true);
    // Not just the highest point: no local leaf vertex can terminate a second, lower leader anywhere in the crown.
    const peaks=leaves.pos.filter((p,i)=>![...leaves.edges[i]].some(j=>leaves.pos[j][2]>p[2]+1e-8));
    expect(peaks).toHaveLength(1);expect(peaks[0]).toEqual([0,0,1]);
    const rings=new Map<number,P[]>();for(const p of bark.pos){const r=rings.get(p[2])??[];r.push(p);rings.set(p[2],r);}
    const heights=[...rings.keys()].sort((a,b)=>a-b);expect(heights[0]).toBe(0);
    expect(heights[heights.length-1]).toBe(1);expect(rings.get(1)).toEqual([[0,0,1]]);
    let last=Infinity;
    for(const z of heights){
      const ps=rings.get(z)!;const radius=Math.hypot(ps[0][0],ps[0][1]);
      expect(radius).toBeLessThan(last);last=radius;
      expect(Math.abs(ps.reduce((s,p)=>s+p[0],0))).toBeLessThan(1e-6);
      expect(Math.abs(ps.reduce((s,p)=>s+p[1],0))).toBeLessThan(1e-6);
      expect(ps.every(p=>Math.abs(Math.hypot(p[0],p[1])-radius)<1e-6)).toBe(true);
    }
    // Same height-preserving transformations used by the renderer: season narrows x/y; ranges of scales and yaw
    // change the size but cannot separate the bark endpoint from the crown endpoint, including bare winter larch.
    for(const bare of [0,.28,.7,1])for(const scale of [.45,1.0,1.7])for(const yaw of [0,.78,2.1,4.7]){
      const project=(p:P,foliage:boolean)=>{const a=scale*(foliage?1-.45*bare:1),c=Math.cos(yaw),s=Math.sin(yaw);
        return [(p[0]*c-p[1]*s)*a,(p[0]*s+p[1]*c)*a,p[2]*scale]};
      expect(project(peaks[0],true)).toEqual(project(rings.get(1)![0],false));
    }
    expect(buildTree(kind,2)).toEqual(buildTree(kind,2,false));
    expect(m.resourceShape).toEqual(buildTree(kind,0,false));
  });
});
