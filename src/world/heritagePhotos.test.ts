import { describe, expect, it, vi } from "vitest";
import { commonsPhoto, fetchPastVuPhotos, pastVuPhoto, photoYear } from "./heritagePhotos";

const plainText = (value: string) => value;
const commonsFile = {
  title: "File:Historical house, 1982 г.jpg",
  imageinfo: [{
    mime: "image/jpeg",
    thumburl: "https://thumb.wikimedia.org/wikipedia/commons/thumb/a/a1/House.jpg/480px-House.jpg",
    descriptionurl: "https://commons.wikimedia.org/wiki/File:House.jpg",
    thumbwidth: 480,
    thumbheight: 320,
    extmetadata: {
      Artist: { value: "Author" },
      LicenseShortName: { value: "CC BY-SA 4.0" },
      LicenseUrl: { value: "https://creativecommons.org/licenses/by-sa/4.0/" },
      DateTimeOriginal: { value: "2022-04-26" },
    },
  }],
};

describe("heritage photos", () => {
  it("uses the explicitly marked capture year rather than the year of digitization", () => {
    expect(photoYear("House, 1982 г", "2022-04-26")).toBe("1982");
    expect(photoYear("House 2", "1913-01-01")).toBe("1913");
    expect(photoYear("House 4", undefined)).toBeUndefined();
    expect(commonsPhoto(commonsFile, "archive", plainText)).toMatchObject({
      source: "archive", year: "1982", license: "CC BY-SA 4.0", credit: "Author",
      url: commonsFile.imageinfo[0].descriptionurl, thumbnail: commonsFile.imageinfo[0].thumburl,
    });
  });

  it("requires a reusable raster file and a historical date for the archive", () => {
    const [image] = commonsFile.imageinfo;
    expect(commonsPhoto({ ...commonsFile, title: "File:House.jpg" }, "archive", plainText)).toBeNull();
    expect(commonsPhoto({ ...commonsFile, imageinfo: [{ ...image, mime: "image/svg+xml" }] }, "wikipedia", plainText)).toBeNull();
    expect(commonsPhoto({
      ...commonsFile, imageinfo: [{ ...image, extmetadata: { ...image.extmetadata, LicenseShortName: { value: "CC BY-NC 4.0" } } }],
    }, "wikipedia", plainText)).toBeNull();
  });

  it("keeps PastVu previews, coordinates and source links with no inferred license", () => {
    const record = { cid: 2078648, geo: [59.756, 43.128], title: "Saltworks", year: 1860, file: "s/c/p/scp8xo5gu51cmd4tmo.jpg" };
    expect(pastVuPhoto(record, { year: 1860, year2: 1909 }, plainText)).toEqual({
      source: "pastvu", title: "Saltworks", url: "https://pastvu.com/p/2078648", thumbnail: `https://img.pastvu.com/d/${record.file}`,
      year: "1860–1909", coordinates: [43.128, 59.756],
    });
    expect(pastVuPhoto({ ...record, geo: [100, 43.128] })).toBeNull();
  });

  it("uses an explicitly public-domain PastVu thumbnail with a valid relative path", () => {
    const record = { cid: 1008030, geo: [54.974, 73.397], title: "Historical view", year: 1974 };
    const details = { file: "s/x/o/sxoni8zpn3mupdk47j.jpg", watersignText: "Public domain" };
    expect(pastVuPhoto(record, details)).toMatchObject({
      thumbnail: `https://img.pastvu.com/d/${details.file}`,
      license: "Public domain",
    });
    expect(pastVuPhoto(record, { ...details, file: "s/../x/image.jpg" })?.thumbnail).toBe("");
  });

  it("collects later PastVu pages and keeps previews when detail requests fail", async () => {
    const records = Array.from({ length: 31 }, (_, i) => ({
      cid: 7000 + i, geo: [59, 38], title: `Historic view ${i + 1}`, year: 1974, file: `s/${i}.jpg`,
    }));
    const offsets: number[] = [];
    vi.stubGlobal("fetch", async (input: string) => {
      const { searchParams } = new URL(input);
      if (searchParams.get("method") === "photo.giveForPage") return new Response(null, { status: 503 });
      const { limit, skip } = JSON.parse(searchParams.get("params")!);
      offsets.push(skip);
      return Response.json({ result: { photos: records.slice(skip, skip + limit) } });
    });
    try {
      const photos = await fetchPastVuPhotos(59, 38);
      expect(offsets).toEqual([0, 30]);
      expect(photos.map((photo) => photo.thumbnail)).toEqual(records.map((record) => `https://img.pastvu.com/d/${record.file}`));
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
