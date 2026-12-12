import { describe, expect, it } from "vitest";
import { mergePlaceHits, parseSearch, searchUrl, wonderHits } from "./geocode";
import { WONDERS } from "./wonders";

describe("geocode", () => {
  it("finds every wonder by both names at its model anchor", () => {
    for (const [id, w] of Object.entries(WONDERS)) {
      for (const name of w.name) {
        expect(wonderHits(name)).toContainEqual(expect.objectContaining({ wonder: id, lat: w.lat, lng: w.lng }));
      }
    }
    expect(wonderHits("  МОАИ ")[0].wonder).toBe("ahuTongariki");
    expect(wonderHits("chichen-itza")[0].wonder).toBe("elCastillo");
    expect(wonderHits("Тадж Махал")[0].wonder).toBe("tajMahal");
    expect(wonderHits("-")).toEqual([]);
  });

  it("keeps a nearby namesake town but omits repeat entries for the monument", () => {
    const local = wonderHits("Стоунхендж");
    const monument = { name: "Stonehenge", where: "", kind: "", lat: local[0].lat, lng: local[0].lng };
    const town = { ...monument, lat: monument.lat + 0.02, kind: "село" };
    expect(mergePlaceHits(local, [monument, town, town])).toEqual([...local, town]);
  });

  it("builds a place-only search URL biased to the centre", () => {
    const u = new URL(searchUrl("  Верхние Луги ", { lng: 37.6, lat: 55.75 }));
    expect(u.origin + u.pathname).toBe("https://photon.komoot.io/api/");
    expect(u.searchParams.get("q")).toBe("Верхние Луги");
    expect(u.searchParams.get("osm_tag")).toBe("place");
    expect(u.searchParams.get("lat")).toBe("55.750");
    expect(u.searchParams.get("lon")).toBe("37.600");
    expect(new URL(searchUrl("x")).searchParams.has("lat")).toBe(false);
  });

  it("allows house results for a query with a number", () => {
    const u = new URL(searchUrl("Оренбург Советская улица 17", { lng: 55.102, lat: 51.751 }));
    expect(u.searchParams.get("q")).toBe("Оренбург Советская улица 17");
    expect(u.searchParams.has("osm_tag")).toBe(false);
    expect(u.searchParams.get("lang")).toBe("default");
    expect(u.searchParams.get("lat")).toBe("51.751");
  });

  it("reads numbered houses without a name at their point instead of fitting their extent", () => {
    const coordinates = [55.1, 51.76];
    const hit = parseSearch({ features: [
      { properties: { osm_key: "building", street: "Советская улица", housenumber: "17А", city: "Оренбург", extent: [55, 52, 56, 51] }, geometry: { coordinates } },
      { properties: { osm_key: "place", osm_value: "house", housenumber: "7", locality: "Малые Луги" }, geometry: { coordinates } },
      { properties: { osm_key: "shop", name: "A shop without an address" }, geometry: { coordinates } },
      { properties: { name: "Invalid" }, geometry: { coordinates: [NaN, 15] } },
    ] });
    expect(hit).toEqual([
      { address: true, name: "Советская улица, 17А", kind: "адрес", where: "Оренбург", lng: 55.1, lat: 51.76 },
      { address: true, name: "Малые Луги, 7", kind: "адрес", where: "", lng: 55.1, lat: 51.76 },
    ]);
  });

  it("keeps distinct house numbers at the same location", () => {
    const address = { address: true, name: "Советская улица, 17А", kind: "адрес", where: "Оренбург", lng: 55.1, lat: 51.76 } as const;
    const other = { ...address, name: "Советская улица, 17Б" };
    expect(mergePlaceHits([], [address, other, address])).toEqual([address, other]);
  });

  it("ranks the stated town and exact house number above closer namesakes", () => {
    const house = (city: string, housenumber: string) => ({ properties: { city, housenumber, street: "Советская улица" }, geometry: { coordinates: [55.1, 51.76] } });
    const json = { features: [house("Каргала", "17"), house("Оренбург", "17а"), house("Оренбург", "17")] };
    expect(parseSearch(json, "Оренбург Советская улица 17")[0]).toMatchObject({ name: "Советская улица, 17", where: "Оренбург" });
    expect(parseSearch(json, "Советская 17").map(({ name, where }) => [name, where])).toEqual([
      ["Советская улица, 17", "Каргала"],
      ["Советская улица, 17", "Оренбург"],
      ["Советская улица, 17а", "Оренбург"],
    ]);
  });

  it("preserves exact place names that contain a number", () => {
    const geometry = { coordinates: [55.1, 51.76] };
    const json = { features: [
      { properties: { city: "Оренбург", street: "Январская улица", housenumber: "9" }, geometry },
      { properties: { name: "9 Января", osm_key: "place", osm_value: "village" }, geometry },
    ] };
    expect(parseSearch(json, "9 Января")[0]).toMatchObject({ name: "9 Января", kind: "село" });
  });

  it("parses hits with kind, region and a normalised bbox", () => {
    const hits = parseSearch({
      features: [
        {
          properties: {
            osm_value: "hamlet",
            name: "Верхние Луги",
            county: "Демидовский муниципальный округ",
            state: "Смоленская область",
            country: "Россия",
            extent: [31.47, 55.449, 31.487, 55.442],
          },
          geometry: { coordinates: [31.48, 55.446] },
        },
        { properties: { name: "Россия", osm_value: "country", country: "Россия" }, geometry: { coordinates: [100, 60] } },
        { properties: { osm_value: "village" }, geometry: { coordinates: [1, 2] } },
      ],
    });
    expect(hits).toHaveLength(2);
    expect(hits[0]).toEqual({
      name: "Верхние Луги",
      kind: "деревня",
      where: "Демидовский муниципальный округ, Смоленская область, Россия",
      lng: 31.48,
      lat: 55.446,
      bbox: [31.47, 55.442, 31.487, 55.449],
    });
    expect(hits[1].where).toBe("");
    expect(parseSearch(null)).toEqual([]);
  });
});
