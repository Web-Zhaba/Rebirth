import { expect, it } from "vitest";
import { ANIMALS, type AnimalKind } from "../world/wildlifeCatalog";
import { buildAnimalModel } from "./animalModels";

const kinds = Object.keys(ANIMALS) as AnimalKind[];
it.each(kinds)("%s fits the wildlife batch and stays grounded over a stride", kind => {
  const standing = buildAnimalModel(kind);
  for (const gait of [-.8,0,.8]) {
    const m = gait ? buildAnimalModel(kind,0,0,0,90,gait) : standing;
    const count = m.positions.length / 3;
    expect(m.indices.length / 3).toBeLessThanOrEqual(1300);
    expect(m.indices.length).toBeGreaterThan(0);
    expect(m.indices.every(i=>Number.isInteger(i) && i>=0 && i<count)).toBe(true);
    expect(m.positions.every(Number.isFinite)).toBe(true);
    expect(m.normals.length).toBe(count*3);
    expect(m.colors.length).toBe(count*3);
    expect(m.colors.every(x=>x>=0 && x<=1)).toBe(true);
    expect(m.facade.length).toBe(count*4);
    let floor = Infinity, normalError = 0;
    for (let i=0;i<m.positions.length;i+=3) {
      floor = Math.min(floor,m.positions[i+2]);
      normalError = Math.max(normalError,Math.abs(1-Math.hypot(m.normals[i],m.normals[i+1],m.normals[i+2])));
    }
    expect(floor).toBeGreaterThanOrEqual(-.001);
    expect(floor).toBeLessThan(.02);
    expect(normalError).toBeLessThan(.0001);
    if (gait) {
      expect(m.positions.length).toBe(standing.positions.length);
      expect(m.positions.some((n,i)=>Math.abs(n-standing.positions[i])>.015)).toBe(true);
    }
  }
});

it("applies world translation, elevation and compass bearing once", () => {
  const base = buildAnimalModel("bear"), placed = buildAnimalModel("bear",11,22,33,0);
  let error=0;
  for(let i=0;i<base.positions.length;i+=3) {
    error=Math.max(error,Math.abs(placed.positions[i]-(11-base.positions[i+1])),
      Math.abs(placed.positions[i+1]-(22+base.positions[i])),Math.abs(placed.positions[i+2]-(33+base.positions[i+2])));
  }
  expect(error).toBeLessThan(1e-8);
});
