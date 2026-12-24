import { Mesh, type P3, type RGB } from "./modelGeometry";

interface Limb { angle: number; fork: P3; tip: P3; width: number; index: number }

// Side shoots climb a slender birch or spread from a broadleaf trunk. The topmost sprays replace the pointed tip
// of the old solid crown. A few dark twigs stay visible in the gaps and through seasonal leaf loss.
function limbs(birch: boolean): Limb[] {
  return Array.from({ length: birch ? 12 : 14 }, (_, i) => {
    const t = i / (birch ? 11 : 13), a = i * 2.393 + .31 * Math.sin(i * 5.3);
    const reach = (birch ? .19 : .31) * (.44 + .56 * Math.sin(.42 + t * 2.72)) * (.88 + .15 * Math.cos(i * 1.8));
    const top = .46 + .455 * t + .022 * Math.sin(i * 5);
    const fork: P3 = [.015 * t, -.022 * t, top - (birch ? .18 : .14)];
    return { angle: a, fork, index: i, tip: [fork[0] + reach * Math.cos(a), fork[1] + reach * Math.sin(a), top],
      width: (birch ? .103 : .16) * (.66 + .34 * Math.sin(.75 + 2.2 * t)) };
  });
}
export function deciduousSprays(mesh: Mesh, birch: boolean, bark: RGB, leaves: RGB): number {
  const shoots = limbs(birch);
  for (const { angle, fork, tip } of shoots) {
    const w=birch ? .012 : .017, dx=-Math.sin(angle)*w, dy=Math.cos(angle)*w;
    const base1:P3=[fork[0]-dx,fork[1]-dy,fork[2]],base2:P3=[fork[0]+dx,fork[1]+dy,fork[2]];
    const crest:P3=[fork[0],fork[1],fork[2]+w*1.6];
    mesh.flat(base1,crest,tip,bark); mesh.flat(crest,base2,tip,bark); mesh.flat(base2,base1,tip,bark);
  }
  const start = mesh.m.positions.length / 3;
  for (const { angle, fork, tip, index, width } of shoots) {
    // Folded, overlapping sprays rather than intersecting spheres. A second plane gives the branch volume from above.
    for (let k=0;k<2;k++) {
      const a=angle + (k ? 1.08 : -.22), c=Math.cos(a),s=Math.sin(a), w=width*(k ? .79 : 1);
      const centre:P3=[tip[0]*.91+fork[0]*.09,tip[1]*.91+fork[1]*.09,tip[2]-(k ? .018:0)];
      const breadth = k ? .62 : .86, drop = k ? 1.02 : .61;
      const tint=leaves.map(ch=>ch*(.66 + .019*index+.11*k)) as RGB;
      const vert=(u:number,v:number,h:number,n:P3) => mesh.vert(centre[0]+c*(u-.48)*w*1.75-s*v*w*breadth,
        centre[1]+s*(u-.48)*w*1.75+c*v*w*breadth,Math.min(1,centre[2]+h*w-v*w*drop*.38),n,tint,[128+index*2+k+u,v,0,-42]);
      const br=vert(.001,0,-.17,[.25*c,.25*s,.968]);
      const mid=vert(.47,0,.60,[.35*c,.35*s,.936]);
      const left=vert(.47,1,-.13,[.22*c-.67*s,.22*s+.67*c,.71]);
      const right=vert(.62,-1,-.24,[.22*c+.67*s,.22*s-.67*c,.71]);
      const end=vert(.998,0,-.48,[.77*c,.77*s,.64]);
      mesh.idx(br,mid,left);mesh.idx(mid,end,left);mesh.idx(br,right,mid);mesh.idx(mid,right,end);
    }
  }
  return start;
}
