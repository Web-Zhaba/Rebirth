import { cross, dot, sub, type Vec3 } from "../geo/ellipsoid";
import type { TreeModelData } from "./treeAtlas";

type PickingMesh = Pick<TreeModelData, "positions" | "indices" | "crown">;
interface TreeShape {
  height: number;
  turn: number;
  bare: number;
  sway: readonly [number, number]; // bend at the crown in model units (a height is one unit)
  radius: number; // bounding sphere radius in model units
}

// The same indexed mesh and horizontal rotation as the near pass. Transform only trees
// whose bounding sphere meets the crosshair, and return the nearest surface rather than a cone at the trunk.
export function rayTreeSurface(origin: Vec3, ray: Vec3, tree: TreeShape, mesh: PickingMesh, reach: number): number | undefined {
  const centre: Vec3 = [-origin[0], -origin[1], tree.height * .5 - origin[2]];
  const along = Math.max(0, Math.min(reach, dot(centre, ray)));
  const radius = tree.height * (tree.radius + Math.hypot(...tree.sway));
  if (Math.hypot(centre[0] - along * ray[0], centre[1] - along * ray[1], centre[2] - along * ray[2]) > radius) return;

  const c = Math.cos(tree.turn), s = Math.sin(tree.turn);
  const pts: Vec3[] = [];
  for (let i = 0; i < mesh.positions.length; i += 3) {
    const z = mesh.positions[i + 2];
    const leaf = mesh.crown[i / 3] ? 1 - .45 * tree.bare : 1;
    const x = mesh.positions[i] * leaf, y = mesh.positions[i + 1] * leaf;
    pts.push([
      (c * x - s * y + tree.sway[0] * z * z) * tree.height,
      (s * x + c * y + tree.sway[1] * z * z) * tree.height,
      z * tree.height,
    ]);
  }
  let best: number | undefined;
  for (let i = 0; i < mesh.indices.length; i += 3) {
    const a = pts[mesh.indices[i]], b = pts[mesh.indices[i + 1]], c = pts[mesh.indices[i + 2]];
    const ab = sub(b, a), ac = sub(c, a);
    const p = cross(ray, ac), det = dot(ab, p);
    if (Math.abs(det) < 1e-8) continue;
    const t = sub(origin, a), u = dot(t, p) / det;
    if (u < 0 || u > 1) continue;
    const q = cross(t, ab), v = dot(ray, q) / det;
    if (v < 0 || u + v > 1) continue;
    const distance = dot(ac, q) / det;
    if (distance > .03 && distance <= reach && (best === undefined || distance < best)) best = distance;
  }
  return best;
}
