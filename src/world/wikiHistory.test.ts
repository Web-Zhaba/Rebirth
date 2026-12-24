import { afterEach, describe, expect, it, vi } from "vitest";
import { loadWikiHistory, parseClaims, parseHistoryImage } from "./wikiHistory";

const claim = (value: unknown, rank = "normal") => ({ rank, mainsnak: { datavalue: { value } } });

describe("archive details", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("keeps the preferred dated claim and validates identifiers and filenames", () => {
    expect(parseClaims({ claims: {
      P571: [claim({ time: "+1900-00-00T00:00:00Z", precision: 9 }), claim({ time: "-0458-01-01T00:00:00Z", precision: 11 }, "preferred")],
      P1435: [claim({ id: "Q10" })], P18: [claim("Place.jpg")],
    } })).toEqual({ year: -458, designationId: "Q10", filename: "Place.jpg" });
    expect(parseClaims({ claims: {
      P571: [claim({ time: "+1900-00-00T00:00:00Z", precision: 7 })],
      P1435: [claim({ id: "Place" })], P18: [claim("File|Other")],
    } })).toEqual({ year: null, designationId: null, filename: null });
  });

  it("requires an attributable Commons image and recognizes the current thumbnail host", () => {
    const info = {
      thumburl: "https://thumb.wikimedia.org/wikipedia/commons/thumb/a/a1/Place.jpg/480px-Place.jpg",
      descriptionurl: "https://commons.wikimedia.org/wiki/File:Place.jpg",
      thumbwidth: 480, thumbheight: 360,
      extmetadata: { Artist: { value: "Author" }, LicenseShortName: { value: "CC BY-SA 4.0" }, LicenseUrl: { value: "https://creativecommons.org/licenses/by-sa/4.0/" } },
    };
    const text = (s: string) => s;
    expect(parseHistoryImage(info, text)).toMatchObject({ credit: "Author", license: "CC BY-SA 4.0", file: info.descriptionurl, src: info.thumburl });
    expect(parseHistoryImage({ ...info, extmetadata: undefined }, text)).toBeNull();
    expect(parseHistoryImage({ ...info, thumburl: "https://thumb.wikimedia.org.example/wikipedia/commons/image.jpg" }, text)).toBeNull();
    expect(parseHistoryImage({ ...info, extmetadata: { Artist: { value: "Author" }, LicenseShortName: { value: "Public domain" } } }, text)?.licenseUrl).toBe("https://commons.wikimedia.org/wiki/Help:Public_domain");
  });

  it("resolves current ranked facts and designation with one localized label request", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      const { searchParams } = new URL(url);
      if (searchParams.get("props") === "claims") {
        expect(searchParams.get("ids")).toBe("Q8101");
        return { ok: true, json: async () => ({ entities: { Q8101: { claims: {
          P571: [claim({ time: "+1901-00-00T00:00:00Z", precision: 9 })],
          P1435: [claim({ id: "Q8201" })],
          P127: [
            { ...claim({ id: "Q8207" }, "preferred"), qualifiers: { P582: [{ snaktype: "value" }] } },
            { ...claim({ id: "Q8202" }), qualifiers: { P582: [{ snaktype: "novalue" }] } },
            claim({ id: "Q8203" }),
            claim({ id: "Q8208" }, "deprecated"),
            claim({ id: "Q8203" }),
          ],
          P17: [claim({ id: "Q8203" }), claim({ id: "Q8204" }, "preferred")],
          P84: [claim({ id: "Q8205" }), claim({ id: "invalid" })],
          P31: [claim({ id: "Q8206" }), claim({ id: "Q8201" })],
          P18: [claim("Place.jpg")],
        } } } }) };
      }
      expect(searchParams.get("props")).toBe("labels");
      expect(searchParams.get("languages")).toBe("ru|en");
      expect(searchParams.get("ids")).toBe("Q8201|Q8202|Q8203|Q8204|Q8205|Q8206");
      return { ok: true, json: async () => ({ entities: {
        Q8201: { labels: { ru: { value: "Памятник" } } },
        Q8202: { labels: { ru: { value: "Город" }, en: { value: "City" } } },
        Q8203: { labels: { ru: { value: "Община" } } },
        Q8204: { labels: { ru: { value: "Страна" } } },
        Q8205: { labels: { en: { value: "Architect" } } },
        Q8206: { labels: { ru: { value: " " } } },
      } }) };
    });
    vi.stubGlobal("fetch", fetchMock);
    await expect(loadWikiHistory({ id: "ru:123", lang: "ru", wikidata: "Q8101" }, false)).resolves.toEqual({
      source: "https://www.wikidata.org/wiki/Q8101", year: 1901, designation: "Памятник", image: null,
      owners: ["Город", "Община"], countries: ["Страна"], architects: ["Architect"], buildingTypes: ["Памятник"],
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("keeps the year when the label request fails and resolves a saved page without a Wikidata ID", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      const { hostname, searchParams } = new URL(url);
      if (hostname === "en.wikipedia.org") {
        expect(searchParams.get("pageids")).toBe("8371");
        return { ok: true, json: async () => ({ query: { pages: [{ pageprops: { wikibase_item: "Q8102" } }] } }) };
      }
      if (searchParams.get("props") === "labels") throw new Error("Labels unavailable");
      expect(searchParams.get("ids")).toBe("Q8102");
      return { ok: true, json: async () => ({ entities: { Q8102: { claims: {
        P571: [claim({ time: "+1789-00-00T00:00:00Z", precision: 9 })],
        P127: [claim({ id: "Q8202" })],
      } } } }) };
    });
    vi.stubGlobal("fetch", fetchMock);
    await expect(loadWikiHistory({ id: "en:8371", lang: "en" }, false)).resolves.toMatchObject({
      source: "https://www.wikidata.org/wiki/Q8102", year: 1789, owners: [],
    });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});
