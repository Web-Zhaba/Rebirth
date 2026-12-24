type XY=[number,number];
const EPS=.005;
// Used only if the cheapest live route changed. Constrain a re-trace to collinear,
// overlapping saved segments, then compare the entire walked curve. Adding a cheaper
// road doesn't strand a convoy on an intact one; a geometric crossing isn't a junction.
export function pinnedCorridor(path:XY[]){
  const buckets=new Map<string,[number,number][]>();
  const interval=(a:XY,b:XY)=>{
    const dx=b[0]-a[0],dy=b[1]-a[1],len=Math.hypot(dx,dy);if(len<1e-6)return;
    const sign=(Math.abs(dx)>Math.abs(dy)?dx:dy)>=0?1:-1,ux=sign*dx/len,uy=sign*dy/len;
    const lo=ux*a[0]+uy*a[1],hi=ux*b[0]+uy*b[1];
    return {k:Math.round(Math.atan2(uy,ux)*1e6),h:Math.round((ux*a[1]-uy*a[0])*20),lo:Math.min(lo,hi),hi:Math.max(lo,hi)};
  };
  for(let i=1;i<path.length;i++){
    const v=interval(path[i-1],path[i]);if(!v)continue;
    const k=v.k+":"+v.h,items=buckets.get(k)??[];items.push([v.lo,v.hi]);buckets.set(k,items);
  }
  for(const [k,items] of buckets){
    items.sort((a,b)=>a[0]-b[0]);const spans:[number,number][]=[];
    for(const s of items){const last=spans.at(-1);if(last&&s[0]<=last[1]+EPS)last[1]=Math.max(last[1],s[1]);else spans.push(s);}
    buckets.set(k,spans);
  }
  return (a:XY,b:XY,full=false)=>{
    const v=interval(a,b);if(!v)return true;
    for(let i=-1;i<=1;i++)for(let j=-1;j<=1;j++){
      const rows=buckets.get((v.k+i)+":"+(v.h+j));if(!rows)continue;
      let l=0,h=rows.length;while(l<h){const m=(l+h)>>>1;if(rows[m][1]<=v.lo+1e-6)l=m+1;else h=m;}
      if(l<rows.length && (full ? rows[l][0]<=v.lo+EPS&&rows[l][1]>=v.hi-EPS : rows[l][0]<v.hi-1e-6))return true;
    }
    return false;
  };
}
// Two equivalent alignments can differ in the number of vertices after an edge split.
// Compare all vertices by arc length in both directions. No shortcut or bridge hop can match.
export function sameAlignment(a:XY[],b:XY[]){
  const dist=(u:XY,v:XY)=>Math.hypot(v[0]-u[0],v[1]-u[1]);
  const on=(p:XY[],q:XY[])=>{
    let s=0,j=1,base=0,len=dist(q[0],q[1]);
    for(let i=0;i<p.length;i++){
      if(i)s+=dist(p[i-1],p[i]);
      while(s>base+len&&j<q.length-1){base+=len;j++;len=dist(q[j-1],q[j]);}
      if(s>base+len+EPS)return false;
      const t=len?Math.min(1,Math.max(0,(s-base)/len)):0;
      if(Math.hypot(p[i][0]-q[j-1][0]-(q[j][0]-q[j-1][0])*t,p[i][1]-q[j-1][1]-(q[j][1]-q[j-1][1])*t)>EPS)return false;
    }return true;
  };return a.length>=2&&b.length>=2&&on(a,b)&&on(b,a);
}
