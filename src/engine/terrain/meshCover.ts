// A mesh leaf isn't drawable until its vertex block is uploaded. Keep a ready ancestor
// over *all* its selected children until every child is ready; drawing both z-fights.
export function meshCover<T extends {parent:T|null}>(leaves: readonly T[], ready:(n:T)=>boolean): T[] {
  const covers=new Set<T>();
  for(const leaf of leaves) {
    if(ready(leaf)) continue;
    let n=leaf.parent;
    while(n && !ready(n)) n=n.parent;
    if(n) covers.add(n);
  }
  const picked=new Set<T>(), rows:T[]=[];
  for(const leaf of leaves){
    let chosen=leaf;
    for(let n=leaf.parent;n;n=n.parent) if(covers.has(n)) chosen=n;
    if(!picked.has(chosen) && ready(chosen)){picked.add(chosen);rows.push(chosen);}
  }
  return rows;
}

// Refine the weakest part of the current non-overlapping cover first. Even one
// unavailable distant leaf can otherwise force a z8 (or root) mesh over hundreds
// of ready nearby z17 leaves. Spend uploads splitting these blockers, rather than
// filling leaves that would remain hidden under the blocker anyway.
//
// Existing fallback rows are returned separately: pin ALL of them before any
// upload can evict one. Their count is bounded by the selected leaf count, not the
// upload budget. A branch split is atomic; never spend half its required uploads.
export function planMeshRefinements<T extends {parent:T|null}>(
  leaves:readonly T[], ready:(n:T)=>boolean, budget:number,
):{build:T[]; pin:T[]} {
  type Branch={n:T; kids:Branch[]; resident:boolean; covered:boolean; count:number};
  const tree=new Map<T,Branch>(), roots:Branch[]=[];
  for(const leaf of leaves){
    let n:T|null=leaf, child:Branch|undefined;
    while(n){
      const existing=tree.get(n);
      if(existing){if(child)existing.kids.push(child);break;}
      const b:Branch={n,kids:child?[child]:[],resident:ready(n),covered:false,count:0};
      tree.set(n,b);
      child=b;
      n=n.parent;
      if(!n)roots.push(b);
    }
  }
  const count=(b:Branch):void=>{
    for(const c of b.kids)count(c);
    b.count=b.kids.length?b.kids.reduce((sum,c)=>sum+c.count,0):1;
    b.covered=b.resident||(b.kids.length>0&&b.kids.every(c=>c.covered));
  };
  const builds:T[]=[], pins=new Set<T>(), fallback:Branch[]=[];
  const keep=(b:Branch):void=>{
    if(b.kids.length&&b.kids.every(c=>c.covered)){
      for(const c of b.kids)keep(c);
    }else if(b.covered){
      if(b.resident)pins.add(b.n);
      if(b.kids.length)fallback.push(b);
    }
  };
  for(const root of roots){count(root);keep(root);}
  // A one-child chain has no selected area to protect outside that child. Jump
  // straight to its deepest common node; do not upload every intermediate mesh.
  const descend=(b:Branch):Branch=>{
    while(!b.covered&&b.kids.length===1)b=b.kids[0];
    return b;
  };
  const expansion=(b:Branch):Branch[]=>{
    let head=b;
    while(head.kids.length===1&&!head.kids[0].covered)head=head.kids[0];
    return head.kids.length?head.kids.map(c=>c.covered?c:descend(c)):[head];
  };
  while(builds.length<budget&&fallback.length){
    let best=-1, score=-1, chosen:Branch[]=[];
    for(let i=0;i<fallback.length;i++){
      const b=fallback[i], next=expansion(b);
      const cost=next.filter(c=>!c.covered).length;
      // Benefit measured by selected leaves released from a single coarse mesh.
      // Favor large blocked areas; one-leaf branches still improve when time allows.
      if(cost===0||cost>budget-builds.length)continue;
      const benefit=b.count/cost;
      if(benefit>score){best=i;score=benefit;chosen=next;}
    }
    if(best<0)break;
    fallback.splice(best,1);
    // Keep the old row pinned until all of this frame's uploads succeeded.
    for(const c of chosen){
      if(!c.covered){c.covered=true;builds.push(c.n);}
      keep(c);
    }
  }
  return {build:builds,pin:[...pins]};
}

