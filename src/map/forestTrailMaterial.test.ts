import { expect, it } from "vitest";
import { makeWildland, WILD_SIDE } from "../sim/wildland";
import { markForestTrail } from "./forestTrailMaterial";
import { buildRoadModel } from "./roadModels";
import { buildTree } from "./treeModels";
it("marks surveyed forest soil only; preserves integer material, geometry and road topology", () => {
    const cells = new Uint8Array(WILD_SIDE ** 2);
    for (let y = 0; y < WILD_SIDE; y++)
        for (let x = (WILD_SIDE - 1) / 2 + 1; x < WILD_SIDE; x++)
            cells[y * WILD_SIDE + x] = 1;
    const survey = makeWildland(cells, true);
    for (const kind of ["path", "dirt", "stone", "bridge"] as const) {
        const m = buildRoadModel([[-16, 0], [16, 0]], kind), initial = [...m.facade], pos = [...m.positions], idx = [...m.indices];
        markForestTrail(m, undefined);
        expect(m.facade).toEqual(initial);
        markForestTrail(m, survey);
        expect(m.positions).toEqual(pos);
        expect(m.indices).toEqual(idx);
        for (let i = 3; i < initial.length; i += 4) {
            expect(Math.floor(m.facade[i] + .5)).toBe(initial[i]);
        }
        if (kind === "path" || kind === "dirt") {
            expect(m.facade.some((x, i) => i % 4 === 3 && x !== initial[i])).toBe(true);
            for (let v = 0; v < pos.length / 3; v++)
                if (pos[3 * v] < 0)
                    expect(m.facade[4 * v + 3]).toBe(initial[4 * v + 3]);
        }
        else
            expect(m.facade).toEqual(initial);
    }
});
it("bakes different, bounded, deterministic conifer silhouettes for both atlas and near trees", () => {
    const models = (["conifer", "hemlock", "pine", "larch"] as const).map(k => buildTree(k));
    for (const m of models) {
        expect(m.indices.length / 3).toBeLessThan(212);
        expect(m.positions.length / 3).toBeLessThan(440);
        expect(m.positions.every(Number.isFinite)).toBe(true);
        expect(Math.max(...m.positions.filter((_, i) => i % 3 === 2))).toBeCloseTo(1);
        expect(m.crown.every(v => v === 0 || v === 1)).toBe(true);
    }
    expect(models[0].positions).toEqual(buildTree("conifer").positions);
    expect(models[0].resourceShape?.positions).toEqual(buildTree("conifer", 0, false).positions);
    expect(models[0].resourceShape?.indices).toEqual(buildTree("conifer", 0, false).indices);
    expect(models[0].positions).not.toEqual(models[3].positions);
});

it("keeps all six crowns opaque, three-dimensional and separate from the resource mesh", () => {
    for (const kind of ["birch", "broadleaf", "conifer", "hemlock", "pine", "larch"] as const) {
        const tree = buildTree(kind), old = buildTree(kind, 0, false);
        expect(tree.resourceShape?.positions).toEqual(old.positions);
        expect(tree.resourceShape?.indices).toEqual(old.indices);
        expect(tree.facade).not.toContain(-42); // no alpha-cut cards or perforations
        const leaves = tree.crown.flatMap((c,i) => c ? [tree.positions.slice(3*i, 3*i+3)] : []);
        const span = (k: number) => Math.max(...leaves.map(p=>p[k])) - Math.min(...leaves.map(p=>p[k]));
        expect(span(0)).toBeGreaterThan(.28);
        expect(span(1)).toBeGreaterThan(.26);
        expect(span(2)).toBeGreaterThan(.45);
        // A closed surface has exactly two neighbouring triangles at every edge. Split normals are folded by position.
        const edges = new Map<string, number>();
        const key = (i: number) => tree.positions.slice(i*3,i*3+3).map(n=>Math.round(n*1e6)).join(",");
        for(let i=0;i<tree.indices.length;i+=3) {
            const ids=tree.indices.slice(i,i+3);
            if(!ids.every(v=>tree.crown[v])) continue;
            for(let j=0;j<3;j++){
                const k=[key(ids[j]),key(ids[(j+1)%3])].sort().join("|");
                edges.set(k,(edges.get(k)??0)+1);
            }
        }
        expect([...edges.values()].every(count=>count===2)).toBe(true);

        expect(tree.indices.length/3).toBeLessThan(212);
        expect(buildTree(kind,2)).toEqual(buildTree(kind,2,false));
    }
});
