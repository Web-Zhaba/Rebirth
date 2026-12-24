import type { AnimalKind } from "../world/wildlifeCatalog";
import { Mesh } from "./modelGeometry";
import { AnimalSculpt } from "./animalSculpt";
import { brownBear } from "./animalBear";
import { carnivore } from "./animalCarnivores";
import { ungulate } from "./animalUngulates";
import { specialist } from "./animalSpecialists";

// Local +u faces forward. Translation, terrain height and compass bearing have
// the same semantics for every species and every cached phase of its stride.
export function buildAnimalModel(species: AnimalKind, x = 0, y = 0, z = 0, bearing = 90, movement = 0, swing = 0) {
  const a = bearing * Math.PI / 180;
  const mesh = new Mesh({cx:x,cy:y,ux:Math.sin(a),uy:Math.cos(a),len:1,wid:1});
  const p = new AnimalSculpt(mesh,z);
  switch (species) {
    case "bear": brownBear(p,movement,swing); break;
    case "wolf": case "arcticFox": case "fox": case "lion": case "jaguar": case "snowLeopard":
      carnivore(p,species,movement,swing); break;
    case "deer": case "moose": case "reindeer": case "ibex": case "gazelle":
      ungulate(p,species,movement,swing); break;
    default: specialist(p,species,movement,swing);
  }
  return mesh.m;
}
