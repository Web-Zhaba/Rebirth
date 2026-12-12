import { describe, expect, it } from "vitest";
import { parseClaims, parseHistoryImage } from "./wikiHistory";

const claim = (value: unknown, rank = "normal") => ({ rank, mainsnak: { datavalue: { value } } });

describe("archive details", () => {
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
});
