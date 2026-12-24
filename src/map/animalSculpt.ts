import { Mesh, type P3, type RGB } from "./modelGeometry";

type Section = readonly [number, number, number, number, number];
type Ring = P3[];
const axis: P3 = [1, 0, 0];
const minus = (a: P3, b: P3): P3 => [a[0]-b[0], a[1]-b[1], a[2]-b[2]];
const dot = (a: P3, b: P3) => a[0]*b[0] + a[1]*b[1] + a[2]*b[2];
const cross = (a: P3, b: P3): P3 => [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]];
const unit = (p: P3, fallback: P3 = axis): P3 => {
  const d = Math.hypot(...p);
  return d < 1e-10 ? fallback : [p[0]/d, p[1]/d, p[2]/d];
};
const circle = (sides: number, at: (c: number, s: number) => P3): Ring =>
  Array.from({length: sides}, (_, i) => at(Math.cos(i*2*Math.PI/sides), Math.sin(i*2*Math.PI/sides)));
const lerpColor = (a: RGB, b: RGB, t: number): RGB =>
  [a[0]+(b[0]-a[0])*t, a[1]+(b[1]-a[1])*t, a[2]+(b[2]-a[2])*t];

// All sculptures face +u. Profiles control the outline; each facet has a soft
// transition along the spine but a distinct plane across it. No textures or extra draw calls.
export class AnimalSculpt {
  constructor(private readonly mesh: Mesh, private readonly z: number) {}

  tri(a: P3, b: P3, c: P3, color: RGB): void {
    const n = unit(cross(minus(b,a), minus(c,a)));
    const vert = (p: P3) => this.mesh.vert(p[0], p[1], this.z+p[2], n, color);
    this.mesh.idx(vert(a), vert(b), vert(c));
  }

  private skin(rings: Ring[], coat: RGB, belly: RGB = coat, rowCoat?: readonly RGB[], rowBelly?: readonly RGB[]): void {
    const m = this.mesh, end = rings.length-1, n = rings[0].length;
    const vert = (p: P3, normal: P3, color: RGB) => m.vert(p[0], p[1], this.z+p[2], normal, color);
    const color = (k: number, i: number) => lerpColor(rowCoat?.[k] ?? coat, rowBelly?.[k] ?? (rowCoat?.[k] ?? belly), Math.max(0, -Math.sin(i*2*Math.PI/n)));
    const isPole = (row: Ring) => Math.hypot(...minus(row[0],row[1])) < 1e-8;
    const pole = rings.map(isPole);
    const colors = rings.map((row,k) => row.map((_, i) => color(k,i)));
    for (let i=0; i<n; i++) {
      const j = (i+1)%n;
      let a = 0, b = 0;
      for (let k=0; k<=end; k++) {
        const prev = rings[Math.max(0,k-1)], next = rings[Math.min(end,k+1)];
        const row = rings[k], wide = pole[k] ? (k===0 ? next : prev) : row;
        const across = minus(wide[j],wide[i]);
        const v = (s: number) => {
          const along = minus(next[s],prev[s]);
          const facet = unit(cross(across,along));
          const arc = minus(wide[(s+1)%n],wide[(s+n-1)%n]);
          const smooth = unit(cross(arc,along),facet);
          const normal = unit([facet[0]*.40+smooth[0]*.60,facet[1]*.40+smooth[1]*.60,facet[2]*.40+smooth[2]*.60]);
          return vert(row[s],normal,colors[k][s]);
        };
        const c = v(i), d = v(j);
        if (k) {
          if (!pole[k-1]) m.idx(a,b,c);
          if (!pole[k]) m.idx(b,d,c);
        }
        a = c; b = d;
      }
    }
    for (const k of [0,end]) {
      if (pole[k]) continue;
      const row = rings[k], n0 = unit(cross(minus(row[1],row[0]),minus(row[2],row[0])));
      const normal: P3 = k ? n0 : [-n0[0],-n0[1],-n0[2]];
      const cap = row.map((p,i)=>vert(p,normal,colors[k][i]));
      for (let i=1;i<n-1;i++) {
        if (k) m.idx(cap[0],cap[i],cap[i+1]);
        else m.idx(cap[0],cap[i+1],cap[i]);
      }
    }
  }

  loft(rows: readonly Section[], coat: RGB, belly: RGB = coat, sides = 8, rowCoat?: readonly RGB[], rowBelly?: readonly RGB[]): void {
    this.skin(rows.map(([u,v,z,rv,rz])=>circle(sides,(c,s)=>[u,v+c*rv,z+s*rz])),coat,belly,rowCoat,rowBelly);
  }

  ball([u,v,z]: P3, [ru,rv,rz]: P3, coat: RGB, belly: RGB = coat): void {
    this.loft([[-1,0],[-.50,.86],[.50,.86],[1,0]].map(([x,r]): Section =>
      [u+x*ru,v,z,rv*r,rz*r]),coat,belly,6);
  }

  leg(rows: readonly Section[], coat: RGB, sides = 6, rowColors?: readonly RGB[]): void {
    this.skin(rows.map(([u,v,z,ru,rv])=>circle(sides,(c,s)=>[u+c*ru,v+s*rv,z])),coat,coat,rowColors);
  }

  // Parallel transport keeps a swept tail or antler from twisting when a joint turns vertical.
  tube(path: readonly P3[], radii: readonly number[], coat: RGB, sides = 6): void {
    let last: P3 | undefined;
    this.skin(path.map((p,i)=>{
      const t = unit(minus(path[Math.min(path.length-1,i+1)],path[Math.max(0,i-1)]));
      const ref = last ?? (Math.abs(t[1]) < .85 ? [0,1,0] : [0,0,1]);
      const d = dot(ref,t);
      const a = unit([ref[0]-d*t[0],ref[1]-d*t[1],ref[2]-d*t[2]],unit(cross(t,axis),[0,1,0]));
      const b = cross(t,a);
      last = a;
      return circle(sides,(c,s)=>[p[0]+radii[i]*(a[0]*c+b[0]*s),p[1]+radii[i]*(a[1]*c+b[1]*s),p[2]+radii[i]*(a[2]*c+b[2]*s)]);
    }),coat);
  }
}
