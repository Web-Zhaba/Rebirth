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
