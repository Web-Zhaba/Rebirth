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
        expect(m.indices.length / 3).toBeLessThan(160);
        expect(m.positions.length / 3).toBeLessThan(205);
        expect(m.positions.every(Number.isFinite)).toBe(true);
        expect(Math.max(...m.positions.filter((_, i) => i % 3 === 2))).toBeCloseTo(1);
        expect(m.crown.every(v => v === 0 || v === 1)).toBe(true);
    }
    expect(models[0].positions).toEqual(buildTree("conifer").positions);
    expect(models[0].resourceShape?.positions).toEqual(buildTree("conifer", 0, false).positions);
    expect(models[0].resourceShape?.indices).toEqual(buildTree("conifer", 0, false).indices);
    expect(models[0].positions).not.toEqual(models[3].positions);
});

it("tags only leaf and needle sprays, preserving trunk materials and all resource shapes", () => {
    const m=buildTree("conifer"), uv=m.facade.filter((_,k)=>k%4===3);
    const marked=uv.map((v,i)=>v===-42?i:-1).filter(i=>i>=0);
    expect(marked.length).toBeGreaterThan(40);
    for(const i of marked){
        expect(m.crown[i]).toBe(1);
        expect(m.facade[4*i]).toBeGreaterThanOrEqual(0);
        expect(Math.abs(m.facade[4*i+1])).toBeLessThanOrEqual(1);
    }
    expect(buildTree("willow").facade).not.toContain(-42);
    for (const kind of ["birch", "broadleaf"] as const) {
      const tree = buildTree(kind);
      expect(tree.resourceShape?.positions).toEqual(buildTree(kind, 0, false).positions);
      expect(tree.facade.some((x,i) => i%4===0 && x>=128)).toBe(true);
      expect(tree.indices.length/3).toBeLessThan(190);
    }
});
