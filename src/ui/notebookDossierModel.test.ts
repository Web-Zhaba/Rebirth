import { describe, expect, it } from "vitest";
import { dossierLayout, dossierLeaf, PHOTOS_PER_PAGE } from "./notebookDossierModel";

describe("dossier pagination", () => {
  it.each([false, true])("orders title, text, photos with no empty navigable spread (single=%s)", single => {
    for (let textColumns = 1; textColumns < 6; textColumns++) {
      for (let photos = 0; photos < 24; photos++) {
        const layout = dossierLayout(textColumns, photos, single);
        const leavesPerSpread = single ? 1 : 2;
        const leaves = Array.from({ length: layout.spreads * leavesPerSpread }, (_, page) => dossierLeaf(layout, page));
        expect(leaves[0]).toEqual({ kind: "title" });
        for (let column = 0; column < textColumns; column++) {
          expect(leaves[column + 1]).toEqual({ kind: "text", column });
        }
        let shown = 0;
        for (let page = textColumns + 1; page < leaves.length; page++) {
          const leaf = leaves[page];
          if (leaf.kind === "end") {
            expect(single).toBe(false);
            expect(page).toBe(leaves.length - 1);
            continue;
          }
          if (leaf.kind !== "gallery") throw new Error("Non-gallery leaf in archive");
          expect(leaf.start).toBe(shown);
          expect(leaf.count).toBeGreaterThan(0);
          expect(leaf.count).toBeLessThanOrEqual(PHOTOS_PER_PAGE);
          shown += leaf.count;
        }
        expect(shown).toBe(photos);
        expect(layout.spreads).toBe(Math.ceil((1 + textColumns + Math.ceil(photos / PHOTOS_PER_PAGE)) / leavesPerSpread));
      }
    }
  });

  it("uses the available facing leaf instead of adding a blank one", () => {
    const layout = dossierLayout(1, 5, false);
    expect(layout.galleryPages).toBe(4);
    expect([2, 3, 4, 5].map(page => dossierLeaf(layout, page))).toEqual([
      {kind:"gallery", start:0, count:2}, {kind:"gallery", start:2, count:1},
      {kind:"gallery", start:3, count:1}, {kind:"gallery", start:4, count:1},
    ]);
  });
});