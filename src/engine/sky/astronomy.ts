import {
  AstroTime, Body, GeoVector, KM_PER_AU, RotateVector, RotationAxis, Rotation_EQJ_EQD,
  SiderealTime, Vector,
} from "astronomy-engine";
import { add, cross, dot, length, normalize, scale, sub, type Vec3 } from "../geo/ellipsoid";

const RAD = Math.PI / 180;
const TAU = 2 * Math.PI;
const AU_M = 1000 * KM_PER_AU;
const MOON_R = 1737400;
const SUN_R = 695700000;
const TROPICAL_YEAR_DAYS = 365.2422;
const SPRING_EQUINOX = Date.UTC(2024, 2, 20, 3, 6);
const DAY_MS = 86400000;

export type Basis = readonly [Vec3, Vec3, Vec3];

export interface CelestialFrame {
  eqToEarth: Basis; // J2000 equatorial unit axes in ECEF, also the rows of the inverse rotation
  sun: Vec3; // frame lighting and the visible photosphere use the same direction
  sunRadius: number; // apparent angular radius, in chord units
  moonPosition: Vec3; // geocentric ECEF, metres
  moonAxes: Basis; // directions of lunar lon=0, lon=90°E and north
  moonLight: Vec3; // unit direction from the Moon to the Sun
}

const components = ({ x, y, z }: Vector): Vec3 => [x, y, z];
const zRotation = ([x, y, z]: Vec3, angle: number): Vec3 => {
  const c = Math.cos(angle), s = Math.sin(angle);
  return [c * x - s * y, s * x + c * y, z];
};

function angularRadius(radius: number, distance: number): number {
  return 2 * Math.sin(0.5 * Math.asin(Math.min(1, radius / distance)));
}

// The equivalent real season advances continuously, even between game midnights. The game has its own much
// shorter year; Earth turns once per game day, separately from the compressed orbital motion.
export function gameEphemerisDate(totalMinutes: number, yearMinutes: number, seasonOffset: number): Date {
  return new Date(SPRING_EQUINOX + (totalMinutes / yearMinutes + seasonOffset) * TROPICAL_YEAR_DAYS * DAY_MS);
}

/** Without a local clock override, this is the physical sky at the given UTC instant. */
export function celestialAt(date: Date, localSolar?: { lng: number; minuteOfDay: number }): CelestialFrame {
  const time = new AstroTime(date);
  const rotate = Rotation_EQJ_EQD(time);
  const sun = GeoVector(Body.Sun, time, true);
  const sunOfDate = RotateVector(rotate, sun);
  const rotation = localSolar
    ? Math.atan2(sunOfDate.y, sunOfDate.x) + (localSolar.minuteOfDay / 1440 - 0.5) * TAU - localSolar.lng * RAD
    : SiderealTime(time) * TAU / 24;
  const toEarth = (v: Vector): Vec3 => zRotation(components(RotateVector(rotate, v)), -rotation);
  const vector = (v: Vec3) => new Vector(v[0], v[1], v[2], time);
  const moon = GeoVector(Body.Moon, time, true);
  const m = toEarth(moon);
  const s = toEarth(sun);

  // The lunar prime meridian is the line of nodes rotated eastward about the IAU pole by W.
  const axis = RotationAxis(Body.Moon, time);
  const node: Vec3 = [-Math.sin(axis.ra * TAU / 24), Math.cos(axis.ra * TAU / 24), 0];
  const north = components(axis.north);
  const spin = (axis.spin % 360) * RAD;
  const zero = add(scale(node, Math.cos(spin)), scale(cross(north, node), Math.sin(spin)));
  return {
    eqToEarth: [toEarth(vector([1, 0, 0])), toEarth(vector([0, 1, 0])), toEarth(vector([0, 0, 1]))],
    sun: normalize(s),
    sunRadius: angularRadius(SUN_R, length(s) * AU_M),
    moonPosition: scale(m, AU_M),
    moonAxes: [toEarth(vector(zero)), toEarth(vector(cross(north, zero))), toEarth(axis.north)],
    moonLight: normalize(sub(s, m)),
  };
}

export function moonAt(frame: CelestialFrame, eye: Vec3): { direction: Vec3; radius: number; fraction: number } {
  const delta = sub(frame.moonPosition, eye);
  const direction = normalize(delta);
  return {
    direction,
    radius: angularRadius(MOON_R, length(delta)),
    fraction: Math.min(1, Math.max(0, 0.5 * (1 - dot(direction, frame.moonLight)))),
  };
}
