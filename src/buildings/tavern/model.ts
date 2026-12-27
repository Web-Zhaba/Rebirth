import { cylinder, prism, revolve, rgb, shade, square, type RGB } from "../../map/modelGeometry";
import { pick, byEdge, barrel, beam, edgeFrame, type Ctx, type TownModel } from "../../map/townKit";
import { cabin, type CabinLook } from "../../map/townForms";
import { TOWN_COLORS } from "../../ui/palette";
import type { StyleIdentity } from "../../sim/cultureCatalog";

// The tavern's 3D model (map/townKit.ts has the shared parts).

const mixRgb = (a: RGB, b: RGB, f: number): RGB => [a[0] * (1 - f) + b[0] * f, a[1] * (1 - f) + b[1] * f, a[2] * (1 - f) + b[2] * f];

/** Cultural tavern entrance props (barrels/amphorae/lanterns/hanging inn sign) kept clear of porches & stairs! */
function culturalTavernFront(c: Ctx, s: StyleIdentity, wood: RGB): void {
  const arch = s.token.arch;
  const near = c.opts.lod !== "far";
  const edgeLen = edgeFrame(c.uv, c.door).len;
  const accent = c.tint ? mixRgb(rgb(s.token.accent), c.tint, 0.35) : rgb(s.token.accent);
  const roof = c.tint ? mixRgb(rgb(s.token.roof), c.tint, 0.4) : rgb(s.token.roof);
  const red = rgb("#9e3d2b");
  // Place props flanking outside the russian/nordic porch (width +/-2.3m), sahel portal (+/-1.5m), or arcade.
  const clearU = arch === "russian" || arch === "nordic" ? Math.min(edgeLen * 0.34, 3.05) : 2.15;
  const vesselOff = arch === "rondavel" ? 0.2 : 0.62;
  const zDeck = arch === "stilt" ? 1.28 : 0;
  const vesselAt = (ss: number, oo: number) => {
    const p = byEdge(c.uv, c.door, ss, oo);
    c.grounded(p, "rest", () => {
      if (arch === "courtyard" || arch === "sahel" || arch === "rondavel") {
        revolve(c.mesh, p[0], p[1], zDeck, [[0.22, 0], [0.34, 0.36], [0.18, 0.68], [0.24, 0.84]], shade(roof, 0.96), near ? 8 : 6);
      } else if (arch === "pagoda") {
        revolve(c.mesh, p[0], p[1], 0, [[0.26, 0], [0.34, 0.42], [0.26, 0.78], [0, 0.78]], red, near ? 8 : 6);
      } else {
        barrel(c, p, 0.3, 0.8, zDeck);
      }
    });
  };
  if (arch !== "stilt") {
    for (const ss of [-clearU, -clearU - 0.72, clearU + 0.68]) {
      if (Math.abs(ss) > edgeLen / 2 - 0.5) continue;
      vesselAt(ss, vesselOff);
    }
  } else {
    // Grounded barrels standing cleanly outside the elevated stilt staircase!
    for (const ss of [-2.1, -2.85, 2.2]) {
      const p = byEdge(c.uv, c.door, ss, 0.55);
      c.grounded(p, "rest", () => barrel(c, p, 0.3, 0.8, 0));
    }
  }

  // Hanging tavern inn sign & style-specific lantern mounted straight onto the exterior wall (safe from porches!).
  const signU = arch === "russian" || arch === "nordic" ? Math.min(edgeLen * 0.33, 2.95) : arch === "sahel" ? 2.15 : 1.55;
  if (Math.abs(signU) < edgeLen / 2 - 0.45 && arch !== "rondavel") {
    const zBracket = arch === "stilt" ? 3.55 : 2.98;
    const isRu = arch === "russian";
    const armCol = arch === "pagoda" ? red : isRu ? rgb("#404447") : wood;
    beam(c, byEdge(c.uv, c.door, signU, -0.32), byEdge(c.uv, c.door, signU, 0.96), zBracket, zBracket + 0.1, 0.08, armCol);
    if (arch === "pagoda" || arch === "courtyard") {
      // Glowing paper / brass tavern lantern hung directly from bracket arm!
      const lp = byEdge(c.uv, c.door, signU, 0.72);
      cylinder(c.mesh, [lp[0], lp[1], zBracket], [lp[0], lp[1], zBracket - 0.25], 0.025, shade(accent, 0.5), shade(accent, 0.5), 4);
      revolve(c.mesh, lp[0], lp[1], zBracket - 0.76, [[0.14, 0], [0.24, 0.22], [0.22, 0.42], [0.1, 0.54]], arch === "pagoda" ? rgb("#efc26b") : accent, near ? 8 : 6);
    } else if (isRu) {
      // Restrained weathered oak & cream inn signboard seated directly into the forged iron bracket (постоялый двор).
      beam(c, byEdge(c.uv, c.door, signU, 0.35), byEdge(c.uv, c.door, signU, 0.9), zBracket - 0.74, zBracket + 0.04, 0.07, rgb("#5c4936"));
      beam(c, byEdge(c.uv, c.door, signU, 0.43), byEdge(c.uv, c.door, signU, 0.82), zBracket - 0.64, zBracket - 0.08, 0.085, rgb("#c8b99e"));
    } else {
      beam(c, byEdge(c.uv, c.door, signU, 0.35), byEdge(c.uv, c.door, signU, 0.9), zBracket - 0.74, zBracket + 0.04, 0.07, accent);
    }
  } else if (arch === "rondavel" && near) {
    // Grounded lantern post beside the round tavern's entrance!
    const lp = byEdge(c.uv, c.door, 1.85, 0.35);
    c.grounded(lp, "post", () => {
      cylinder(c.mesh, [lp[0], lp[1], 0], [lp[0], lp[1], 2.55], 0.07, wood, wood, 6);
      prism(c.mesh, square(lp[0], lp[1], 0.28), 2.52, 2.86, rgb("#efc26b"), accent);
      prism(c.mesh, square(lp[0], lp[1], 0.36), 2.86, 2.98, accent, accent);
    });
  }
}

// An inn of two floors, often plastered, under a hip roof, with two chimneys; barrels by the door and a sign hanging
// from a bracket.
const TAVERN: CabinLook = {
  plaster: 0.6,
  twoFloors: true,
  roof: (k) => (k < 0.5 ? "hip" : "halfhip"),
  pitch: [0.28, 0.36],
  twoChimneys: true,
  atDoor: (c, wood) => {
    if (c.opts.culture) {
      culturalTavernFront(c, c.opts.culture, wood);
      return;
    }
    for (const s of [-1.7, -2.4, 1.8]) {
      const p = byEdge(c.uv, c.door, s, 0.45);
      c.grounded(p, "rest", () => barrel(c, p));
    }
    beam(c, byEdge(c.uv, c.door, 1.1, 0), byEdge(c.uv, c.door, 1.1, 1.0), 3.0, 3.1, 0.08, wood);
    beam(c, byEdge(c.uv, c.door, 1.1, 0.35), byEdge(c.uv, c.door, 1.1, 0.9), 2.25, 2.9, 0.06, pick(c, TOWN_COLORS.goods));
    // Twin hanger rods tying the signboard up into the bracket arm so it never floats.
    for (const o of [0.42, 0.83]) {
      const hp = byEdge(c.uv, c.door, 1.1, o);
      cylinder(c.mesh, [hp[0], hp[1], 2.86], [hp[0], hp[1], 3.04], 0.022, wood, wood, 4);
    }
  },
};

export const tavernModel: TownModel = { build: (c) => cabin(c, TAVERN), smoke: "tavern" };
