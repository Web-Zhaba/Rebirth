import { describe, expect, it } from "vitest";
import { tileToLngLat } from "../../engine/geo/mercator";
import { readPlaceTile } from "./placeTile";

type Layer = NonNullable<Parameters<typeof readPlaceTile>[0][string]>;

function feature(type: 1 | 2, properties: Record<string, string | number>, ...paths: [number, number][][]): ReturnType<Layer["feature"]> {
  return { type, properties, loadGeometry: () => paths.map((path) => path.map(([x, y]) => ({ x, y }))) };
}

function layer(...features: ReturnType<Layer["feature"]>[]): Layer {
  return { extent: 100, length: features.length, feature: (i) => features[i] };
}

describe("OpenFreeMap label tiles", () => {
  it("reads localized settlements, rivers, lakes and a summit without using buffer copies", () => {
    const labels = readPlaceTile({
      place: layer(feature(1, { class: "city", name: "Оренбург", "name:en": "Orenburg", rank: 1 }, [[30, 50]])),
      waterway: layer(
        feature(2, { class: "river", name: "Урал", "name:en": "Ural" }, [[5, 60], [10, 60], [95, 60]]),
        feature(2, { class: "river", name: "Tunnel", brunnel: "tunnel" }, [[5, 70], [95, 70]]),
        feature(2, { class: "river" }, [[5, 80], [95, 80]]),
      ),
      water_name: layer(feature(2, { class: "lake", name: "Lake" }, [[10, 10], [80, 10]])),
      mountain_peak: layer(
        feature(1, { class: "peak", name: "Hill", ele: 405, rank: 2 }, [[40, 20]]),
        feature(1, { class: "peak", name: "Buffer", ele: 801, rank: 1 }, [[105, 15]]),
      ),
    }, 12, 2674, 1356, "en");
    expect(labels.map(({ name }) => name)).toEqual(["Orenburg", "Ural", "Lake", "Hill · 405 m"]);
    expect(labels.slice(1).every((p) => p.priority > labels[0].priority)).toBe(true);
    expect(labels[1]).toMatchObject({ ...tileToLngLat(12, 2674, 1356, 0.5, 0.6), group: "river|Ural" });
    expect(labels[2]).toMatchObject({ ...tileToLngLat(12, 2674, 1356, 0.45, 0.1), cls: "water" });
  });

  it("shows local names without inventing elevations and gates minor features by zoom", () => {
    const layers = {
      waterway: layer(feature(2, { class: "stream", name: "Ручей" }, [[10, 10], [80, 10]])),
      mountain_peak: layer(
        feature(1, { class: "volcano", name: "Вулкан", ele: 465, rank: 1 }, [[40, 20]]),
        feature(1, { class: "peak", name: "Холм", rank: 8 }, [[39, 25]]),
      ),
    };
    expect(readPlaceTile(layers, 8, 145, 83, "ru").map(({ name }) => name)).toEqual(["Вулкан · 465 м"]);
    expect(readPlaceTile(layers, 13, 4300, 2870, "ru").map(({ name }) => name)).toEqual(["Ручей", "Вулкан · 465 м", "Холм"]);
  });
});
