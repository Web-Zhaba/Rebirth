import { describe, expect, it } from "vitest";
import type { HeritagePhoto } from "../heritagePhoto";
import { notebookPhotoSource } from "./notebookPhotoSource";

const photo = (thumbnail: string, source: HeritagePhoto["source"] = "wikipedia"): HeritagePhoto =>
  ({ thumbnail, source, title: "Manor", url: "https://commons.wikimedia.org/wiki/File:Manor.jpg" });

describe("notebook photo source", () => {
  it("requests a standard larger size for Wikimedia originals represented by thumbnails", () => {
    for (const host of ["upload.wikimedia.org", "thumb.wikimedia.org"]) {
      const base = `https://${host}/wikipedia/commons/thumb/2/21/Old%20Manor.jpg/`;
      expect(notebookPhotoSource(photo(base + "500px-Old%20Manor.jpg"))).toBe(base + "1920px-Old%20Manor.jpg");
      expect(notebookPhotoSource(photo(base + "3840px-Old%20Manor.jpg", "archive"))).toBe(base + "3840px-Old%20Manor.jpg");
    }
  });

  it("requests the published PastVu original from each preview size", () => {
    const file = "s/x/o/sxoni8zpn3mupdk47j.jpg";
    for (const size of ["d", "h"]) {
      expect(notebookPhotoSource(photo(`https://img.pastvu.com/${size}/${file}`, "pastvu"))).toBe(`https://img.pastvu.com/a/${file}`);
    }
  });

  it("preserves TIFF conversion and Wikimedia query parameters", () => {
    const url = "https://upload.wikimedia.org/wikipedia/commons/thumb/3/32/Scan.tif/lossy-page1-500px-Scan.tif.jpg?utm_source=commons.wikimedia.org";
    expect(notebookPhotoSource(photo(url, "archive"))).toBe(url.replace("500px", "1920px"));
  });

  it("keeps other or absent image URLs untouched", () => {
    const original = "https://upload.wikimedia.org/wikipedia/commons/2/21/Old%20Manor.jpg";
    const unrelated = "https://thumb.wikimedia.org.example.com/wikipedia/commons/thumb/2/21/Old.jpg/500px-Old.jpg";
    expect(notebookPhotoSource(photo(original))).toBe(original);
    expect(notebookPhotoSource(photo(unrelated))).toBe(unrelated);
    expect(notebookPhotoSource(photo("", "pastvu"))).toBe("");
  });
});
