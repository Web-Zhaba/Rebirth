// Dossier pages are sequential: an illustrated title, all text columns, then archive prints.
export const PHOTOS_PER_PAGE = 2;

export function dossierLayout(textColumns: number, photos: number, single: boolean) {
  const textPages = Math.max(1, textColumns);
  const galleryStart = 1 + textPages;
  const minGallery = Math.ceil(photos / PHOTOS_PER_PAGE);
  // If a double spread ends with a spare leaf, distribute the prints over it when possible.
  const spareLeaf = !single && (galleryStart + minGallery) % 2 !== 0 && photos > minGallery;
  const galleryPages = minGallery + Number(spareLeaf);
  const twoPrintPages = photos - galleryPages;
  return { galleryStart, galleryPages, twoPrintPages, spreads: Math.ceil((galleryStart + galleryPages) / (single ? 1 : 2)) };
}

export function dossierLeaf(layout: ReturnType<typeof dossierLayout>, page: number) {
  if (page === 0) return { kind: "title" } as const;
  if (page < layout.galleryStart) return { kind: "text", column: page - 1 } as const;
  const index = page - layout.galleryStart;
  if (index >= layout.galleryPages) return { kind: "end" } as const;
  const start = index + Math.min(index, layout.twoPrintPages);
  const count = index < layout.twoPrintPages ? PHOTOS_PER_PAGE : 1;
  return { kind: "gallery", start, count } as const;
}