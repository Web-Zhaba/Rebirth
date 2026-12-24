import { add, cross, normalize, scale, type Vec3 } from "../geo/ellipsoid";

const PERIOD = 32;
const RAD = Math.PI / 180;

function random(event: number, channel: number): number {
  let bits = Math.imul(event + 50, 0x9e3779b1) ^ Math.imul(channel + 1, 0x85ebca6b);
  bits = Math.imul(bits ^ (bits >>> 16), 0x7feb352d);
  bits = Math.imul(bits ^ (bits >>> 15), 0x846ca68b);
  return ((bits ^ (bits >>> 16)) >>> 0) / 2 ** 32;
}

/** Two short, irregular meteors per cycle, spread around the horizon (not catalogue stars). */
export function meteorAt(seconds: number, eye: Vec3): { head: Vec3; back: Vec3; opacity: number; tail: number } | null {
  const period = Math.floor(seconds / PERIOD);
  const local = seconds - period * PERIOD;
  const slot = local >= PERIOD / 2 ? 1 : 0;
  const event = period * 2 + slot;
  const duration = 0.62 + 0.60 * random(event, 3);
  const age = (local - slot * PERIOD / 2 - 1 - 6 * random(event, 0)) / duration;
  if (age <= 0 || age >= 1) return null;

  const up = normalize(eye);
  const east = normalize(cross([0, 0, 1], up));
  const north = cross(up, east);
  const azimuth = 2 * Math.PI * random(event, 1);
  const elevation = (9 + 22 * random(event, 2)) * RAD;
  const along = add(scale(north, Math.cos(azimuth)), scale(east, Math.sin(azimuth)));
  const side = cross(along, up);
  const start = add(scale(along, Math.cos(elevation)), scale(up, Math.sin(elevation)));
  const flight = normalize(add(scale(up, -0.53), scale(side, slot ? -0.88 : 0.88)));
  const head = normalize(add(start, scale(flight, 0.145 * age)));
  const back = normalize(cross(cross(flight, head), head));
  const opacity = Math.sin(Math.PI * age) ** 1.25;
  return { head, back, opacity, tail: 0.026 + 0.064 * age };
}
