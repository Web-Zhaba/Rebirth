import { triangulate } from "../../map/modelGeometry";
import { edgeFrame } from "../../buildings/facade";
import type { InteriorLayout, RoomBox, RoomPoint } from "../../buildings/interior";

type Color = readonly [number, number, number];
const dark: Color = [.23, .125, .074], pine: Color = [.59, .385, .225], iron: Color = [.16, .155, .145];
const wood = 1, brick = 2, fabric = 3, glow = 4;
const russet: Color = [.59, .215, .105];

export function houseVertices(layout: InteriorLayout): Float32Array {
  const values: number[] = [];
  const tri = (a: RoomPoint, b: RoomPoint, c: RoomPoint, col: Color, material: number) => {
    const [ux, uy, uz] = b.map((v, i) => v - a[i]), [vx, vy, vz] = c.map((v, i) => v - a[i]);
    const n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
    const len = Math.hypot(...n) || 1;
    const shade = .8 + .2 * Math.abs(n[2]) / len + (.045 * n[0] + .065 * n[1]) / len;
    for (const p of [a, b, c]) values.push(...p, ...col.map(v => v * shade), material);
  };
  const quad = (a: RoomPoint, b: RoomPoint, c: RoomPoint, d: RoomPoint, color: Color, mat = 0) => {
    tri(a, b, c, color, mat); tri(a, c, d, color, mat);
  };
  const box = ([a, b, c, d]: RoomBox, z0: number, z1: number, color: Color, mat = wood) => {
    const p: RoomPoint = [a, b, z0], q: RoomPoint = [c, b, z0], r: RoomPoint = [c, d, z0], s: RoomPoint = [a, d, z0];
    const P: RoomPoint = [a, b, z1], Q: RoomPoint = [c, b, z1], R: RoomPoint = [c, d, z1], S: RoomPoint = [a, d, z1];
    quad(p,q,Q,P,color,mat); quad(q,r,R,Q,color,mat); quad(r,s,S,R,color,mat); quad(s,p,P,S,color,mat);
    quad(P,Q,R,S,color,mat); quad(s,r,q,p,color,mat);
  };

  const { ring, height } = layout;
  for (const [[u0, v0], [u1, v1], [u2, v2]] of triangulate(ring) ?? []) {
    tri([u0,v0,0], [u1,v1,0], [u2,v2,0], [.45,.29,.166], wood);
    tri([u0,v0,height], [u2,v2,height], [u1,v1,height], [.38,.226,.122], wood);
  }
  for (let i = 0; i < ring.length; i++) {
    const e = edgeFrame(ring, i);
    const panel = (a: number, b: number, z0: number, z1: number, col: Color, mat = wood, offset = 0) => {
      const p = (s: number, z: number): RoomPoint => [e.m[0] + e.t[0] * s - e.n[0] * offset, e.m[1] + e.t[1] * s - e.n[1] * offset, z];
      quad(p(a,z0),p(b,z0),p(b,z1),p(a,z1),col,mat);
    };
    for (let z = .08; z < height; z += .25) {
      panel(-e.len / 2, e.len / 2, z - .08, Math.min(height, z + .17), z % .5 < .2 ? pine : [.55,.335,.20]);
      panel(-e.len / 2, e.len / 2, z + .14, Math.min(height, z + .17), [.35,.187,.10], wood, .008);
    }
    panel(-e.len / 2, e.len / 2, 0, .13, dark, wood, .026);
    panel(-e.len / 2, e.len / 2, height - .16, height, dark, wood, .027);
    if (i === layout.doorEdge) {
      const f = layout.fixtures[0];
      box(f.box, .045, f.height, [.35,.196,.103]);
      for (const p of [-.61, .53]) box([p,.20,p + .08,.36], .04, 2.12, dark);
      box([-.61,.20,.61,.36], 2.03, 2.12, dark);
      for (const h of [.48, 1.53]) box([-.56,.278,.56,.331], h, h + .10, dark);
      box([.27,.30,.39,.39], .94, 1.02, iron, 0);
    } else if (e.len > 3) {
      // The room is isolated from the streamed world, so the panes catch sky light without drawing outside terrain.
      const offset = (i - layout.doorEdge + ring.length) % ring.length === 2 ? .0 : e.len * .17;
      const w = .51;
      panel(offset - w, offset + w, .98, 1.9, [.54,.66,.68], glow, .021);
      for (const p of [-w, -.023, w - .045]) panel(offset + p, offset + p + .045, .95, 1.93, dark, wood, .034);
      for (const h of [.95,1.43,1.9]) panel(offset - w, offset + w, h, h + .036, dark, wood, .035);
    }
  }

  for (const f of layout.fixtures) {
    const [a, b, c, d] = f.box;
    const legs = (width: number, top: number, color = dark) => {
      for (const x of [a + .04, c - width - .04]) for (const y of [b + .04, d - width - .04]) {
        box([x,y,x + width,y + width], 0, top, color);
      }
    };
    const middle = (a + c) / 2, depth = (b + d) / 2;
    if (f.id === "table") {
      legs(.10,.80);
      box(f.box, .79, .85, pine);
      box([middle - .25, b + .015, middle + .25, d - .015], .851, .86, [.48,.211,.105], fabric);
      box([middle - .24, depth - .14, middle + .08, depth + .14], .86, .891, [.68,.36,.15], 0);
      box([middle + .16, depth - .07, middle + .29, depth + .07], .86, .96, [.61,.46,.31], 0);
    } else if (f.id === "bench") {
      legs(.12,.43);
      box(f.box,.42,.49,pine);
      box([a + .045,d - .105,c - .045,d],.49,.89,dark);
      box([a + .1,b + .12,c - .1,d - .08],.49,.55,russet,fabric);
    } else if (f.id === "bed") {
      legs(.13,.5);
      box(f.box,.35,.55,pine);
      box([a + .06,b + .07,c - .06,d - .07],.55,.65,[.75,.65,.49],fabric);
      box([a + .04,b + .06,c - .04,d - .56],.65,.73,russet,fabric);
      box([a + .1,d - .48,c - .1,d - .14],.65,.73,[.87,.78,.62],fabric);
      box([a,b,a + .12,d],.46,.57,dark);
      box([a,d - .11,c,d],.53,1.04,dark);
    } else if (f.id === "chest") {
      box(f.box, .045, .49, [.39,.227,.113]);
      box([a-.025,b-.02,c+.025,d+.02], .474, .60, pine);
      for (const x of [a + .13, c - .19]) box([x,b-.025,x+.057,b-.003],.08,.61,iron,0);
      box([middle-.06,b-.034,middle+.06,b-.006],.41,.56,iron,0);
    } else if (f.id === "stove") {
      box(f.box,0,1.14,[.70,.57,.40],brick);
      box([a + .57,b + .57,c - .10,d - .08],1.14,height,[.65,.53,.38],brick);
      box([a + .28,b - .025,c - .29,b + .01],.30,.72,iron,0);
      box([a + .40,b - .033,c - .42,b - .024],.39,.57,[.96,.37,.075],glow);
      box([a + .16,b + .20,c - .16,d - .17],1.13,1.20,[.54,.40,.25],0);
    }
  }

  if (ring.every(([a,b], i) => {
    const [c,d] = ring[(i+1) % ring.length];
    const x = c - a, y = d - b;
    return [[-.66,1.55],[.66,1.55],[-.66,3.8],[.66,3.8]].every(([u,v]) => x * (v-b) - y * (u-a) >= 0);
  })) {
    box([-.64,1.58,.64,3.75],.002,.013,[.41,.148,.073],fabric);
    for (let i = 0; i < 8; i++) {
      const v = 1.68 + i * .271;
      box([-.53,v,.53,v + .024],.013,.018,[.68,.37,.149],fabric);
    }
  }
  return new Float32Array(values);
}
