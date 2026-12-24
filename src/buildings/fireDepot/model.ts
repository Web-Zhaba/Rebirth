import { PATTERN, prism, revolve, rgb, shade, square } from "../../map/modelGeometry";
import { body, beam, edgeBox, frameOf, part, pick, splitLot, type Ctx, type TownModel } from "../../map/townKit";
import { TOWN_COLORS } from "../../ui/palette";

// A village fire watch: masonry equipment shed, timber alarm tower and an open water tub.
// The tub sits in the middle of the street-facing yard, between clear lanes for the brigade.
function depot(c: Ctx): void {
  const { house, yard, street } = splitLot(c, 0.63);
  const h = part(c, house), F = frameOf(yard, street);
  const timber = pick(c, TOWN_COLORS.planks), stone = pick(c, TOWN_COLORS.stone);
  const red = rgb("#954b37"), dark = rgb("#514035"), brass = rgb("#c69a54");
  body(h, { eaves: 3.2, roof: "gable", rise: 1.65, overhang: 0.25,
    wall: stone, roofC: red, pat: PATTERN.masonry, doorPat: PATTERN.masonry, plinth: false });
  // Masonry is a separate shader pattern, so the two leaves are actual boards.
  const gate = street;
  prism(c.mesh, edgeBox(h.uv, gate, -1.48, 1.48, .001, .12), 0, 2.75, dark, dark);
  for (const [a, b] of [[-1.3, -.045], [.045, 1.3]]) {
    prism(c.mesh, edgeBox(h.uv, gate, a, b, .12, .17), .08, 2.57, red, red, PATTERN.boards);
    for (const z of [.48, 1.95]) prism(c.mesh, edgeBox(h.uv, gate, a, b, .17, .205), z, z + .085, dark, dark);
  }

  // Square lookout rising above the shed's ridge, capped by a small wooden pyramidal roof.
  const tower = [h.cu, h.cv] as const;
  const [u, v] = tower;
  prism(c.mesh, square(u, v, 1.65), 3.1, 5.2, timber, shade(timber, 0.75), PATTERN.boards);
  for (const x of [-0.71, 0.71]) for (const y of [-0.71, 0.71])
    prism(c.mesh, square(u + x, v + y, 0.19), 5.2, 6.35, dark, dark);
  // Alarm bell beneath the roof; the frame is open on all four sides.
  revolve(c.mesh, u, v, 5.38, [[0.38, 0], [0.31, .09], [.22, .43], [.11, .57], [0, .57]], brass, 8);
  revolve(c.mesh, u, v, 5.31, [[0, 0], [.08, .02], [.08, .11], [0, .17]], dark, 6);
  prism(c.mesh, square(u, v, 1.92), 6.25, 6.36, shade(red, .75), red);
  revolve(c.mesh, u, v, 6.36, [[1.15, 0], [0, .91]], red, 4);

  const [x, y] = F.at(0, 1.15);
  revolve(c.mesh, x, y, 0, [[0.74, 0], [.84, .40], [.88, .91], [.76, .91], [.72, .72]], timber, 12);
  revolve(c.mesh, x, y, .72, [[.72, 0], [0, 0]], pick(c, TOWN_COLORS.water), 12);
  for (const z of [.16, .64]) revolve(c.mesh, x, y, z, [[.82, 0], [.86, .09]], dark, 12);
  // Spare pails, a ladder and long fire hooks hang in the open yard.
  for (const s of [-1.4, 1.4]) {
    const p = F.at(s, 1.05);
    revolve(c.mesh, p[0], p[1], 0, [[.19, 0], [.24, .38], [.20, .38], [.15, .12]], dark, 8);
  }
  const rack = F.L * .32, back = F.D * .76;
  for (const s of [rack - .32, rack + .32]) {
    const p = F.at(s, back);
    prism(c.mesh, square(p[0], p[1], .1), 0, 2.6, timber, timber);
  }
  for (let z = .35; z < 2.6; z += .35) beam(c, F.at(rack - .32, back), F.at(rack + .32, back), z, z + .08, .07, timber);
  const a = F.at(-F.L * .39, back), b = F.at(-F.L * .15, back);
  for (const p of [a, b]) prism(c.mesh, square(p[0], p[1], .10), 0, 1.65, dark, dark);
  beam(c, a, b, 1.45, 1.55, .08, timber);
  for (const f of [.18, .5, .82]) {
    const p = F.at(-F.L * (.39 - .24 * f), back);
    prism(c.mesh, square(p[0], p[1], .06), .2, 1.65, timber, timber);
    const tip = F.at(-F.L * (.39 - .24 * f) + .25, back);
    beam(c, p, tip, 1.6, 1.67, .06, dark);
  }

  // Authored positions keep all three firefighters outside, away from the water and equipment.
  for (const [s, d] of [[-2.25, 1.0], [2.25, 1.0], [0, F.D - .75]]) {
    const p = F.at(s, d);
    c.workSpot(p[0], p[1], Math.atan2(y - p[1], x - p[0]));
  }
}

export const fireDepotModel: TownModel = { build: depot, seat: "terrace" };