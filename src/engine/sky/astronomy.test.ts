// @ts-expect-error node typings are not installed; vitest runs this file in Node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { add, cross, dot, enuAt, geodeticToEcef, length, normalize, scale, sub, type Vec3 } from "../geo/ellipsoid";
import { celestialAt, gameEphemerisDate, moonAt, type Basis } from "./astronomy";

const RAD = Math.PI / 180;
const place = { lat: 59.13, lng: 37.91 };
const earth = enuAt(place.lat, place.lng);
const spring = new Date("2024-03-20T03:06:00Z");
const solve = (time: string) => celestialAt(new Date(time));
const fromRaDec = (ra: number, dec: number): Vec3 => [
  Math.cos(ra * RAD) * Math.cos(dec * RAD), Math.sin(ra * RAD) * Math.cos(dec * RAD), Math.sin(dec * RAD),
];
const rotate = (axis: Basis, r: Vec3): Vec3 => add(add(scale(axis[0], r[0]), scale(axis[1], r[1])), scale(axis[2], r[2]));

describe("ephemerides on the globe", () => {
  it("keeps local noon on the settlement meridian and sunrise eastward", () => {
    const morning = celestialAt(spring, { lng: place.lng, minuteOfDay: 360 });
    const noon = celestialAt(spring, { lng: place.lng, minuteOfDay: 720 });
    const evening = celestialAt(spring, { lng: place.lng, minuteOfDay: 1080 });
    expect(dot(morning.sun, earth.east)).toBeGreaterThan(0.999);
    expect(dot(noon.sun, earth.east)).toBeCloseTo(0, 8);
    expect(Math.asin(dot(noon.sun, earth.up)) / RAD).toBeCloseTo(90 - place.lat, 1);
    expect(dot(evening.sun, earth.east)).toBeLessThan(-0.999);
    expect(dot(noon.sun, enuAt(place.lat, place.lng + 180).up)).toBeLessThan(0);
  });

  it("advances the season without restarting the Moon every year", () => {
    const year = 32 * 1440;
    expect(gameEphemerisDate(0, year, 0).toISOString()).toBe(spring.toISOString());
    const north = gameEphemerisDate(year / 4, year, 0);
    const south = gameEphemerisDate(year / 4, year, 0.5);
    expect(celestialAt(north).sun[2]).toBeGreaterThan(0.39);
    expect(celestialAt(south).sun[2]).toBeLessThan(-0.39);
    const a = celestialAt(gameEphemerisDate(0, year, 0));
    const b = celestialAt(gameEphemerisDate(year, year, 0));
    expect(Math.abs(moonAt(a, [0, 0, 0]).fraction - moonAt(b, [0, 0, 0]).fraction)).toBeGreaterThan(0.05);
  });

  // Independent US Naval Observatory phases, in UTC:
  // https://aa.usno.navy.mil/calculated/moon/phases?date=2024-4-08&format=p&nump=5&submit=Get+Data
  it("matches the USNO new, quarter and full Moon dates", () => {
    expect(moonAt(solve("2024-04-08T18:21:00Z"), [0, 0, 0]).fraction).toBeLessThan(0.001);
    expect(moonAt(solve("2024-04-15T19:13:00Z"), [0, 0, 0]).fraction).toBeCloseTo(0.50, 2);
    expect(moonAt(solve("2024-04-23T23:49:00Z"), [0, 0, 0]).fraction).toBeGreaterThan(0.995);
    expect(moonAt(solve("2024-05-01T11:27:00Z"), [0, 0, 0]).fraction).toBeCloseTo(0.50, 2);
  });

  it("accounts for the Moon's distance, parallax and nearly Earth-facing prime meridian", () => {
    const frame = solve("2024-04-23T23:49:00Z");
    const tangent = Math.atan2(frame.moonPosition[1], frame.moonPosition[0]) / RAD + 90;
    const a = moonAt(frame, geodeticToEcef(0, tangent));
    const b = moonAt(frame, geodeticToEcef(0, tangent + 180));
    expect(length(sub(a.direction, b.direction))).toBeGreaterThan(0.01);
    expect(a.radius).toBeGreaterThan(0.0040);
    expect(a.radius).toBeLessThan(0.0052);
    expect(dot(frame.moonAxes[0], scale(a.direction, -1))).toBeGreaterThan(0.98);
    expect(dot(cross(frame.moonAxes[0], frame.moonAxes[1]), frame.moonAxes[2])).toBeCloseTo(1, 8);
  });

  it("puts Polaris at the expected altitude and turns the star field with time and longitude", () => {
    const polaris = fromRaDec(37.9546, 89.2641);
    const sirius = fromRaDec(101.287155, -16.716116);
    const a = celestialAt(spring);
    const d = rotate(a.eqToEarth, polaris);
    const upSouth = enuAt(-place.lat, place.lng).up;
    expect(Math.abs(Math.asin(dot(d, earth.up)) / RAD - place.lat)).toBeLessThan(1.0);
    expect(dot(d, upSouth)).toBeLessThan(0);
    const sixHoursLater = celestialAt(new Date(+spring + 6 * 3600000));
    const s = rotate(a.eqToEarth, sirius);
    const later = rotate(sixHoursLater.eqToEarth, sirius);
    expect(dot(normalize([s[0], s[1], 0]), normalize([later[0], later[1], 0]))).toBeCloseTo(-0.0043, 3);
    const east = enuAt(place.lat, place.lng + 90);
    expect(Math.abs(dot(s, earth.up) - dot(s, east.up))).toBeGreaterThan(0.1);
  });
});

describe("star catalogue", () => {
  const b = readFileSync(new URL("./stars.pack", import.meta.url));
  const n = b.readUInt32LE(0);
  const bytes = b.readUInt32LE(4);
  const count = (b.length - 8 - bytes) / 16;
  const dir = (id: number): Vec3 => [0, 1, 2].map((j) => b.readFloatLE(8 + bytes + id * 16 + j * 4)) as Vec3;

  it("includes the three stars of Orion's belt at their actual J2000 coordinates", () => {
    expect(count).toBe(6317);
    for (const [ra, dec] of [[85.1897, -1.9426], [84.0534, -1.2019], [83.0017, -0.2991]]) {
      const expected = fromRaDec(ra, dec);
      expect(Array.from({ length: count }, (_, i) => length(sub(dir(i), expected))).some((d) => d < 0.0001)).toBe(true);
    }
  });

  it("covers visible stars across independently selected cube faces", () => {
    expect(n).toBe(48);
    const heads = 6 * n * n + 1;
    const binStart = (i: number) => b.readUInt32LE(8 + i * 4);
    expect(binStart(0)).toBe(heads);
    expect(binStart(heads - 1)).toBe(bytes / 4);
    let comparisons = 0;
    for (let i = 0; i < count; i += 17) {
      // Slight perturbations force neighbouring bins, including neighbouring faces at seams.
      const star = dir(i);
      for (const offset of [[0, 0, 0], [0.005, -0.005, 0.005], [-0.005, 0.005, -0.005]] as Vec3[]) {
        const d = normalize(add(star, offset));
        const [x, y, z] = d;
        const [ax, ay, az] = d.map(Math.abs);
        const [face, u, v] = ax >= ay && ax >= az ? [x < 0 ? 1 : 0, y / ax, z / ax] :
          ay >= az ? [y < 0 ? 3 : 2, x / ay, z / ay] : [z < 0 ? 5 : 4, x / az, y / az];
        const at = (u: number) => Math.min(n - 1, Math.floor((u * 0.5 + 0.5) * n));
        const k = (face * n + at(v)) * n + at(u);
        let hit = false;
        for (let j = binStart(k); j < binStart(k + 1); j++) if (b.readUInt32LE(8 + j * 4) === i) hit = true;
        comparisons += Number(hit);
      }
    }
    expect(comparisons).toBe(3 * Math.ceil(count / 17));
  });
});
