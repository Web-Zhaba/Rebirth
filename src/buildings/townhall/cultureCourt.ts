// Monumental forecourt thresholds matched to each of the eight architectural traditions,
// without moving the doorway, flagpole, notice board or street frontage.
import { archBay, edgeSpace } from "../../map/culturalRoofs";
import { clamp, cylinder, prism, revolve, rgb, shade, square, type P3, type RGB } from "../../map/modelGeometry";
import { type Ctx, frameOf, mix, slabIn, up } from "../../map/townKit";
import type { StyleIdentity } from "../../sim/cultureCatalog";

export function publicCourt(c: Ctx, H: ReturnType<typeof frameOf>, depth: number, s: StyleIdentity): void {
  const a = H.L * 0.45, d = Math.min(depth - 0.75, 2.38);
  if (a < 2.1 || d < 1.1) return;
  const col = c.tint ?? rgb(s.token.accent);
  const wall = c.tint ?? rgb(s.token.wall);
  const roof = rgb(s.token.roof);
  const near = c.opts.lod !== "far";
  const P = (u: number, v: number, z: number): P3 => up(H.at(u, v), z);
  const bar = (l: number, r: number, v: number, w: number, z: number, h: number, co: RGB) => slabIn(c, H, l, r, v, w, z, h, co);
  const post = (u: number, v: number, th: number, h: number, co: RGB) => bar(u - th, u + th, v - th, v + th, 0.05, h, co);
  const B = (u: number, v: number, z: number, x: number, y: number, k: number, th: number, co: RGB) =>
    cylinder(c.mesh, P(u, v, z), P(x, y, k), th, co, co, 4);
  const poly = (l: number, r: number, f: number, b: number) => [H.at(l, f), H.at(r, f), H.at(r, b), H.at(l, b)];
  const gable = (l: number, r: number, f: number, b: number, z: number, rise: number, co: RGB) => {
    const u = (l + r) / 2;
    const sof = shade(co, 0.48), th = 0.08, down: P3 = [0, 0, -1];
    const quad = (p: P3, q: P3, k: P3, v: P3, qCol: RGB = co, hint?: P3) => {
      c.mesh.flat(p, q, k, qCol, undefined, hint);
      c.mesh.flat(p, k, v, qCol, undefined, hint);
    };
    quad(P(l, f, z), P(u, f, z + rise), P(u, b, z + rise), P(l, b, z));
    quad(P(u, f, z + rise), P(r, f, z), P(r, b, z), P(u, b, z + rise));
    quad(P(l, f, z - th), P(u, f, z + rise - th), P(u, b, z + rise - th), P(l, b, z - th), sof, down);
    quad(P(u, f, z + rise - th), P(r, f, z - th), P(r, b, z - th), P(u, b, z + rise - th), sof, down);
    c.mesh.flat(P(l, f, z), P(r, f, z), P(u, f, z + rise), shade(wall, 0.88));
    c.mesh.flat(P(l, f, z), P(l, f, z - th), P(u, f, z + rise - th), sof);
    c.mesh.flat(P(l, f, z), P(u, f, z + rise - th), P(u, f, z + rise), sof);
    c.mesh.flat(P(u, f, z + rise), P(u, f, z + rise - th), P(r, f, z - th), sof);
    c.mesh.flat(P(u, f, z + rise), P(r, f, z - th), P(r, f, z), sof);
  };

  if (s.eraBand === 5 && d > 1.3) {
    // Public electric fixtures: distinct silhouette without claiming simulated lighting.
    for (const x of [-a * 0.45, a * 0.45]) {
      const p = H.at(x, -d - 0.30), metal = shade(col, 0.63), glass = rgb("#d1c7a6");
      cylinder(c.mesh, up(p, 0), up(p, 3.8), 0.085, metal, metal, 6);
      cylinder(c.mesh, up(p, 3.64), up(p, 3.85), 0.21, metal, metal, 6);
      cylinder(c.mesh, up(p, 3.85), up(p, 4.22), 0.18, glass, glass, 6);
      cylinder(c.mesh, up(p, 4.22), up(p, 4.31), 0.23, metal, metal, 6);
    }
  }

  switch (s.token.arch) {
    case "russian": {
      const isStone =
        s.materialProfileId === "stone" ||
        s.materialProfileId === "brick" ||
        s.eraBand >= 3;
      const w = a * 0.58;
      if (isStone) {
        // Dignified whitewashed stone portico ("белокаменное крыльцо") with semicircular arches & aged iron/verdigris gable.
        const lime = c.tint ?? rgb("#d6cfc0");
        const limeTrim = c.tint ? shade(c.tint, 0.94) : rgb("#cfc7b7");
        const rubble = rgb("#7d7a72");
        const portRoof = s.eraBand >= 5 ? rgb("#4f6d63") : s.eraBand === 4 ? rgb("#4b5d5a") : rgb("#484e52");
        const darkWood = rgb("#4e4032");
        const deckZ = 0.28;
        const z = 3.08;
        const rise = 1.18;
        // Rubble plinth deck + wide low entry steps.
        bar(-w - 0.16, w + 0.16, -d - 0.08, 0.14, 0, deckZ, rubble);
        bar(-w * 0.72, w * 0.72, -d - 0.52, -d - 0.06, 0, 0.14, shade(rubble, 1.12));
        // Stout square stone piers flanking the central opening.
        const xs = w > 2.8 ? [-w + 0.22, -1.25, 1.25, w - 0.22] : [-w + 0.22, w - 0.22];
        for (const x of xs) {
          bar(x - 0.22, x + 0.22, -d + 0.02, -d + 0.44, deckZ - 0.04, deckZ + 0.24, rubble);
          bar(x - 0.18, x + 0.18, -d + 0.06, -d + 0.40, deckZ + 0.22, z - 0.12, lime);
          bar(x - 0.23, x + 0.23, -d + 0.01, -d + 0.45, z - 0.16, z, limeTrim);
        }
        // Build edgeSpace facing outward along -d so archBay faces cleanly into the forecourt.
        const p0 = H.at(-w, -d + 0.06), p1 = H.at(w, -d + 0.06), p2 = H.at(w, 0.14), p3 = H.at(-w, 0.14);
        const signed = (p1[0] - p0[0]) * (p2[1] - p0[1]) - (p1[1] - p0[1]) * (p2[0] - p0[0]);
        const ring = signed >= 0 ? [p0, p1, p2, p3] : [p1, p0, p3, p2];
        const sp = edgeSpace(c.mesh, ring, 0);
        // Semicircular Novgorod-style stone arch spanning the central bay.
        const halfBay = w > 2.8 ? 1.07 : Math.max(0.65, w - 0.36);
        archBay(sp, 0, halfBay, 0.0, -0.34, z - 1.06, z + 0.02, lime, limeTrim, false);
        // Restrained stone cornice entablature tying all piers back into the facade.
        bar(-w - 0.18, w + 0.18, -d - 0.04, 0.14, z, z + 0.24, limeTrim);
        // Low-pitched aged dark-iron / muted verdigris gable with whitewashed stone tympanum & closed soffit.
        const quad = (p: P3, q: P3, k: P3, v: P3, co: RGB) => {
          c.mesh.flat(p, q, k, co);
          c.mesh.flat(p, k, v, co);
        };
        const gl = -w - 0.30, gr = w + 0.30, gf = -d - 0.16, gb = 0.14, gz = z + 0.24;
        quad(P(gl, gf, gz), P(0, gf, gz + rise), P(0, gb, gz + rise), P(gl, gb, gz), portRoof);
        quad(P(0, gf, gz + rise), P(gr, gf, gz), P(gr, gb, gz), P(0, gb, gz + rise), portRoof);
        c.mesh.flat(P(gl, gf, gz), P(gr, gf, gz), P(0, gf, gz + rise), shade(lime, 0.94));
        quad(P(gl, gf, gz - 0.06), P(0, gf, gz - 0.06 + rise), P(0, gb, gz - 0.06 + rise), P(gl, gb, gz - 0.06), shade(portRoof, 0.52));
        quad(P(0, gf, gz - 0.06 + rise), P(gr, gf, gz - 0.06), P(gr, gb, gz - 0.06), P(0, gb, gz - 0.06 + rise), shade(portRoof, 0.52));
        // Rear ridge beam & modest low stone side railings.
        B(0, -d - 0.16, z + 0.24 + rise + 0.04, 0, 0.14, z + 0.24 + rise + 0.04, 0.075, darkWood);
        if (near) {
          for (const side of [-1, 1]) {
            const xIn = side * w, xOut = side * a;
            if (Math.abs(xOut - xIn) > 0.3) {
              bar(Math.min(xIn, xOut), Math.max(xIn, xOut), -d + 0.08, -d + 0.26, 0, 0.88, lime);
              bar(Math.min(xIn, xOut) - 0.03, Math.max(xIn, xOut) + 0.03, -d + 0.05, -d + 0.29, 0.88, 1.0, limeTrim);
            }
          }
        }
        // Monumental whitewashed stone drum ("барабан") + helmet dome ("шлемовидная глава") exclusively on townhall.
        if (H.L > 5.0 && H.D > 4.0) {
          const ironDark = rgb("#404447");
          const glassCol = rgb("#3a4046");
          const domeCol = s.eraBand >= 4 ? rgb("#4f6d63") : rgb("#484e52");
          const dPt = H.at(0, H.D * 0.50);
          const rT = clamp(Math.min(H.L, H.D) * 0.10, 0.72, 1.24);
          const eavesEst = clamp(c.height * 0.62, 4.6, 6.2);
          const pitchEst = s.climate === "cold" ? 0.34 : 0.30;
          const riseEst = clamp(Math.min(H.L, H.D) * pitchEst, 1.25, 2.85);
          const roofZ = eavesEst + riseEst;
          // Anchor drum deep into the solid hall body so zero gap occurs on any lot shape or slope.
          const zBase = Math.max(0.5, eavesEst - 0.8);
          const zDrum = roofZ + (s.eraBand >= 4 ? 1.55 : 1.32);
          const drumSegs = near ? 12 : 8;
          revolve(c.mesh, dPt[0], dPt[1], zBase, [[rT, 0], [rT, zDrum - zBase + 0.14], [0, zDrum - zBase + 0.14]], lime, drumSegs);
          // Closed cornice ring ("поребрик") encircling the top of the drum.
          revolve(
            c.mesh,
            dPt[0],
            dPt[1],
            zDrum - 0.24,
            [[rT - 0.04, 0], [rT + 0.10, 0], [rT + 0.10, 0.22], [rT - 0.04, 0.22]],
            limeTrim,
            drumSegs,
          );
          if (near) {
            for (let k = 0; k < 6; k++) {
              const ang = (k / 6) * Math.PI * 2;
              const wx = dPt[0] + Math.cos(ang) * (rT + 0.02);
              const wy = dPt[1] + Math.sin(ang) * (rT + 0.02);
              prism(c.mesh, square(wx, wy, 0.11), zDrum - 0.92, zDrum - 0.34, glassCol, glassCol);
            }
          }
          // Helmet dome seated solidly over the drum top (-0.06 m overlap, zero gap!).
          const domeH = rT * 1.48;
          revolve(
            c.mesh,
            dPt[0],
            dPt[1],
            zDrum - 0.06,
            [
              [rT - 0.06, 0],
              [rT + 0.08, 0],
              [rT + 0.06, domeH * 0.20],
              [rT * 0.92, domeH * 0.42],
              [rT * 0.64, domeH * 0.66],
              [rT * 0.28, domeH * 0.86],
              [0.08, domeH * 0.96],
              [0, domeH],
            ],
            domeCol,
            drumSegs,
          );
          const apexZ = zDrum - 0.06 + domeH;
          cylinder(c.mesh, [dPt[0], dPt[1], apexZ - 0.18], [dPt[0], dPt[1], apexZ + 0.92], 0.045, ironDark, ironDark, 5);
          revolve(c.mesh, dPt[0], dPt[1], apexZ + 0.06, [[0, 0], [0.12, 0.08], [0.12, 0.18], [0, 0.26]], ironDark, 6);
        }
      } else {
        // Dignified northern wooden civic porch ("вечевое крыльцо"): stout chamfered posts, knee-braces & silver-grey plank gable.
        const fieldstone = rgb("#7f7b72");
        const logDark = rgb("#5f4c38");
        const postWood = c.tint ? mix(rgb("#6f5940"), c.tint, 0.25) : rgb("#6f5940");
        const roofGrey = rgb("#5c5a52");
        const ridgeDark = rgb("#4e4032");
        const deckZ = 0.28;
        const z = 3.0;
        const rise = 1.48;
        bar(-w - 0.12, w + 0.12, -d - 0.04, 0.14, 0, deckZ - 0.06, fieldstone);
        bar(-w - 0.12, w + 0.12, -d - 0.04, 0.14, deckZ - 0.06, deckZ, logDark);
        bar(-w * 0.65, w * 0.65, -d - 0.46, -d - 0.02, 0, 0.14, postWood);
        const xs = w > 2.6 ? [-w + 0.20, -1.15, 1.15, w - 0.20] : [-w + 0.20, w - 0.20];
        for (const x of xs) {
          const p = H.at(x, -d + 0.18);
          bar(x - 0.16, x + 0.16, -d + 0.02, -d + 0.34, deckZ - 0.02, deckZ + 0.22, logDark);
          cylinder(c.mesh, up(p, deckZ + 0.18), up(p, z - 0.18), 0.135, postWood, postWood, 8);
          bar(x - 0.16, x + 0.16, -d + 0.02, -d + 0.34, z - 0.20, z, logDark);
          if (near) {
            B(x, -d + 0.18, z - 0.68, x * 0.84, -d + 0.18, z - 0.10, 0.065, logDark);
            B(x, -d + 0.18, z - 0.68, x, -d + 0.66, z - 0.10, 0.065, logDark);
          }
        }
        bar(-w - 0.08, w + 0.08, -d + 0.04, -d + 0.32, z - 0.12, z + 0.06, logDark);
        gable(-w - 0.28, w + 0.28, -d - 0.16, 0.14, z + 0.04, rise, roofGrey);
        // Clean weathered-timber bargeboards ("причелины") & dark ridge log ("охлупень").
        B(-w - 0.28, -d - 0.16, z + 0.04, 0, -d - 0.16, z + 0.04 + rise + 0.06, 0.09, ridgeDark);
        B(0, -d - 0.16, z + 0.04 + rise + 0.06, w + 0.28, -d - 0.16, z + 0.04, 0.09, ridgeDark);
        B(0, -d - 0.24, z + 0.04 + rise + 0.08, 0, 0.14, z + 0.04 + rise + 0.08, 0.10, ridgeDark);
        if (near) {
          for (const side of [-1, 1]) {
            const xIn = side * w, xOut = side * a;
            if (Math.abs(xOut - xIn) > 0.25) {
              bar(Math.min(xIn, xOut), Math.max(xIn, xOut), -d + 0.10, -d + 0.22, 0.86, 0.98, postWood);
              bar(Math.min(xIn, xOut), Math.max(xIn, xOut), -d + 0.10, -d + 0.22, 0.36, 0.46, logDark);
              post(xOut - side * 0.08, -d + 0.16, 0.08, 0.98, logDark);
            }
          }
        }
      }
      break;
    }
    case "nordic": {
      // Steep covered timber portico with clean gable overhang.
      const w = a * 0.48, z = 3.05, rise = 1.65;
      for (const x of [-w * 0.86, w * 0.86]) post(x, -d + 0.12, 0.15, z, col);
      gable(-w - 0.24, w + 0.24, -d - 0.08, 0.12, z, rise, roof);
      B(-w - 0.18, -d - 0.08, z, 0, -d - 0.08, z + rise + 0.08, 0.1, col);
      B(0, -d - 0.08, z + rise + 0.08, w + 0.18, -d - 0.08, z, 0.1, col);
      if (near) {
        for (const side of [-1, 1]) {
          bar(side < 0 ? -a : a * 0.42, side < 0 ? -a * 0.42 : a, -d + 0.08, -d + 0.22, 0.9, 1.02, col);
        }
      }
      break;
    }
    case "timberframe": {
      // Twin projecting half-timber gate bays flanking the central street approach.
      const w = a * 0.62, z = 3.08, rise = 1.08;
      for (const x of [-w * 0.88, w * 0.88]) post(x, -d + 0.14, 0.14, z, col);
      gable(-w - 0.18, w + 0.18, -d, 0.12, z, rise, roof);
      B(-w, -d, z, 0, -d, z + rise, 0.09, col);
      B(0, -d, z + rise, w, -d, z, 0.09, col);
      if (near) for (const side of [-1, 1]) B(side * w * 0.86, -d + 0.1, 1.85, side * w * 0.52, -d + 0.1, z, 0.085, col);
      break;
    }
    case "pagoda": {
      // Torii-inspired sweeping curved gateway lintel spanning the civic forecourt!
      const w = a * 0.78, z = 3.2;
      for (const x of [-w * 0.85, w * 0.85]) post(x, -d + 0.18, 0.16, z, col);
      bar(-w - 0.3, w + 0.3, -d - 0.06, -d + 0.38, z, z + 0.28, col);
      bar(-w - 0.52, w + 0.52, -d - 0.16, -d + 0.48, z + 0.28, z + 0.44, roof);
      for (const side of [-1, 1]) {
        B(side * (w + 0.15), -d + 0.16, z + 0.36, side * (w + 0.78), -d + 0.16, z + 0.72, 0.12, roof);
      }
      if (near) bar(-w * 1.02, w * 1.02, -d + 0.08, -d + 0.28, z - 0.55, z - 0.35, col);
      break;
    }
    case "stilt": {
      // Elevated slatted bamboo gallery awning with wide tropical overhang and closed soffit.
      const z = 2.86, th = 0.08, down: P3 = [0, 0, -1];
      const postTop = z + 1.05 * (0.3 / (d + 0.15));
      for (const x of [-a * 0.94, -a * 0.52, a * 0.52, a * 0.94]) post(x, -d + 0.15, 0.11, postTop, col);
      const q = poly(-a, a, -d - 0.15, 0.04);
      const zAt = (i: number) => z + (i < 2 ? 0 : 1.05);
      c.mesh.flat([...q[0], zAt(0)], [...q[1], zAt(1)], [...q[2], zAt(2)], roof);
      c.mesh.flat([...q[0], zAt(0)], [...q[2], zAt(2)], [...q[3], zAt(3)], roof);
      const sof = shade(roof, 0.48);
      c.mesh.flat([...q[0], zAt(0) - th], [...q[2], zAt(2) - th], [...q[1], zAt(1) - th], sof, undefined, down);
      c.mesh.flat([...q[0], zAt(0) - th], [...q[3], zAt(3) - th], [...q[2], zAt(2) - th], sof, undefined, down);
      c.mesh.flat([...q[0], zAt(0)], [...q[1], zAt(1)], [...q[1], zAt(1) - th], col);
      c.mesh.flat([...q[0], zAt(0)], [...q[1], zAt(1) - th], [...q[0], zAt(0) - th], col);
      bar(-a, a, -d - 0.15, -d + 0.22, z - 0.16, z, col);
      if (near) {
        for (const x of [-a * 0.82, a * 0.82]) {
          for (let i = 0; i < 3; i++) bar(x - a * 0.12, x + a * 0.12, -d, -d + 0.14, 1.75 + i * 0.2, 1.84 + i * 0.2, col);
        }
      }
      break;
    }
    case "courtyard": {
      // Colonnaded desert/Mediterranean arcade with stepped parapet cornice (or hipped roof on straits).
      const z = 3.32;
      const bays = Math.max(3, s.token.bays);
      const hasPost = (i: number) => Math.abs(-a + (i * 2 * a) / bays) >= 1.05;
      for (let i = 0; i <= bays; i++) {
        if (!hasPost(i)) continue;
        const x = -a + (i * 2 * a) / bays;
        post(x, -d + 0.2, 0.18, z, wall);
      }
      bar(-a - 0.2, a + 0.2, -d + 0.02, 0.06, z, z + 0.34, wall);
      bar(-a - 0.2, a + 0.2, -d + 0.01, -d + 0.22, z + 0.26, z + 0.42, col);
      if (s.cultureId === "culture.straits") {
        gable(-a - 0.22, a + 0.22, -d, 0.06, z + 0.34, 0.85, roof);
      } else {
        for (let i = 0; i < bays; i++) {
          const u = -a + (2 * a * (i + 0.5)) / bays;
          if (Math.abs(u) < 0.7) continue;
          bar(u - 0.25, u + 0.25, -d + 0.02, -d + 0.22, z + 0.42, z + 0.78, wall);
        }
      }
      for (let i = 0; i < bays; i++) {
        const u = -a + (2 * a * (i + 0.5)) / bays, w = a / bays;
        if (hasPost(i)) B(u - w * 0.94, -d + 0.2, z - 0.78, u - w * 0.56, -d + 0.2, z - 0.08, 0.12, col);
        if (hasPost(i + 1)) B(u + w * 0.94, -d + 0.2, z - 0.78, u + w * 0.56, -d + 0.2, z - 0.08, 0.12, col);
      }
      break;
    }
    case "sahel": {
      // Monumental twin battered adobe gate piers crowned by sculpted clay pinnacles & torons!
      for (const side of [-1, 1]) {
        const x = side * a * 0.64;
        bar(x - 0.42, x + 0.42, -d - 0.08, -d + 0.54, 0, 2.4, wall);
        bar(x - 0.34, x + 0.34, -d - 0.04, -d + 0.5, 2.4, 3.65, wall);
        const cp = H.at(x, -d + 0.22);
        revolve(c.mesh, cp[0], cp[1], 3.62, [[0.34, 0], [0.18, 0.72], [0, 1.32]], shade(roof, 1.15), 8);
        if (near) {
          for (const dz of [1.8, 2.65, 3.35]) {
            B(x - 0.56, -d + 0.22, dz, x + 0.56, -d + 0.22, dz, 0.06, col);
          }
        }
      }
      bar(-a * 0.64, a * 0.64, -d + 0.06, -d + 0.4, 2.85, 3.24, wall);
      break;
    }
    case "rondavel": {
      // Flanking circular thatch gatehouse turrets framing the central plaza entrance!
      for (const side of [-1, 1]) {
        const cp = H.at(side * a * 0.72, -d + 0.42);
        revolve(c.mesh, cp[0], cp[1], 0, [[0.68, 0], [0.68, 0.48]], col, 12);
        revolve(c.mesh, cp[0], cp[1], 0.48, [[0.64, 0], [0.64, 2.2]], wall, 12);
        revolve(c.mesh, cp[0], cp[1], 2.15, [[0.56, 0], [1.05, 0]], shade(roof, 0.48), 12);
        revolve(c.mesh, cp[0], cp[1], 2.15, [[1.05, 0], [0, 1.25]], roof, 12);
        cylinder(c.mesh, up(cp, 3.35), up(cp, 3.85), 0.06, col, col, 6);
      }
      break;
    }
    case "terrace": {
      // Two-stepped megalithic stone ceremonial wings with stone lintel colonnade.
      const stone = shade(wall, 0.78);
      for (let i = 0; i < 2; i++) {
        for (const side of [-1, 1]) {
          const u = side * a * 0.73;
          bar(u - a * 0.28, u + a * 0.28, -d - 0.1 + i * 0.16, -d + 0.28, 0, 0.24 * (i + 1), shade(stone, 0.9 + i * 0.1));
          post(u, -d + 0.18, 0.22, 2.95, stone);
        }
      }
      bar(-a - 0.18, a + 0.18, -d - 0.06, -d + 0.44, 2.95, 3.24, stone);
      bar(-a - 0.2, a + 0.2, -d - 0.08, -d + 0.46, 3.24, 3.38, col);
      for (const side of [-1, 1]) {
        const u = side * a * 0.73;
        bar(u - 0.36, u + 0.36, -d - 0.04, -d + 0.42, 3.38, 3.74, stone);
        bar(u - 0.2, u + 0.2, -d - 0.04, -d + 0.42, 3.74, 4.06, col);
      }
      break;
    }
  }
}
