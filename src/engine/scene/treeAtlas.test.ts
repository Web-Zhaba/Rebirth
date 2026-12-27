import { expect, it } from "vitest";
import { CLUSTER_MEMBERS, clusterBounds, clusterRadius, IMPOSTOR_STEP, IMPOSTOR_VIEWS, impostorBounds, impostorRadius } from "./treeAtlas";

it("trims empty atlas space without clipping an asymmetric crown at any elevation", () => {
  const positions = [0, 0, 0, -0.07, 0.21, 0.7, 0.18, -0.08, 0.75, 0, 0, 1];
  const radius = impostorRadius({ positions });
  for (let v = 0; v < IMPOSTOR_VIEWS; v++) {
    const angle = v * IMPOSTOR_STEP * Math.PI / 180;
    const [left, bottom, right, top] = impostorBounds(positions, radius, angle);
    expect(Math.max(-left, -bottom, right, top)).toBeLessThanOrEqual(1);
    expect(right - left).toBeLessThan(1);
    expect(right).toBeGreaterThan(-left);
    for (let i = 0; i < positions.length; i += 3) {
      const x = positions[i] / radius;
      const y = (positions[i + 1] * Math.sin(angle) + (positions[i + 2] - 0.5) * Math.cos(angle)) / radius;
      expect(Math.min(x - left, right - x, y - bottom, top - y)).toBeGreaterThan(0.05);
    }
  }
});

it("computes conservative macro forest cluster bounds covering every member", () => {
  const positions = [0, 0, 0, -0.18, 0.12, 0.65, 0.2, -0.1, 0.7, 0, 0, 1];
  const radius = clusterRadius({ positions });
  expect(radius).toBeGreaterThan(impostorRadius({ positions }));
  for (let v = 0; v < IMPOSTOR_VIEWS; v++) {
    const angle = v * IMPOSTOR_STEP * Math.PI / 180;
    const [left, bottom, right, top] = clusterBounds(positions, radius, angle);
    expect(Math.max(-left, -bottom, right, top)).toBeLessThanOrEqual(1);
    for (const mem of CLUSTER_MEMBERS) {
      const cs = Math.cos(mem.yaw), sn = Math.sin(mem.yaw);
      for (let i = 0; i < positions.length; i += 3) {
        const px = ((cs * positions[i] - sn * positions[i + 1]) * mem.scale + mem.x) / radius;
        const py = (sn * positions[i] + cs * positions[i + 1]) * mem.scale + mem.y;
        const pz = positions[i + 2] * mem.scale;
        const y = (py * Math.sin(angle) + (pz - 0.5) * Math.cos(angle)) / radius;
        expect(Math.min(px - left, right - px, y - bottom, top - y)).toBeGreaterThan(0.05);
      }
    }
  }
});
