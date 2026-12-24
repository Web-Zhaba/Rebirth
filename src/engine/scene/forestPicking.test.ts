import { describe, expect, it } from "vitest";
import { buildTree } from "../../map/treeModels";
import { impostorRadius } from "./treeAtlas";
import { rayTreeSurface } from "./forestPicking";

describe("tree mesh picking", () => {
  const mesh = buildTree("pine", 0);
  const tree = { height: 13, turn: 1.4, bare: 0, sway: [0, 0] as const, radius: impostorRadius(mesh) };

  it("finds the trunk of the near mesh, but not a ray going away or into empty sky", () => {
    const d = rayTreeSurface([0, -3, 1.55], [0, 1, 0], tree, mesh, 4);
    expect(d).toBeGreaterThan(2);
    expect(d).toBeLessThan(3);
    expect(rayTreeSurface([0, -3, 1.55], [0, -1, 0], tree, mesh, 4)).toBeUndefined();
    expect(rayTreeSurface([0, -3, 1.55], [0, 0, 1], tree, mesh, 4)).toBeUndefined();
    expect(rayTreeSurface([0, -6, 1.55], [0, 1, 0], tree, mesh, 4)).toBeUndefined();
  });

  it("does not mistake the wide crown's bounding sphere for the trunk at eye level", () => {
    expect(rayTreeSurface([1, -3, 1.55], [0, 1, 0], tree, mesh, 4)).toBeUndefined();
  });
});
