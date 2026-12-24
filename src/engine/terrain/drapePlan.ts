import { DRAPE_MAX_ZOOM } from "../bake/drape";
import { tileKey } from "../geo/mercator";
import { PINNED_ZOOM } from "./drapePages";

interface Tile { z: number; x: number; y: number; dist: number }

function keyAt(n: Tile, z: number): number {
  return tileKey(z, n.x >> (n.z - z), n.y >> (n.z - z));
}

// Cover the entire selection before spending spare layers on foreground detail. The old
// near-first allocation could spend its last layer partway across the horizon, then jump
// directly from street detail to z2. Use an even fallback and promote nearby residents.
export class DrapePlan {
  private counts = new Map<number, number>();
  private previous = new Set<number>();
  private order: number[] = [];
  private rank: number[] = [];

  apply(nodes: readonly Tile[], budget: number, out: Uint8Array): void {
    const { counts, previous, order, rank } = this;
    // Find the finest common quality floor that fits. Count actual distinct pages,
    // not geometry leaves (many near leaves alias the same z16 source).
    let drop = 0;
    for (;; drop++) {
      counts.clear();
      for (let i = 0; i < nodes.length; i++) {
        const n = nodes[i], top = Math.min(n.z, DRAPE_MAX_ZOOM);
        const z = out[i] = Math.max(Math.min(top, PINNED_ZOOM), top - drop);
        if (z > PINNED_ZOOM) {
          const key = keyAt(n, z);
          counts.set(key, (counts.get(key) ?? 0) + 1);
        }
      }
      if (counts.size <= Math.max(0, budget)) break;
    }

    if (drop) {
      order.length = nodes.length;
      for (let i = 0; i < nodes.length; i++) {
        const n = nodes[i];
        order[i] = i;
        // A small motion at a distance tie should not demote a settled page.
        rank[i] = n.dist * (previous.has(keyAt(n, Math.min(n.z, DRAPE_MAX_ZOOM))) ? 0.85 : 1);
      }
      order.sort((a, b) => rank[a] - rank[b] || a - b);
      for (const i of order) {
        const n = nodes[i], floor = out[i], old = keyAt(n, floor);
        for (let z = Math.min(n.z, DRAPE_MAX_ZOOM); z > floor; z--) {
          const key = keyAt(n, z), refs = counts.get(old) ?? 0;
          if (!counts.has(key) && counts.size >= budget && refs !== 1) continue;
          if (refs === 1) counts.delete(old);
          else if (refs > 1) counts.set(old, refs - 1);
          counts.set(key, (counts.get(key) ?? 0) + 1);
          out[i] = z;
          break;
        }
      }
    }
    previous.clear();
    for (const key of counts.keys()) previous.add(key);
  }
}
