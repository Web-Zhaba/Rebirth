import { Mesh, type RGB, type P3 } from "./modelGeometry";
type Needle = "conifer" | "hemlock" | "larch" | "pine";
// One baked mesh per species (also feeds the distant atlas). Offset whorls leave glimpses of trunk and sky;
// a pair of irregular, folded needle sprays replaces each straight skirt. No instance or scatter changes.
export function needleBoughs(mesh: Mesh, kind: Needle, leaf: RGB): void {
    const pine = kind === "pine", larch = kind === "larch";
    const bottom = pine ? .56 : larch ? .2 : .13;
    const tiers = pine ? 5 : larch ? 7 : 6, count = pine ? 5 : 4;
    for (let j = 0; j < tiers; j++) {
        const f = j / (tiers - 1), z = bottom + (1 - bottom) * f * .89;
        const spread = (pine ? .28 : larch ? .23 : .256) * Math.pow(1 - f * .84, pine ? .60 : .80);
        for (let i = 0; i < count; i++) {
            const seed = i * 7.31 + j * 4.79 + (larch ? 1.9 : pine ? 2.7 : kind === "hemlock" ? 1.3 : 0);
            const angle = i * Math.PI * 2 / count + j * 2.39 + .22 * Math.sin(seed);
            const c = Math.cos(angle), s = Math.sin(angle);
            const r = spread * (.91 + .14 * Math.sin(seed * 1.63)), w = r * (pine ? .62 : larch ? .42 : .54);
            const sag = r * (pine ? .19 : .48), rise = (1 - bottom) / tiers;
            const at = (d: number, t: number, h: number): P3 => [c * d - s * t, s * d + c * t, h];
            const root = at(-r * .08, 0, Math.min(.978, z + rise * .76));
            const ridge = at(r * .48, w * .04, z + (.085 * Math.sin(seed * 1.8) - sag * .13) * (1-f));
            const l = at(r * .76, w, z - sag * (.47 + .34 * Math.sin(seed))), rgt = at(r * .69, -w * .82, z - sag * (.63 + .31 * Math.cos(seed)));
            const tip = at(r, w * .13, z - sag);
            const a = leaf.map(u => u * (.87 + .22 * f + .13 * Math.cos(seed))) as RGB;
            const b = leaf.map(u => u * (.82 + .19 * f + .09 * Math.sin(seed))) as RGB;
            // Baked branch coordinates; -42 is read only by the tree mesh uploader.
            const vertex = (p: P3, n: P3, t: RGB, along: number, across: number) => mesh.vert(p[0], p[1], p[2], n, t, [j*9+i+along, across, 0, -42]);
            const m: P3 = [c * .67, s * .67, .742];
            const lp: P3 = [c * .47 - s * .68, s * .47 + c * .68, .56], rp: P3 = [c * .47 + s * .68, s * .47 - c * .68, .56];
            const v0 = vertex(root, m, b, .001, 0), v1 = vertex(ridge, m, a, .47, 0), v2 = vertex(l, lp, a, .71, 1);
            const v3 = vertex(rgt, rp, b, .63, -1), v4 = vertex(tip, m, a, .998, 0);
            mesh.idx(v0, v1, v2);
            mesh.idx(v1, v4, v2);
            mesh.idx(v0, v3, v1);
            mesh.idx(v1, v3, v4);
        }
    }
    // Slim terminal leader, rather than a flat rosette at the very top.
    const tip: P3 = [.008, -.004, 1];
    for (let i = 0; i < 5; i++) {
        const a = i * 2 * Math.PI / 5, b = (i + 1) * 2 * Math.PI / 5;
        mesh.flat([.035 * Math.cos(a), .035 * Math.sin(a), .895], [.035 * Math.cos(b), .035 * Math.sin(b), .895], tip, leaf);
    }
}
