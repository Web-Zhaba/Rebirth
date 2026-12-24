import type { Mesh, P3, RGB } from "./modelGeometry";

type CrownKind = "conifer" | "hemlock" | "larch" | "pine" | "birch" | "broadleaf";
type Band = readonly [height: number, radius: number];
const tint = (color: RGB, v: number): RGB => [color[0] * v, color[1] * v, color[2] * v];

// Closed, opaque low-poly solids. A wedge has a single lit facet, and adjacent wedges meet exactly.
// Every species keeps the original scattering, resource and impostor footprint; only the baked colour mesh changes.
function solid(mesh: Mesh, leaf: RGB, x: number, y: number, z: number, r: number, h: number,
  bands: Band[], n: number, phase: number, irregular = .1, squash = .9, lean = .08): void {
  const turn = 2 * Math.PI / n;
  const point = (j: number, k: number): P3 => {
    const [t, rr] = bands[k], a = phase + (j % n) * turn;
    const wave = Math.sin(3 * a + phase) * .6 + Math.cos(5 * a - phase * 1.7) * .4;
    // Ring ripples never cross neighbouring heights. Every non-tip vertex has an uphill neighbour.
    const spacing = Math.min(t - (bands[k-1]?.[0] ?? t), (bands[k+1]?.[0] ?? t) - t);
    const ripple = Math.min(.035, spacing * .34);
    const angle = a + .055 * Math.sin(2 * a + t * 5 + phase);
    const radius = r * rr * (1 + irregular * wave);
    return [x + radius * Math.cos(angle) + r * lean * t * Math.cos(phase + .3),
      y + radius * Math.sin(angle) * squash + r * lean * t * Math.sin(phase + .3),
      z + h * (t + Math.sin(2 * a + k + phase) * ripple * rr)];
  };
  for (let k = 0; k + 1 < bands.length; k++) for (let j = 0; j < n; j++) {
    const a=point(j,k), b=point(j+1,k), c=point(j+1,k+1), d=point(j,k+1);
    const edge: P3 = [b[0]-a[0]+c[0]-d[0], b[1]-a[1]+c[1]-d[1], b[2]-a[2]+c[2]-d[2]];
    const up: P3 = [c[0]+d[0]-a[0]-b[0], c[1]+d[1]-a[1]-b[1], c[2]+d[2]-a[2]-b[2]];
    const nx=edge[1]*up[2]-edge[2]*up[1], ny=edge[2]*up[0]-edge[0]*up[2], nz=edge[0]*up[1]-edge[1]*up[0];
    const len=Math.hypot(nx,ny,nz)||1, norm: P3=[nx/len,ny/len,nz/len];
    const shade=tint(leaf,.97+.035*Math.cos(4*j+2.7*k+phase));
    const v=(p:P3)=>mesh.vert(p[0],p[1],Math.min(1,p[2]),norm,shade);
    const i=v(a), l=v(c);
    if (bands[k][1] > 0) mesh.idx(i,v(b),l);
    if (bands[k+1][1] > 0) mesh.idx(i,l,v(d));
  }
}

// AB: all the spruce skirts are rings in ONE continuous shell. None is a side cone, so the crown has one leader
// even from the far side. Facets widen at four different heights; the original forest still varies height and yaw.
export function fullCrown(mesh: Mesh, kind: CrownKind, leaf: RGB): void {
  if (kind === "birch" || kind === "broadleaf") {
    const birch=kind==="birch", r=birch?.182:.293, z=birch?.385:.306, h=1-z;
    const lobes: readonly [number,number,number,number,number][] = [
      [.8,.52,.025,.78,.51], [3.1,.60,.145,.84,.54], [5.24,.39,.255,.83,.50], [2,.09,.43,.76,.57],
    ];
    for (const [phase,off,bottom,width,height] of lobes) {
      solid(mesh,tint(leaf,.93+bottom*.21),r*off*Math.cos(phase),r*off*Math.sin(phase),
        z+h*bottom,r*width,h*height,[[0,0],[.16,.77],[.45,1],[.78,.74],[1,0]],7,phase,.16,.90,.12);
    }
    return;
  }
  const pine=kind==="pine", larch=kind==="larch", hemlock=kind==="hemlock";
  const z=pine?.394:larch?.154:hemlock?.134:.093, width=pine?.314:larch?.226:hemlock?.269:.268;
  const phase=pine?1.57:larch?2.16:hemlock?.25:.84;
  const shell:Band[]=[[0,0],[.088,1],[.215,.83],[.264,.65],[.297,.875],[.451,.66],
    [.49,.50],[.528,.71],[.669,.485],[.70,.35],[.742,.463],[.868,.237],[1,0]];
  // A true zero radius at the top and zero axis lean keep the bark centre and unique crown tip coincident.
  solid(mesh,leaf,0,0,z,width,1-z,shell,8,phase,.135,.97,0);
}
