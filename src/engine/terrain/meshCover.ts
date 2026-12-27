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

// Pick up to `maxCount` local ancestors covering every unready leaf so `meshCover` never
// has to fall back to the root node (z0, whose flat cells sag tens of km underground).
// Reuses already-ready local ancestors so multi-frame streaming keeps them pinned for free.
export function standIns<T extends { parent: T | null }>(
  leaves: readonly T[],
  ready: (n: T) => boolean,
  maxCount: number,
  minStep = 3,
): T[] {
  const missing: T[] = [];
  for (const leaf of leaves) if (!ready(leaf)) missing.push(leaf);
  if (!missing.length || maxCount <= 0) return [];
  const reuseLimit = minStep + 2;
  const reused = new Set<T>();
  const uncovered: T[] = [];
  for (const leaf of missing) {
    let n = leaf.parent;
    let existing: T | null = null;
    for (let d = 1; n && d <= reuseLimit; d++) {
      if (ready(n) && (n.parent !== null || d === 1)) {
        existing = n;
        break;
      }
      if (n.parent === null || n.parent.parent === null) break;
      n = n.parent;
    }
    if (existing) reused.add(existing);
    else uncovered.push(leaf);
  }
  if (!uncovered.length) return [...reused].slice(0, maxCount);
  for (let step = minStep; ; step++) {
    const needed = new Set<T>();
    let canStepUp = false;
    for (const leaf of uncovered) {
      let n = leaf.parent;
      let target: T | null = null;
      let existing: T | null = null;
      for (let d = 1; n && d <= step; d++) {
        const atTop = n.parent === null || n.parent.parent === null;
        if (ready(n) && (n.parent !== null || d === 1)) {
          existing = n;
          break;
        }
        target = n;
        if (atTop) break;
        n = n.parent;
      }
      if (existing) {
        reused.add(existing);
      } else if (target) {
        needed.add(target);
        if (target.parent && target.parent.parent !== null) canStepUp = true;
      }
    }
    if (needed.size <= maxCount || !canStepUp) {
      const out = [...needed];
      for (const n of reused) {
        if (out.length >= maxCount) break;
        if (!needed.has(n)) out.push(n);
      }
      return out.slice(0, maxCount);
    }
  }
}
